#!/usr/bin/env bash
set -euo pipefail

# Build Linux .deb, .rpm, .AppImage (and optional .flatpak if flatpak-builder is present)
# for x86_64 or aarch64.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi
ARCH="${1:-$(uname -m)}"
case "$ARCH" in
  amd64|x86_64) ARCH="x86_64"; RUST_TARGET="x86_64-unknown-linux-gnu" ;;
  arm64|aarch64) ARCH="aarch64"; RUST_TARGET="aarch64-unknown-linux-gnu" ;;
  *) echo "Unsupported Linux arch: $ARCH" >&2; exit 1 ;;
esac

cd "$ROOT_DIR/application"
export APPIMAGE_EXTRACT_AND_RUN=1
pnpm --filter desktop tauri build --target "$RUST_TARGET" --bundles deb,rpm,appimage

if command -v flatpak-builder >/dev/null 2>&1; then
  "$ROOT_DIR/scripts/build-flatpak.sh" "$ARCH"
fi
