import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The app and the home screen widget ship as one version. package.json is the source;
// every other place must match it, or a release reports the wrong version (v1.1.0 shipped
// as 1.0.0, v1.2.0 had a widget at 1.0).
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8')
const version: string = JSON.parse(read('package.json')).version

describe('version sync', () => {
  it('package-lock.json matches package.json', () => {
    const lock = JSON.parse(read('package-lock.json'))
    expect([lock.version, lock.packages[''].version]).toEqual([version, version])
  })

  it('Android versionName matches', () => {
    expect(read('android/app/build.gradle')).toMatch(new RegExp(`versionName "${version}"`))
  })

  it('both user agents carry the version', () => {
    const ua = [...read('capacitor.config.ts').matchAll(/SproutTrackApp\/([\d.]+)/g)].map((m) => m[1])
    expect(ua).toEqual([version, version])
  })

  it('iOS app and widget share one project-level version and build number', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj')
    // Set only on the project's Debug and Release; a per-target value would let the widget drift.
    const marketing = [...pbx.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1])
    expect(marketing).toEqual([version, version])
    const build = [...pbx.matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g)].map((m) => m[1])
    const versionCode = read('android/app/build.gradle').match(/versionCode (\d+)/)![1]
    expect(build).toEqual([versionCode, versionCode])
  })
})
