import { useEffect, useRef } from 'react'
import type { Screen } from '../App'
import { connectToFamily, type ConnectDeps, type ConnectOutcome } from '../services/connect'
import type { ServerEntry } from '../services/server-registry'
import { t } from '../i18n'

export default function Connecting({
  entry, route, fresh, navigate, connect = connectToFamily,
}: {
  entry: ServerEntry
  route?: string
  fresh?: boolean
  navigate: (s: Screen) => void
  connect?: (entry: ServerEntry, depsOverride?: Partial<ConnectDeps>, route?: string, fresh?: boolean) => Promise<ConnectOutcome>
}) {
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      const outcome = await connect(entry, undefined, route, fresh)
      if (outcome === 'offline') navigate({ name: 'offline', entry })
      else if (outcome === 'locked') navigate({ name: 'families', notice: 'locked' })
      else if (outcome === 'needs-reauth') navigate({ name: 'reauth', entry })
      // 'navigated' means the webview is navigating away — keep showing.
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const host = new URL(entry.baseUrl).host
  return (
    <div className="m-scr">
      <div className="center-scr">
        <img className="pulse-logo" src="/logo.png" alt="" />
        <h2>{t('Opening {family}…', { family: entry.familyName })}</h2>
        <p style={{ color: 'var(--color-sub)', fontSize: 14.5 }}>{host} · {entry.sso ? t('signing you in with single sign-on') : t('signing you in with your saved credentials')}</p>
        <div className="dots"><i></i><i></i><i></i></div>
      </div>
    </div>
  )
}
