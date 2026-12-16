import { expect, test } from 'vitest'
import { androidWebViewTooOld } from './webview-version'

const android = (chrome: string) =>
  `Mozilla/5.0 (Linux; Android 13; sdk_gphone64_arm64 Build/TE1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${chrome} Mobile Safari/537.36 SproutTrackApp/1.0.0 (android)`

test('flags an Android WebView below Chrome 111', () => {
  expect(androidWebViewTooOld(android('109.0.5414.123'))).toBe(true)
  expect(androidWebViewTooOld(android('110.0.0.0'))).toBe(true)
})

test('accepts 111 and newer', () => {
  expect(androidWebViewTooOld(android('111.0.0.0'))).toBe(false)
  expect(androidWebViewTooOld(android('156.0.8078.47'))).toBe(false)
})

test('never flags iOS or a UA without a Chrome version', () => {
  expect(androidWebViewTooOld('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 SproutTrackApp/1.0.0 (ios)')).toBe(false)
  expect(androidWebViewTooOld('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36')).toBe(false)
})
