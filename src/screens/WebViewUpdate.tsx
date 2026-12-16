/** Shown instead of the app when Android System WebView is too old (see webview-version.ts). */
export default function WebViewUpdate() {
  return (
    <div className="m-root">
      <div className="m-scr">
        <div className="center-scr">
          <img className="pulse-logo" src="/logo.png" alt="" />
          <h2>One update needed</h2>
          <p style={{ color: 'var(--color-sub)', fontSize: 15 }}>
            Sprout Track needs a newer <b>Android System WebView</b> than this phone has. Open the Play Store,
            update <b>Android System WebView</b>, then open Sprout Track again.
          </p>
        </div>
      </div>
    </div>
  )
}
