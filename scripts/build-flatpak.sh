#!/usr/bin/env bash
set -euo pipefail

# Build self-contained .flatpak bundle for My Notes on x86_64 or aarch64.
# Usage: ./scripts/build-flatpak.sh [x86_64|aarch64]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCH="${1:-$(uname -m)}"
case "$ARCH" in
  amd64|x86_64) FLATPAK_ARCH="x86_64"; RUST_TARGET="x86_64-unknown-linux-gnu" ;;
  arm64|aarch64) FLATPAK_ARCH="aarch64"; RUST_TARGET="aarch64-unknown-linux-gnu" ;;
  *) echo "Unsupported arch: $ARCH" >&2; exit 1 ;;
esac

FLATPAK_DIR="$ROOT_DIR/packaging/flatpak"
PAYLOAD_DIR="$FLATPAK_DIR/build-payload"
BUILD_DIR="$ROOT_DIR/dist/flatpak-build-${FLATPAK_ARCH}"
REPO_DIR="$ROOT_DIR/dist/flatpak-repo-${FLATPAK_ARCH}"
OUT_BUNDLE="$ROOT_DIR/dist/MyNotes-${FLATPAK_ARCH}.flatpak"

mkdir -p "$ROOT_DIR/dist" "$PAYLOAD_DIR"

# Locate or build Tauri binary and CLI payload
BIN_CANDIDATE="$ROOT_DIR/application/packages/desktop/src-tauri/target/${RUST_TARGET}/release/my-notes"
DEFAULT_BIN="$ROOT_DIR/application/packages/desktop/src-tauri/target/release/my-notes"

if [[ ! -x "$BIN_CANDIDATE" && -x "$DEFAULT_BIN" && "$FLATPAK_ARCH" == "$(uname -m)" ]]; then
  BIN_CANDIDATE="$DEFAULT_BIN"
fi

if [[ ! -x "$BIN_CANDIDATE" ]]; then
  echo "Building Tauri release binary for ${RUST_TARGET}..."
  (
    cd "$ROOT_DIR/application"
    pnpm --filter desktop sync-version
    pnpm --filter shared build
    pnpm --filter @notes/cli build
    pnpm --filter web build
    cargo build --manifest-path packages/desktop/src-tauri/Cargo.toml --release --target "$RUST_TARGET"
  )
fi

cp -f "$BIN_CANDIDATE" "$PAYLOAD_DIR/my-notes"
chmod +x "$PAYLOAD_DIR/my-notes"

CLI_MJS="$ROOT_DIR/application/packages/cli/dist/pn.mjs"
if [[ -f "$CLI_MJS" ]]; then
  cp -f "$CLI_MJS" "$PAYLOAD_DIR/pn.mjs"
else
  printf '// placeholder\n' > "$PAYLOAD_DIR/pn.mjs"
fi

cp -f "$ROOT_DIR/application/packages/web/public/icon-512.png" "$PAYLOAD_DIR/icon-512.png"
cp -f "$ROOT_DIR/application/packages/desktop/src-tauri/icons/128x128.png" "$PAYLOAD_DIR/icon-128.png"

echo "Packaging Flatpak (${FLATPAK_ARCH})..."
rm -rf "$BUILD_DIR" "$REPO_DIR"
flatpak-builder \
  --force-clean \
  --arch="$FLATPAK_ARCH" \
  --repo="$REPO_DIR" \
  --disable-rofiles-fuse \
  "$BUILD_DIR" \
  "$FLATPAK_DIR/com.mynotes.App.yml"

flatpak build-bundle \
  --arch="$FLATPAK_ARCH" \
  "$REPO_DIR" \
  "$OUT_BUNDLE" \
  com.mynotes.App

echo "Built Flatpak bundle: $OUT_BUNDLE"
