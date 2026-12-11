#!/usr/bin/env bash
# Build dist/SunoDL.exe: pack, patch the app exe icon and name, then wrap into one file.
set -euo pipefail
cd "$(dirname "$0")/.."

BUN_BIN="${BUN:-${FREEBUFF_BUN:-bun}}"
VERSION=$("$BUN_BIN" -e 'console.log(require("./package.json").version)')

if [ ! -f tools/rcedit-x64.exe ]; then
  echo "Downloading rcedit..."
  curl -L --fail -o tools/rcedit-x64.exe \
    "https://github.com/electron/rcedit/releases/latest/download/rcedit-x64.exe"
fi

"$BUN_BIN" x electron-builder --win --dir

./tools/rcedit-x64.exe "$(cygpath -w dist/win-unpacked/SunoDL.exe)" \
  --set-icon "$(cygpath -w assets/icon.ico)" \
  --set-version-string "ProductName" "SunoDL" \
  --set-version-string "FileDescription" "SunoDL" \
  --set-version-string "OriginalFilename" "SunoDL.exe" \
  --set-version-string "CompanyName" "SunoDL" \
  --set-file-version "$VERSION" \
  --set-product-version "$VERSION"

rm -f dist/SunoDL.exe
"$BUN_BIN" x electron-builder --win portable --x64 --prepackaged dist/win-unpacked
echo "Built dist/SunoDL.exe"
