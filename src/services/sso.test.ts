import { expect, test, vi } from 'vitest'
import { createPkce, parseSsoReturn, ssoLogin, ssoStartUrl, type SsoDeps } from './sso'

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const s256 = async (v: string) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))))

const entry = { baseUrl: 'https://baby.example.com', familySlug: 'smith' }
const handle = { remove: vi.fn(async () => {}) }

/** A fake browser: `onOpen` decides what happens after the start URL opens. */
function fakeDeps(onOpen: (ctx: { url: string; ret: (u: string) => void; close: () => void }) => void, over: Partial<SsoDeps> = {}) {
  let ret: (u: string) => void = () => {}
  let close: () => void = () => {}
  const deps: SsoDeps = {
    onReturn: vi.fn(async cb => { ret = cb; return handle }),
    onBrowserClosed: vi.fn(async cb => { close = cb; return handle }),
    openBrowser: vi.fn(async url => { setTimeout(() => onOpen({ url, ret, close })) }),
    closeBrowser: vi.fn(async () => {}),
    post: vi.fn().mockResolvedValue({ status: 200, body: { success: true, data: { token: 'jwt', id: 'ct1', familySlug: 'smith' } } }),
    closeGraceMs: 50,
    ...over,
  }
  return deps
}

test('PKCE: verifier is 43 url-safe chars and the challenge is its S256', async () => {
  const { verifier, challenge } = await createPkce()
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(challenge).toBe(await s256(verifier))
})

test('parses only our return link', () => {
  expect(parseSsoReturn('sprouttrack://sso?code=abc')).toEqual({ code: 'abc' })
  expect(parseSsoReturn('sprouttrack://sso/?code=abc')).toEqual({ code: 'abc' })
  expect(parseSsoReturn('sprouttrack://sso?error=locked')).toEqual({ error: 'locked' })
  expect(parseSsoReturn('https://sprout-track.com/verify?token=x')).toBeNull()
  expect(parseSsoReturn('sprouttrack://ssox?code=abc')).toBeNull()
})

test('opens the start URL with its challenge and exchanges the returned code with the matching verifier', async () => {
  const deps = fakeDeps(({ ret }) => ret('sprouttrack://sso?code=the-code'))
  const result = await ssoLogin(entry, deps)
  expect(result).toEqual({ ok: true, token: 'jwt', familySlug: 'smith', caretakerId: 'ct1' })

  const started = new URL((deps.openBrowser as ReturnType<typeof vi.fn>).mock.calls[0][0])
  expect(started.origin + started.pathname).toBe('https://baby.example.com/api/auth/oidc/start')
  expect(started.searchParams.get('family')).toBe('smith')
  const [url, body] = (deps.post as ReturnType<typeof vi.fn>).mock.calls[0]
  expect(url).toBe('https://baby.example.com/api/auth/oidc/exchange')
  expect(body.code).toBe('the-code')
  expect(await s256(body.verifier)).toBe(started.searchParams.get('app'))
  expect(deps.closeBrowser).toHaveBeenCalled()
  expect(handle.remove).toHaveBeenCalled()
})

test('maps server-side failures', async () => {
  expect(await ssoLogin(entry, fakeDeps(({ ret }) => ret('sprouttrack://sso?error=locked')))).toEqual({ ok: false, error: 'locked' })
  expect(await ssoLogin(entry, fakeDeps(({ ret }) => ret('sprouttrack://sso?error=error')))).toEqual({ ok: false, error: 'invalid' })
  const refused = fakeDeps(({ ret }) => ret('sprouttrack://sso?code=c'), { post: vi.fn().mockResolvedValue({ status: 401, body: { success: false } }) })
  expect(await ssoLogin(entry, refused)).toEqual({ ok: false, error: 'invalid' })
})

test('closing the browser cancels, but a return link arriving just after the close still wins (Android)', async () => {
  expect(await ssoLogin(entry, fakeDeps(({ close }) => close()))).toEqual({ ok: false, error: 'cancelled' })
  const late = await ssoLogin(entry, fakeDeps(({ close, ret }) => { close(); setTimeout(() => ret('sprouttrack://sso?code=c'), 10) }))
  expect(late.ok).toBe(true)
})

test('a second tap joins the flow in progress instead of opening another browser', async () => {
  const deps = fakeDeps(({ ret }) => ret('sprouttrack://sso?code=c'))
  const [a, b] = await Promise.all([ssoLogin(entry, deps), ssoLogin(entry, deps)])
  expect(a).toEqual(b)
  expect(deps.openBrowser).toHaveBeenCalledTimes(1)
})

test('builds the start URL', () => {
  expect(ssoStartUrl('https://x.com', 'a b', 'ch')).toBe('https://x.com/api/auth/oidc/start?family=a%20b&app=ch')
})
