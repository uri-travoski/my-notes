#!/usr/bin/env bash
set -euo pipefail

# Build iOS & iPadOS (arm64) unsigned/ad-hoc .ipa (suitable for AltStore / SideStore / re-signing / TestFlight).
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi
cd "$ROOT_DIR/application"

pnpm --filter desktop sync-version
pnpm --filter shared build
pnpm --filter @notes/cli build
pnpm --filter web build

DESKTOP_DIR="$ROOT_DIR/application/packages/desktop"
GEN_APPLE="$DESKTOP_DIR/src-tauri/gen/apple"
OUT_DIR="$ROOT_DIR/dist"
mkdir -p "$OUT_DIR"

# If gitignored directories (Sources, Externals, assets) do not exist on a fresh clone,
# run `tauri ios init --ci` while preserving custom Info.plist / entitlements / icons / Share target.
if [[ ! -d "$GEN_APPLE/Sources" || ! -d "$GEN_APPLE/assets" ]]; then
  BACKUP_DIR="$(mktemp -d)"
  cp -R "$GEN_APPLE/my-notes_iOS" "$BACKUP_DIR/my-notes_iOS"
  cp -R "$GEN_APPLE/Assets.xcassets" "$BACKUP_DIR/Assets.xcassets"
  cp "$GEN_APPLE/Podfile" "$BACKUP_DIR/Podfile"

  pnpm --filter desktop tauri ios init --ci

  mkdir -p "$GEN_APPLE/my-notes_iOS" "$GEN_APPLE/assets" "$GEN_APPLE/Externals"
  cp -R "$BACKUP_DIR/my-notes_iOS/." "$GEN_APPLE/my-notes_iOS/"
  cp -R "$BACKUP_DIR/Assets.xcassets/." "$GEN_APPLE/Assets.xcassets/"
  cp -f "$BACKUP_DIR/Podfile" "$GEN_APPLE/Podfile"

  bash "$DESKTOP_DIR/scripts/apply-ios-appearance-icons.sh"
  rm -rf "$BACKUP_DIR"
fi

if command -v xcodegen >/dev/null 2>&1; then
  (cd "$GEN_APPLE" && xcodegen generate)
fi

rm -rf "$GEN_APPLE/build"
pnpm --filter desktop tauri ios build --ci --no-sign --target aarch64

BUILT_IPA="$(find "$GEN_APPLE/build" -maxdepth 4 -name '*.ipa' | head -n 1 || true)"
if [[ -n "$BUILT_IPA" ]]; then
  cp -f "$BUILT_IPA" "$OUT_DIR/MyNotes-iOS-arm64-unsigned.ipa"
else
  APP_BUNDLE="$(find "$GEN_APPLE/build" -maxdepth 5 -path '*/Products/Applications/*.app' | head -n 1 || true)"
  if [[ -z "$APP_BUNDLE" ]]; then
    echo "Failed to locate built .ipa or .app in $GEN_APPLE/build" >&2
    exit 1
  fi
  PAYLOAD_TMP="$(mktemp -d)"
  trap 'rm -rf "$PAYLOAD_TMP"' EXIT
  mkdir -p "$PAYLOAD_TMP/Payload"
  cp -R "$APP_BUNDLE" "$PAYLOAD_TMP/Payload/"
  (cd "$PAYLOAD_TMP" && zip -qr "$OUT_DIR/MyNotes-iOS-arm64-unsigned.ipa" Payload)
fi

echo "Built iOS/iPadOS .ipa: $OUT_DIR/MyNotes-iOS-arm64-unsigned.ipa"
