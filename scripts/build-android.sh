#!/usr/bin/env bash
set -euo pipefail

# Build Android release APK (arm64-v8a, armeabi-v7a, x86_64) and AAB.
# Optional custom signing env vars:
#   ANDROID_KEYSTORE_PATH, ANDROID_STORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD
# If unset, build.gradle.kts automatically falls back to debug signing cleanly.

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

pnpm --filter desktop tauri android build --apk --aab --target aarch64 --target armv7 --target x86_64
