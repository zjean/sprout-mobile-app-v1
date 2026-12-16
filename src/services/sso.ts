import { App as CapApp } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import type { PluginListenerHandle } from '@capacitor/core'
import { postJson } from '../lib/api-client'
import { parseLoginResponse, type LoginResult } from './session'

/**
 * Single sign-on through the server's OIDC flow (fork, RFC 8252): the IdP page
 * runs in the system browser (SFSafariViewController / Custom Tab), the server
 * redirects back to `sprouttrack://sso?code=`, and the shell trades that code
 * plus its own PKCE verifier for the same session a PIN login returns.
 */

export type SsoResult = LoginResult | { ok: false; error: 'cancelled' }

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: b64url(new Uint8Array(digest)) }
}

export function ssoStartUrl(baseUrl: string, familySlug: string, challenge: string): string {
  return `${baseUrl}/api/auth/oidc/start?family=${encodeURIComponent(familySlug)}&app=${challenge}`
}

/** `{code}` or `{error}` for our return link, null for any other URL. The server's
 *  redirect may arrive as `sprouttrack://sso/?…` (Next normalizes the Location). */
export function parseSsoReturn(url: string): { code: string } | { error: string } | null {
  const match = /^sprouttrack:\/\/sso\/?\?(.*)$/.exec(url)
  if (!match) return null
  const params = new URLSearchParams(match[1])
  const code = params.get('code')
  return code ? { code } : { error: params.get('error') ?? 'error' }
}

export interface SsoDeps {
  openBrowser: (url: string) => Promise<void>
  closeBrowser: () => Promise<void>
  onReturn: (cb: (url: string) => void) => Promise<PluginListenerHandle>
  onBrowserClosed: (cb: () => void) => Promise<PluginListenerHandle>
  post: typeof postJson
  /** Android reports the Custom Tab closed around the same moment the return link
   *  arrives; wait this long before treating a closed browser as a cancel. */
  closeGraceMs: number
}

const defaultDeps: SsoDeps = {
  openBrowser: url => Browser.open({ url }),
  closeBrowser: () => Browser.close(),
  onReturn: cb => CapApp.addListener('appUrlOpen', ({ url }) => cb(url)),
  onBrowserClosed: cb => Browser.addListener('browserFinished', cb),
  post: postJson,
  closeGraceMs: 1500,
}

let inFlight: Promise<SsoResult> | null = null

export function ssoLogin(
  entry: { baseUrl: string; familySlug: string },
  depsOverride: Partial<SsoDeps> = {},
): Promise<SsoResult> {
  // One flow at a time: a second tap must not open a second browser.
  inFlight ??= run(entry, { ...defaultDeps, ...depsOverride }).finally(() => { inFlight = null })
  return inFlight
}

async function run(entry: { baseUrl: string; familySlug: string }, deps: SsoDeps): Promise<SsoResult> {
  const { verifier, challenge } = await createPkce()
  const handles: PluginListenerHandle[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const returned = new Promise<{ code: string } | { error: string } | null>(resolve => {
      void deps.onReturn(url => { const r = parseSsoReturn(url); if (r) resolve(r) }).then(h => handles.push(h))
      void deps.onBrowserClosed(() => { timer = setTimeout(() => resolve(null), deps.closeGraceMs) }).then(h => handles.push(h))
    })
    await deps.openBrowser(ssoStartUrl(entry.baseUrl, entry.familySlug, challenge))
    const result = await returned
    await deps.closeBrowser().catch(() => { /* already closed (Android) */ })
    if (!result) return { ok: false, error: 'cancelled' }
    if ('error' in result) return { ok: false, error: result.error === 'locked' ? 'locked' : 'invalid' }
    let res: { status: number; body: unknown }
    try {
      res = await deps.post(`${entry.baseUrl}/api/auth/oidc/exchange`, { code: result.code, verifier })
    } catch {
      return { ok: false, error: 'unreachable' }
    }
    return parseLoginResponse(res, entry.familySlug)
  } catch {
    return { ok: false, error: 'unreachable' }
  } finally {
    clearTimeout(timer)
    for (const h of handles) void h.remove()
  }
}
