export interface ParsedServerInput {
  baseUrl: string
  familySlug: string | null
  /** Base URLs to probe in order. Scheme-less input is a guess, so it gets
   *  https first with an http fallback; an explicit scheme is respected as-is. */
  candidates: string[]
}

export interface DeploymentConfig {
  deploymentMode: 'saas' | 'selfhosted'
  enableAccounts: boolean
  allowAccountRegistration: boolean
}

export interface PublicFamily { name: string; slug: string; isActive: boolean }
export type AuthType = 'SYSTEM' | 'CARETAKER'

export class ProbeError extends Error {
  constructor(public kind: 'unreachable' | 'not-sprout-track' | 'family-not-found') {
    super(kind)
    this.name = 'ProbeError'
  }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/i

export function parseServerInput(input: string): ParsedServerInput {
  const trimmed = input.trim()
  const hasScheme = /^https?:\/\//i.test(trimmed)
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new Error('invalid-url')
  }
  if (!url.hostname || url.hostname.includes(' ')) throw new Error('invalid-url')
  const segments = url.pathname.split('/').filter(Boolean)
  const familySlug = segments.length > 0 && SLUG_RE.test(segments[0]) ? segments[0] : null
  const baseUrl = `${url.protocol}//${url.host}`
  const candidates = hasScheme ? [baseUrl] : [baseUrl, `http://${url.host}`]
  return { baseUrl, familySlug, candidates }
}

/** Accept either a raw payload or the Sprout Track `{ success, data }` envelope. */
function unwrap(body: unknown): unknown {
  if (typeof body === 'object' && body !== null && 'data' in body && 'success' in body) {
    return (body as { data: unknown }).data
  }
  return body
}

async function getJson(url: string, fetchFn: typeof fetch): Promise<{ status: number; payload: unknown }> {
  let res: Response
  try {
    res = await fetchFn(url, { headers: { Accept: 'application/json' } })
  } catch {
    throw new ProbeError('unreachable')
  }
  let payload: unknown = null
  try {
    payload = unwrap(await res.json())
  } catch {
    payload = null
  }
  return { status: res.status, payload }
}

export async function probeDeployment(baseUrl: string, fetchFn: typeof fetch = fetch): Promise<DeploymentConfig> {
  const { status, payload } = await getJson(`${baseUrl}/api/deployment-config`, fetchFn)
  const config = payload as DeploymentConfig | null
  if (status !== 200 || !config || (config.deploymentMode !== 'saas' && config.deploymentMode !== 'selfhosted')) {
    throw new ProbeError('not-sprout-track')
  }
  return {
    deploymentMode: config.deploymentMode,
    enableAccounts: Boolean(config.enableAccounts),
    allowAccountRegistration: Boolean(config.allowAccountRegistration),
  }
}

export async function fetchFamilyBySlug(baseUrl: string, slug: string, fetchFn: typeof fetch = fetch): Promise<PublicFamily> {
  const { status, payload } = await getJson(`${baseUrl}/api/family/by-slug/${encodeURIComponent(slug)}`, fetchFn)
  const family = payload as PublicFamily | null
  if (status === 404 || !family || typeof family.slug !== 'string') throw new ProbeError('family-not-found')
  return { name: family.name, slug: family.slug, isActive: Boolean(family.isActive) }
}

export interface OidcConfig { enabled: boolean; label: string | null }

/** Fork servers expose `GET /api/auth/oidc`; anything else (404, upstream) means no SSO. */
export async function fetchOidcConfig(baseUrl: string, fetchFn: typeof fetch = fetch): Promise<OidcConfig> {
  const { status, payload } = await getJson(`${baseUrl}/api/auth/oidc`, fetchFn)
  const cfg = payload as { enabled?: unknown; label?: unknown } | null
  return status === 200 && cfg?.enabled === true
    ? { enabled: true, label: typeof cfg.label === 'string' ? cfg.label : null }
    : { enabled: false, label: null }
}

export async function fetchAuthType(baseUrl: string, slug: string, fetchFn: typeof fetch = fetch): Promise<AuthType> {
  const { status, payload } = await getJson(
    `${baseUrl}/api/auth/caretaker-exists?familySlug=${encodeURIComponent(slug)}`, fetchFn,
  )
  if (status !== 200) throw new ProbeError('unreachable')
  const exists = Boolean((payload as { exists?: unknown } | null)?.exists)
  return exists ? 'CARETAKER' : 'SYSTEM'
}
