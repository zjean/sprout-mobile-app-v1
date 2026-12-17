#!/usr/bin/env bash
# Build the unsigned IPA from a pushed tag and attach it to that tag's GitHub release,
# creating the release if it doesn't exist yet. Same build and file name as build.yml.
# Usage: bash .claude/skills/release-ios/release-ios.sh v1.2.0
set -euo pipefail
TAG=${1:?usage: release-ios.sh <tag, e.g. v1.2.0>}
IPA="sprout-track-$TAG-unsigned.ipa"
ROOT=$(git rev-parse --show-toplevel)

git -C "$ROOT" fetch -q --tags origin
git -C "$ROOT" ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null \
  || { echo "Tag $TAG is not on origin. Tag and push it first: git tag -a $TAG -m $TAG && git push origin $TAG" >&2; exit 1; }

# Build from the tag in a throwaway worktree: uncommitted work in the checkout never ships.
WORK=$(mktemp -d)
trap 'cd "$ROOT"; git -C "$ROOT" worktree remove --force "$WORK/src" 2>/dev/null || true; rm -rf "$WORK"' EXIT
git -C "$ROOT" worktree add -q --detach "$WORK/src" "$TAG"
cd "$WORK/src"

npm ci --no-audit --no-fund
npm run build
npx cap sync ios
xcodebuild archive -quiet \
  -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$WORK/App.xcarchive" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""

mkdir "$WORK/Payload"
cp -R "$WORK/App.xcarchive/Products/Applications/App.app" "$WORK/Payload/"
(cd "$WORK" && zip -qry "$IPA" Payload)

# CI's android job may be creating the release at the same moment: create, else upload.
gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --verify-tag --generate-notes || true
gh release upload "$TAG" "$WORK/$IPA" --clobber
gh release view "$TAG" --json url,assets -q '.url, (.assets[] | "  \(.name)  \(.size) bytes")'
