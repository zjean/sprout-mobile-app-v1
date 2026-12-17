---
name: release-ios
description: Use when the iOS IPA has to be attached to a GitHub release of this app, for instance because CI's macOS runner never picked up the ios job ("The job was not acquired by Runner"), or the user asks to build the iOS release locally, upload the IPA, or release the iOS app.
---

# Release the iOS app locally

CI (`.github/workflows/build.yml`) builds the APK and IPA on a `v*` tag, but GitHub's macOS queue often never starts the ios job. This builds the same unsigned IPA on this Mac and attaches it to the release.

## Run

The tag must already be pushed. Then, from the repo root:

```bash
bash .claude/skills/release-ios/release-ios.sh v1.2.0
```

The script:
1. checks out the tag in a temp worktree and runs `npm ci`, `npm run build`, `npx cap sync ios`, and an unsigned `xcodebuild archive`, the same steps as CI.
2. zips it as `sprout-track-<tag>-unsigned.ipa`, CI's file name.
3. creates the release if the tag has none yet, uploads the IPA, and replaces an older copy with `--clobber`.
4. prints the release URL and its files.

## Before you run it

- **New release:** run `git tag -a vX.Y.Z -m vX.Y.Z <commit>` and `git push origin vX.Y.Z`. CI then creates the release and attaches the APK. The script doesn't wait for CI.
- **App version:** the version the app reports is set by hand in four places: `versionName`/`versionCode` in `android/app/build.gradle`, `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION` in `ios/App/App.xcodeproj/project.pbxproj`, `appendUserAgent` in `capacitor.config.ts`, and `package.json`. Bump them in a commit before tagging, or the app reports the old version.
- **Releases are public.** Confirm the tag with the user before pushing it.

## Good to know

- If CI's ios job runs later, it replaces this IPA with its own build of the same tag. That's harmless.
- The IPA is unsigned. Users re-sign it with AltStore, Sideloadly, or their own certificate.
- Needs Xcode and an authenticated `gh` on this Mac.
