/**
 * The server's web UI is built with Tailwind v4, which needs Chrome 111+. An older
 * Android System WebView renders it without its colors (white header text on white),
 * so the shell stops at an update notice instead of opening a family.
 */
export const MIN_ANDROID_WEBVIEW = 111

export function androidWebViewTooOld(userAgent: string): boolean {
  if (!/Android/.test(userAgent)) return false
  const match = /Chrome\/(\d+)/.exec(userAgent)
  return match !== null && Number(match[1]) < MIN_ANDROID_WEBVIEW
}
