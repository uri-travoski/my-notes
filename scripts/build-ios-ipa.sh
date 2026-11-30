#!/usr/bin/env bash
set -euo pipefail

# Build iOS & iPadOS (arm64) unsigned/ad-hoc .ipa (suitable for AltStore / SideStore / re-signing / TestFlight).
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR/application"

pnpm --filter desktop sync-version
pnpm --filter shared build
pnpm --filter @notes/cli build
pnpm --filter web build

GEN_APPLE="$ROOT_DIR/application/packages/desktop/src-tauri/gen/apple"
OUT_DIR="$ROOT_DIR/dist"
mkdir -p "$OUT_DIR"

if command -v xcodegen >/dev/null 2>&1; then
  (cd "$GEN_APPLE" && xcodegen generate)
fi

pnpm --filter desktop tauri ios build --target aarch64 --ci || true

ARCHIVE_PATH="$GEN_APPLE/build/MyNotes.xcarchive"
xcodebuild \
  -project "$GEN_APPLE/my-notes.xcodeproj" \
  -scheme "privacynotes_iOS" \
  -configuration Release \
  -sdk iphoneos \
  -arch arm64 \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  -archivePath "$ARCHIVE_PATH" \
  archive

APP_BUNDLE="$(find "$ARCHIVE_PATH/Products/Applications" -maxdepth 1 -name '*.app' | head -n 1)"
if [[ -z "$APP_BUNDLE" ]]; then
  echo "Failed to locate .app bundle in archive $ARCHIVE_PATH" >&2
  exit 1
fi

PAYLOAD_TMP="$(mktemp -d)"
trap 'rm -rf "$PAYLOAD_TMP"' EXIT
mkdir -p "$PAYLOAD_TMP/Payload"
cp -R "$APP_BUNDLE" "$PAYLOAD_TMP/Payload/"
(cd "$PAYLOAD_TMP" && zip -qr "$OUT_DIR/MyNotes-iOS-arm64-unsigned.ipa" Payload)

echo "Built iOS/iPadOS .ipa: $OUT_DIR/MyNotes-iOS-arm64-unsigned.ipa"
