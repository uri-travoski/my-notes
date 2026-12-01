#!/usr/bin/env bash
set -euo pipefail

# Build macOS .app and .dmg (universal, aarch64, or x86_64).
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi
TARGET="${1:-universal-apple-darwin}"

case "$TARGET" in
  universal|universal-apple-darwin) RUST_TARGET="universal-apple-darwin" ;;
  aarch64|arm64|aarch64-apple-darwin) RUST_TARGET="aarch64-apple-darwin" ;;
  x86_64|amd64|x86_64-apple-darwin) RUST_TARGET="x86_64-apple-darwin" ;;
  *) echo "Unsupported macOS target: $TARGET" >&2; exit 1 ;;
esac

cd "$ROOT_DIR/application"
pnpm --filter desktop tauri build --target "$RUST_TARGET" --bundles app,dmg
