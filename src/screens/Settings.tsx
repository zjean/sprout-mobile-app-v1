import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import type { Screen } from '../App'
import { Header } from '../components/chrome'
import { Ic } from '../components/Icons'
import { createVault } from '../services/credential-vault'
import { permissionState, unregisterFrom, type PermissionState } from '../services/push'
import { getOptIn, setOptIn, getLastToken, type OptIn } from '../services/push-opt-in'
import { listServers } from '../services/server-registry'
import { t } from '../i18n'

export const AUTO_OPEN_KEY = 'auto-open-default'

export async function isAutoOpenEnabled(): Promise<boolean> {
  const { value } = await Preferences.get({ key: AUTO_OPEN_KEY })
  return value !== 'false'
}

/** Driven by live OS state, not the stored preference alone - a user can revoke
 *  permission in OS settings at any time and a preference-driven row would lie. */
export function notificationRowState(perm: PermissionState, optIn: OptIn): 'on' | 'off' | 'blocked' {
  if (perm === 'denied') return 'blocked'
  return perm === 'granted' && optIn === 'granted' ? 'on' : 'off'
}

export default function Settings({
  navigate, platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android',
}: {
  navigate: (s: Screen) => void
  platform?: 'ios' | 'android'
}) {
  const [autoOpen, setAutoOpen] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [defName, setDefName] = useState<string | null>(null)
  const [notif, setNotif] = useState<'on' | 'off' | 'blocked'>('off')

  useEffect(() => { void isAutoOpenEnabled().then(setAutoOpen) }, [])
  useEffect(() => { void listServers().then(entries => setDefName(entries.find(e => e.isDefault)?.familyName ?? null)) }, [])
  useEffect(() => {
    void (async () => setNotif(notificationRowState(await permissionState(), await getOptIn())))()
  }, [])

  async function toggleAutoOpen(next: boolean) {
    setAutoOpen(next)
    await Preferences.set({ key: AUTO_OPEN_KEY, value: String(next) })
  }

  async function turnOffNotifications() {
    setNotif('off')
    await setOptIn('declined')
    // Best effort - stops this phone's notifications immediately rather than
    // waiting for the token to go stale on the server. Must never block the
    // row from flipping, including a failed *read* of the stored token, not
    // just a failed unregister - same pattern as clearAll and Families.remove.
    try {
      const token = await getLastToken()
      if (token) {
        for (const entry of await listServers()) {
          await unregisterFrom(entry.baseUrl, token)
        }
      }
    } catch {
      // Best effort - see comment above.
    }
  }

  async function clearAll() {
    const vault = createVault()
    for (const entry of await listServers()) {
      try {
        const token = await getLastToken()
        if (token) await unregisterFrom(entry.baseUrl, token)
      } catch {
        // Best effort - a failed read/unregister must never block clearing.
      }
      await vault.clear(entry.id)
    }
    await Preferences.clear()
    setConfirming(false)
    navigate({ name: 'fork' })
  }

  return (
    <div className="m-scr">
      <Header title={t('Settings')} onBack={() => navigate({ name: 'families' })} />
      <div className="m-bd">
        <div className="sect">
          <div className="swrow">
            <div className="t">
              <b>{t('Open my starred family automatically')}</b>
              <p>{t('Skip the list - the family marked with')} <Ic id="i-starf" s={13} style={{ color: 'var(--color-apricot)', verticalAlign: -1 }} /> {defName ? <>(<b style={{ fontWeight: 700 }}>{defName}</b>)</> : ''} {t('opens the moment the app does. Your unlock is still the gate.')}</p>
            </div>
            <button className={'sw' + (autoOpen ? ' on' : '')} role="switch" aria-checked={autoOpen}
              aria-label={t('Open my starred family automatically')} onClick={() => void toggleAutoOpen(!autoOpen)}><i></i></button>
          </div>
        </div>
        <div className="sect">
          <div className="sect-hd"><Ic id="i-bell" s={19} /><h3>{t('Notifications')}</h3></div>
          {notif === 'on' && (
            <div className="swrow">
              <div className="t">
                <b>{t('On for this phone')}</b>
                <p>{t('Feed and medicine timers, and what your co-parent logs while you’re away.')}</p>
              </div>
              <button className="sw on" role="switch" aria-checked={true}
                aria-label={t('Notifications')} onClick={() => void turnOffNotifications()}><i></i></button>
            </div>
          )}
          {notif === 'off' && (
            <>
              <p style={{ marginBottom: 12 }}>{t('Get a nudge for feed and medicine timers, and for what your co-parent logs while you’re away.')}</p>
              <button className="m-btn sm" onClick={() => navigate({ name: 'push-intro', next: { name: 'settings' } })}>{t('Turn on notifications')}</button>
            </>
          )}
          {/* Android has no URL scheme this shell can open straight into notification
              settings (unlike iOS's app-settings:), so it gets guidance text instead of
              a live link-out - a silent no-op button would be worse than no button. */}
          {notif === 'blocked' && platform === 'ios' && (
            <>
              <p style={{ marginBottom: 12 }}>{t('Turned off in your phone’s settings.')}</p>
              <button className="m-btn ghost sm" onClick={() => window.location.assign('app-settings:')}>{t('Open settings')}</button>
            </>
          )}
          {notif === 'blocked' && platform === 'android' && (
            <p>{t('Turned off in your phone’s settings. Open your phone’s Settings app, find Sprout Track, and turn Notifications back on.')}</p>
          )}
        </div>
        <div className="sect">
          <div className="sect-hd"><Ic id="i-shield" s={19} /><h3>{t('Your sign-ins stay put')}</h3></div>
          <p>{t('Saved PINs and passwords live in this phone’s secure keychain and never leave it. Remove a family and its sign-in goes with it.')}</p>
        </div>
        <div className="sect">
          <div className="sect-hd"><Ic id="i-alert" s={19} style={{ color: 'var(--color-rust)' }} /><h3 style={{ color: 'var(--color-rust)' }}>{t('Clear this phone')}</h3></div>
          <p style={{ marginBottom: 12 }}>{t('Removes every saved family and sign-in from this phone. Your family’s data stays safe on the server.')}</p>
          {confirming ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <p style={{ fontWeight: 700, color: 'var(--color-rust)' }}>{t('This clears the book from this phone - the server keeps everything. Sure?')}</p>
              <div style={{ display: 'flex', gap: 9 }}>
                <button className="m-btn danger solid sm" onClick={() => void clearAll()}>{t('Yes, clear it')}</button>
                <button className="m-btn ghost sm" onClick={() => setConfirming(false)}>{t('Keep it')}</button>
              </div>
            </div>
          ) : (
            <button className="m-btn danger sm" onClick={() => setConfirming(true)}>{t('Clear all data')}</button>
          )}
        </div>
        <p style={{ textAlign: 'center', fontSize: 12.5, color: 'var(--color-sub)', marginTop: 22 }}>
          Sprout Track Mobile v0.1.0<br />{t('The tracker itself lives on your server.')}
        </p>
      </div>
    </div>
  )
}
