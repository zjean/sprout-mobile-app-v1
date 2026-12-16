import { Bold } from '../components/chrome'
import { t } from '../i18n'

/** Shown instead of the app when Android System WebView is too old (see webview-version.ts). */
export default function WebViewUpdate() {
  return (
    <div className="m-root">
      <div className="m-scr">
        <div className="center-scr">
          <img className="pulse-logo" src="/logo.png" alt="" />
          <h2>{t('One update needed')}</h2>
          <p style={{ color: 'var(--color-sub)', fontSize: 15 }}>
            <Bold text={t('Sprout Track needs a newer {webview} than this phone has. Open the Play Store, update {webview}, then open Sprout Track again.')} value="Android System WebView" />
          </p>
        </div>
      </div>
    </div>
  )
}
