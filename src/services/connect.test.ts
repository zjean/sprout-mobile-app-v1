import { expect, test, vi } from 'vitest'
import { decodeMessage } from '../../shared/bridge-contract'
import { connectToFamily, sessionHandoffUrl } from './connect'
import { CredentialVault, type VaultBackend } from './credential-vault'
import type { ServerEntry } from './server-registry'
import { ProbeError } from './server-probe'

const entry: ServerEntry = {
  id: 'srv1', baseUrl: 'https://x.com', familySlug: 'smith-family', familyName: 'Smith',
  deploymentMode: 'selfhosted', authType: 'SYSTEM', lastUsedAt: null, isDefault: true,
}

function vaultWith(creds: unknown): CredentialVault {
  const backend: VaultBackend = {
    get: async () => (creds ? JSON.stringify({ biometric: false, creds }) : null),
    set: async () => {}, delete: async () => {}, verifyIdentity: async () => true, isAvailable: async () => true,
  }
  return new CredentialVault(backend)
}

test('with stored creds and a live server: logs in and opens log-entry', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt', familySlug: 'smith-family' }),
    touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('navigated')
  const url = openUrl.mock.calls[0][0] as string
  expect(url.startsWith('https://x.com/smith-family/log-entry#bridge-session=')).toBe(true)
})

test('hands the session to the web app via the bridge-session fragment', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt123', familySlug: entry.familySlug, caretakerId: '42' }),
    touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('navigated')
  const url = openUrl.mock.calls[0][0] as string
  const [base, fragment] = url.split('#bridge-session=')
  expect(base).toBe(`${entry.baseUrl}/${entry.familySlug}/log-entry`)
  const decoded = decodeMessage(decodeURIComponent(fragment))
  expect(decoded?.msg).toEqual({
    type: 'sessionInjected', slug: entry.familySlug, token: 'jwt123', caretakerId: '42',
  })
})

test('when the login result familySlug differs from the stored entry, navigates using the result slug', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'account', email: 'a@b.com', password: 'pw' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt-x', familySlug: 'jones-family' }),
    touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('navigated')
  const url = openUrl.mock.calls[0][0] as string
  const [base, fragment] = url.split('#bridge-session=')
  expect(base).toBe(`${entry.baseUrl}/jones-family/log-entry`)
  const decoded = decodeMessage(decodeURIComponent(fragment))
  expect(decoded?.msg).toMatchObject({ slug: 'jones-family' })
})

test('without creds: routes to in-app re-auth (no web navigation)', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith(null), login: vi.fn(), touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('needs-reauth')
  expect(openUrl).not.toHaveBeenCalled()
})

test('invalid stored creds route to re-auth without wiping the credential or navigating', async () => {
  const openUrl = vi.fn()
  const vault = vaultWith({ type: 'pin', loginId: null, securityPin: 'wrong' })
  const clearSpy = vi.spyOn(vault, 'clear')
  const outcome = await connectToFamily(entry, {
    vault,
    login: vi.fn().mockResolvedValue({ ok: false, error: 'invalid' }),
    touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('needs-reauth')
  expect(clearSpy).not.toHaveBeenCalled()
  expect(openUrl).not.toHaveBeenCalled()
})

test('unreachable server returns offline without navigating', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '1' }),
    login: vi.fn().mockResolvedValue({ ok: false, error: 'unreachable' }),
    touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('offline')
  expect(openUrl).not.toHaveBeenCalled()
})

test('lockout returns locked without navigating or wiping creds', async () => {
  const openUrl = vi.fn()
  const vault = vaultWith({ type: 'pin', loginId: null, securityPin: '1' })
  const clearSpy = vi.spyOn(vault, 'clear')
  const outcome = await connectToFamily(entry, {
    vault,
    login: vi.fn().mockResolvedValue({ ok: false, error: 'locked' }),
    touch: vi.fn(), openUrl,
  })
  expect(outcome).toBe('locked')
  expect(openUrl).not.toHaveBeenCalled()
  expect(clearSpy).not.toHaveBeenCalled()
})

test('registers push with the fresh JWT before handing off', async () => {
  const openUrl = vi.fn()
  const registerPush = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt-9', familySlug: 'fam' }),
    touch: vi.fn(), openUrl,
    registerPush,
  })
  expect(outcome).toBe('navigated')
  expect(registerPush).toHaveBeenCalledWith(entry, 'jwt-9')
})

test('still navigates when push registration throws', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt-9', familySlug: 'fam' }),
    touch: vi.fn(), openUrl,
    registerPush: () => { throw new Error('boom') },
  })
  expect(outcome).toBe('navigated')
  expect(openUrl).toHaveBeenCalled()
})

test('does not register push when login fails', async () => {
  const openUrl = vi.fn()
  const registerPush = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '1' }),
    login: vi.fn().mockResolvedValue({ ok: false, error: 'unreachable' }),
    touch: vi.fn(), openUrl,
    registerPush,
  })
  expect(outcome).toBe('offline')
  expect(registerPush).not.toHaveBeenCalled()
})

test('marks that a connect happened so the intro can appear next launch', async () => {
  const openUrl = vi.fn()
  const markConnectedOnce = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt-9', familySlug: 'fam' }),
    touch: vi.fn(), openUrl,
    registerPush: vi.fn(), markConnectedOnce,
  })
  expect(outcome).toBe('navigated')
  expect(markConnectedOnce).toHaveBeenCalled()
})

test('still navigates when marking connected-once throws', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt-9', familySlug: 'fam' }),
    touch: vi.fn(), openUrl,
    markConnectedOnce: () => { throw new Error('boom') },
  })
  expect(outcome).toBe('navigated')
  expect(openUrl).toHaveBeenCalled()
})

test('threads a route through to the handoff URL', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(
    entry,
    {
      vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
      login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt-9', familySlug: 'fam' }),
      touch: vi.fn(), openUrl,
    },
    'medicine',
  )
  expect(outcome).toBe('navigated')
  const url = openUrl.mock.calls[0][0] as string
  expect(url).toContain('/fam/medicine#bridge-session=')
})

test('defaults the handoff to log-entry', () => {
  expect(sessionHandoffUrl('https://s.test', { familySlug: 'fam', token: 't' }))
    .toContain('/fam/log-entry#bridge-session=')
})

test('honours an allow-listed route', () => {
  expect(sessionHandoffUrl('https://s.test', { familySlug: 'fam', token: 't' }, 'medicine'))
    .toContain('/fam/medicine#bridge-session=')
})

test('falls back to log-entry for a route outside the allow-list', () => {
  expect(sessionHandoffUrl('https://s.test', { familySlug: 'fam', token: 't' }, '../evil'))
    .toContain('/fam/log-entry#bridge-session=')
})

const ssoEntry: ServerEntry = { ...entry, authType: 'CARETAKER', sso: true }
const oidcOn = () => vi.fn().mockResolvedValue({ enabled: true, label: null })

test('SSO family: reopens the family in the WebView (its own session) without the vault or the browser', async () => {
  const openUrl = vi.fn()
  const vault = vaultWith(null)
  const retrieve = vi.spyOn(vault, 'retrieve')
  const sso = vi.fn()
  const outcome = await connectToFamily(ssoEntry, { vault, login: vi.fn(), touch: vi.fn(), openUrl, fetchOidc: oidcOn(), sso }, 'medicine')
  expect(outcome).toBe('navigated')
  expect(openUrl).toHaveBeenCalledWith('https://x.com/smith-family/medicine')
  expect(retrieve).not.toHaveBeenCalled()
  expect(sso).not.toHaveBeenCalled()
})

test('SSO family after the web session ended: signs in through the browser and hands off like a PIN login', async () => {
  const openUrl = vi.fn()
  const registerPush = vi.fn()
  const sso = vi.fn().mockResolvedValue({ ok: true, token: 'jwt-sso', familySlug: 'smith-family', caretakerId: 'ct1' })
  const outcome = await connectToFamily(ssoEntry, {
    vault: vaultWith(null), login: vi.fn(), touch: vi.fn(), openUrl, registerPush, markConnectedOnce: vi.fn(), fetchOidc: oidcOn(), sso,
  }, undefined, true)
  expect(outcome).toBe('navigated')
  expect(sso).toHaveBeenCalledWith(ssoEntry)
  expect(registerPush).toHaveBeenCalledWith(ssoEntry, 'jwt-sso')
  expect((openUrl.mock.calls[0][0] as string).startsWith('https://x.com/smith-family/log-entry#bridge-session=')).toBe(true)
})

test('SSO cancelled or refused: re-auth screen', async () => {
  for (const error of ['cancelled', 'invalid']) {
    const outcome = await connectToFamily(ssoEntry, {
      vault: vaultWith(null), login: vi.fn(), touch: vi.fn(), openUrl: vi.fn(), fetchOidc: oidcOn(),
      sso: vi.fn().mockResolvedValue({ ok: false, error }),
    }, undefined, true)
    expect(outcome).toBe('needs-reauth')
  }
})

test('SSO family on an unreachable server: offline', async () => {
  const openUrl = vi.fn()
  const outcome = await connectToFamily(ssoEntry, {
    vault: vaultWith(null), login: vi.fn(), touch: vi.fn(), openUrl,
    fetchOidc: vi.fn().mockRejectedValue(new ProbeError('unreachable')),
  })
  expect(outcome).toBe('offline')
  expect(openUrl).not.toHaveBeenCalled()
})

test('SSO family whose server turned SSO off: falls back to the stored PIN', async () => {
  const outcome = await connectToFamily(ssoEntry, {
    vault: vaultWith(null), login: vi.fn(), touch: vi.fn(), openUrl: vi.fn(),
    fetchOidc: vi.fn().mockResolvedValue({ enabled: false, label: null }), sso: vi.fn(),
  }, undefined, true)
  expect(outcome).toBe('needs-reauth')
})

test('awaits ensureWidgetKey before openUrl, and still opens when it rejects', async () => {
  const order: string[] = []
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  const openUrl = vi.fn(() => { order.push('open') })
  const p = connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt', familySlug: 'smith-family' }),
    touch: vi.fn(), openUrl,
    ensureWidgetKey: async () => { await gate; order.push('key') },
  })
  await new Promise(r => setTimeout(r, 0))
  expect(openUrl).not.toHaveBeenCalled()
  release()
  await p
  expect(order).toEqual(['key', 'open'])

  const open2 = vi.fn()
  await connectToFamily(entry, {
    vault: vaultWith({ type: 'pin', loginId: null, securityPin: '123456' }),
    login: vi.fn().mockResolvedValue({ ok: true, token: 'jwt', familySlug: 'smith-family' }),
    touch: vi.fn(), openUrl: open2,
    ensureWidgetKey: () => Promise.reject(new Error('boom')),
  })
  expect(open2).toHaveBeenCalled()
})
