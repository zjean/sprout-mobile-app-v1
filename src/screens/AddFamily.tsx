import { useCallback, useEffect, useState } from 'react'
import type { Screen } from '../App'
import { ErrBox, Header, WarnBox } from '../components/chrome'
import { BioCheck } from '../components/BioCheck'
import { CredentialFields } from '../components/CredentialFields'
import { useBiometricDefault } from '../lib/biometric'
import { CredentialVault, createVault, type StoredCredentials } from '../services/credential-vault'
import {
  ProbeError, fetchAuthType, fetchFamilyBySlug, fetchOidcConfig, parseServerInput, probeDeployment,
  type AuthType, type DeploymentConfig, type OidcConfig, type PublicFamily,
} from '../services/server-probe'
import { listServers, saveServer, touchServer } from '../services/server-registry'
import { sessionHandoffUrl } from '../services/connect'
import { registerPushForEntry } from '../services/push'
import { ensureWidgetKey } from '../services/widget-key'
import { ssoLogin } from '../services/sso'
import { loginWithCredentials } from '../services/session'
import { t } from '../i18n'

export interface AddFamilyDeps {
  probeDeployment: typeof probeDeployment
  fetchFamilyBySlug: typeof fetchFamilyBySlug
  fetchAuthType: typeof fetchAuthType
  saveServer: typeof saveServer
  listServers: typeof listServers
  login: typeof loginWithCredentials
  vault: CredentialVault
  fetchOidc: typeof fetchOidcConfig
  sso: typeof ssoLogin
  touch: typeof touchServer
  openUrl: (url: string) => void
  registerPush: typeof registerPushForEntry
  ensureWidgetKey: typeof ensureWidgetKey
}

const defaultDeps = (): AddFamilyDeps => ({
  probeDeployment, fetchFamilyBySlug, fetchAuthType, saveServer, listServers,
  login: loginWithCredentials, vault: createVault(),
  fetchOidc: fetchOidcConfig, sso: ssoLogin, touch: touchServer, openUrl: url => window.location.assign(url),
  registerPush: registerPushForEntry, ensureWidgetKey,
})

interface Located {
  baseUrl: string
  config: DeploymentConfig
  family: PublicFamily
  authType: AuthType
  oidc: OidcConfig
}

const ERROR_TEXT: Record<string, string> = {
  'invalid-url': t('That doesn’t look like an address. Try something like myhost.com/smith-family.'),
  'missing-slug': t('Add your family’s name to the end - like myhost.com/smith-family.'),
  'family-not-found': t('No family by that name on this server. Check the spelling?'),
  'not-sprout-track': t('We reached it, but it isn’t a Sprout Track server.'),
  unreachable: t('Can’t reach that server. Check the address and your connection.'),
  invalid: t('That PIN didn’t work. Give it another look and try again.'),
  locked: t('Too many tries - the server is taking a breather. Try again in a few minutes.'),
  'save-failed': t('Login worked but saving the family failed - try again.'),
  'sso-invalid': t('Single sign-on didn’t work. Ask an admin to link your account to a caretaker in this family.'),
}

export default function AddFamily({
  navigate, prefillInput, deps: depsOverride,
}: {
  navigate: (s: Screen) => void
  prefillInput?: string
  deps?: Partial<AddFamilyDeps>
}) {
  const [deps] = useState<AddFamilyDeps>(() => ({ ...defaultDeps(), ...depsOverride }))
  const [input, setInput] = useState(prefillInput ?? '')
  const [located, setLocated] = useState<Located | null>(null)
  const [creds, setCreds] = useState<StoredCredentials | null>(null)
  const [biometric, setBiometric] = useBiometricDefault()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [hasFamilies, setHasFamilies] = useState(true)
  const onCredsChange = useCallback((c: StoredCredentials | null) => setCreds(c), [])

  useEffect(() => {
    let cancelled = false
    deps.listServers().then(list => {
      if (!cancelled) setHasFamilies(list.length > 0)
    }).catch(() => { /* keep default true  -  don't strand the user on a listServers error */ })
    return () => { cancelled = true }
  }, [deps])

  async function locate() {
    setError(null)
    setLocated(null)
    setBusy(true)
    try {
      const { candidates, familySlug } = parseServerInput(input)
      if (!familySlug) throw new Error('missing-slug')
      let baseUrl: string | null = null
      let config: DeploymentConfig | null = null
      let probeError: ProbeError | null = null
      for (const candidate of candidates) {
        try {
          config = await deps.probeDeployment(candidate)
          baseUrl = candidate
          break
        } catch (e) {
          if (!(e instanceof ProbeError)) throw e
          // Reaching a non-Sprout-Track server is more informative than "unreachable".
          if (!probeError || probeError.kind === 'unreachable') probeError = e
        }
      }
      if (baseUrl === null || config === null) throw probeError ?? new ProbeError('unreachable')
      const family = await deps.fetchFamilyBySlug(baseUrl, familySlug)
      const authType = await deps.fetchAuthType(baseUrl, familySlug)
      const oidc = await deps.fetchOidc(baseUrl).catch(() => ({ enabled: false, label: null }))
      setCreds(null)
      setLocated({ baseUrl, config, family, authType, oidc })
    } catch (e) {
      const kind = e instanceof ProbeError ? e.kind : (e as Error).message
      setError(ERROR_TEXT[kind] ?? ERROR_TEXT.unreachable)
    } finally {
      setBusy(false)
    }
  }

  async function verifyAndSave() {
    if (!located || !creds) return
    setError(null)
    setBusy(true)
    try {
      const target = { id: `${located.baseUrl}|${located.family.slug}`, baseUrl: located.baseUrl, familySlug: located.family.slug }
      const result = await deps.login(target, creds)
      if (!result.ok) {
        setError(ERROR_TEXT[result.error])
        return
      }
      try {
        const saved = await deps.saveServer({
          baseUrl: located.baseUrl,
          familySlug: located.family.slug,
          familyName: located.family.name,
          deploymentMode: located.config.deploymentMode,
          authType: located.authType,
        })
        await deps.vault.store(saved.id, creds, { biometric })
        navigate({ name: 'families', toast: t('Saved - {name} is on this phone now.', { name: located.family.name }) })
      } catch {
        setError(ERROR_TEXT['save-failed'])
      }
    } finally {
      setBusy(false)
    }
  }

  // SSO links caretakers only, so a family without caretakers (SYSTEM) can't use it.
  // It runs in the system browser, then hands the session straight to the WebView.
  async function ssoSave() {
    if (!located) return
    setError(null)
    setBusy(true)
    try {
      const result = await deps.sso({ baseUrl: located.baseUrl, familySlug: located.family.slug })
      if (!result.ok) {
        if (result.error !== 'cancelled') setError(ERROR_TEXT[result.error === 'invalid' ? 'sso-invalid' : result.error])
        return
      }
      let saved
      try {
        saved = await deps.saveServer({
          baseUrl: located.baseUrl,
          familySlug: located.family.slug,
          familyName: located.family.name,
          deploymentMode: located.config.deploymentMode,
          authType: located.authType,
          sso: true,
        })
        await deps.touch(saved.id)
      } catch {
        setError(ERROR_TEXT['save-failed'])
        return
      }
      void deps.registerPush(saved, result.token).catch(() => { /* best-effort */ })
      // Self-bounded; must finish before openUrl kills this JS.
      try { await deps.ensureWidgetKey(saved, result.token) } catch { /* never block handoff */ }
      deps.openUrl(sessionHandoffUrl(located.baseUrl, result))
    } finally {
      setBusy(false)
    }
  }

  const cleartext = located?.baseUrl.startsWith('http://') ?? false
  const host = located ? new URL(located.baseUrl).host : ''
  const hosted = host === 'sprout-track.com' || host.endsWith('.sprout-track.com')
  const canVerify = creds !== null

  return (
    <div className="m-scr">
      <Header title={t('Connect to a family')} onBack={() => navigate(hasFamilies ? { name: 'families' } : { name: 'fork' })} />
      <div className="m-bd">
        <div className="f-grid">
          <div>
            <label className="fl" htmlFor="addr">{t('Family link')}</label>
            <input className="fi" id="addr" value={input} autoCapitalize="none" spellCheck="false"
              placeholder={t('myhost.com/smith-family')}
              onChange={e => { setInput(e.target.value); setLocated(null); setError(null) }} />
            <p className="fh">{t('The same address you’d open in a browser - hosted or self-hosted.')}</p>
          </div>
          {!located && (
            <button className="m-btn" disabled={busy || input.trim() === ''} onClick={() => void locate()}>
              {busy ? t('Knocking on the door…') : t('Find my family')}
            </button>
          )}
          {error && !located && <ErrBox>{error}</ErrBox>}
          {located && <>
            <div className="fam-card" style={{ cursor: 'default' }}>
              <div className={'fam-av' + (hosted ? '' : ' apr')}>{located.family.name[0]}</div>
              <div className="t">
                <div className="nm">{located.family.name}</div>
                <div className="host">{host}</div>
              </div>
              <span className={'chip ' + (hosted ? 'c-teal' : 'c-apr')}>{hosted ? t('Hosted') : t('Self-hosted')}</span>
            </div>
            {cleartext && <WarnBox>{t('Heads up - this connection isn’t encrypted. Fine on your home network, risky on public Wi-Fi.')}</WarnBox>}
            <div className="fgroup">
              <b>{t('How you sign in')}</b>
              <p className="fh">{located.authType === 'CARETAKER'
                ? t('Same ID and PIN as the website - we check it with your server, then keep it safe here.')
                : t('Same PIN as the website - we check it with your server, then keep it safe here.')}</p>
              <CredentialFields authType={located.authType} onChange={onCredsChange} />
            </div>
            <BioCheck checked={biometric} onChange={setBiometric} />
            {error && <ErrBox>{error}</ErrBox>}
            <button className="m-btn" disabled={busy || !canVerify} onClick={() => void verifyAndSave()}>
              {busy ? t('Checking with your server…') : t('Verify & save')}
            </button>
            {located.oidc.enabled && located.authType === 'CARETAKER' && (
              <button className="m-btn ghost" disabled={busy} onClick={() => void ssoSave()}>
                {located.oidc.label ?? t('Sign in with SSO')}
              </button>
            )}
          </>}
        </div>
      </div>
    </div>
  )
}
