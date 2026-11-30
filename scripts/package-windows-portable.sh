#!/usr/bin/env bash
set -euo pipefail

# Package Windows portable directory & zip containing my-notes.exe + portable.flag + data/.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCH="${1:-x86_64}"
case "$ARCH" in
  x86_64|amd64) ARCH="x86_64"; RUST_TARGET="x86_64-pc-windows-msvc" ;;
  aarch64|arm64) ARCH="aarch64"; RUST_TARGET="aarch64-pc-windows-msvc" ;;
  *) echo "Unsupported Windows arch: $ARCH" >&2; exit 1 ;;
esac

EXE_PATH="$ROOT_DIR/application/packages/desktop/src-tauri/target/${RUST_TARGET}/release/my-notes.exe"
if [[ ! -f "$EXE_PATH" ]]; then
  EXE_PATH="$ROOT_DIR/application/packages/desktop/src-tauri/target/release/my-notes.exe"
fi
if [[ ! -f "$EXE_PATH" ]]; then
  echo "my-notes.exe not found. Build with tauri build first." >&2
  exit 1
fi

STAGE="$ROOT_DIR/dist/MyNotes-Windows-${ARCH}-Portable"
ZIP_OUT="$ROOT_DIR/dist/MyNotes-Windows-${ARCH}-Portable.zip"
rm -rf "$STAGE" "$ZIP_OUT"
mkdir -p "$STAGE/data"

cp -f "$EXE_PATH" "$STAGE/my-notes.exe"
printf "portable=true\n" > "$STAGE/portable.flag"
if [[ -f "$ROOT_DIR/application/packages/cli/dist/pn.mjs" ]]; then
  cp -f "$ROOT_DIR/application/packages/cli/dist/pn.mjs" "$STAGE/pn.mjs"
fi

(cd "$STAGE" && zip -r "$ZIP_OUT" .)
echo "Created portable archive: $ZIP_OUT"
