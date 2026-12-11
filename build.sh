#!/usr/bin/env bash
# Build the standalone Windows app folder: SunoDL/SunoDL.exe
set -euo pipefail
cd "$(dirname "$0")"

# The MP3 encoder is not committed (79 MB). bun install puts it in node_modules.
if [ ! -f bin/ffmpeg.exe ]; then
  if [ -f node_modules/ffmpeg-static/ffmpeg.exe ]; then
    cp node_modules/ffmpeg-static/ffmpeg.exe bin/ffmpeg.exe
    cp node_modules/ffmpeg-static/ffmpeg.exe.LICENSE bin/FFMPEG-LICENSE.txt 2>/dev/null || true
  else
    echo "bin/ffmpeg.exe is missing. Run: bun install" >&2
    exit 1
  fi
fi

VERSION="45.7.0"
NAME="electron-v${VERSION}-win32-x64.zip"
URL="https://github.com/electron/electron/releases/download/v${VERSION}/${NAME}"
CACHE=".cache"
DIST="SunoDL"

mkdir -p "$CACHE"
if [ ! -f "$CACHE/$NAME" ]; then
  echo "Downloading Electron ${VERSION} (about 110 MB, once)..."
  curl -L --fail --retry 3 --progress-bar -o "$CACHE/$NAME.part" "$URL"
  mv "$CACHE/$NAME.part" "$CACHE/$NAME"
fi

echo "Unpacking into $DIST/..."
rm -rf "$DIST"
mkdir -p "$DIST"
unzip -q "$CACHE/$NAME" -d "$DIST"

if [ ! -f "$DIST/electron.exe" ]; then
  echo "ERROR: electron.exe is missing in the archive." >&2
  exit 1
fi
mv "$DIST/electron.exe" "$DIST/SunoDL.exe"

mkdir -p "$DIST/resources/app/assets" "$DIST/resources/bin"
cp src/package.json src/main.js src/preload.js src/ui.html "$DIST/resources/app/"
cp assets/icon.png assets/icon.ico "$DIST/resources/app/assets/"
cp bin/ffmpeg.exe bin/FFMPEG-LICENSE.txt "$DIST/resources/bin/"

if [ ! -f tools/rcedit-x64.exe ]; then
  curl -L --fail -o tools/rcedit-x64.exe \
    "https://github.com/electron/rcedit/releases/latest/download/rcedit-x64.exe"
fi
./tools/rcedit-x64.exe "$(cygpath -w "$DIST/SunoDL.exe")" \
  --set-icon "$(cygpath -w assets/icon.ico)" \
  --set-version-string "ProductName" "SunoDL" \
  --set-version-string "FileDescription" "SunoDL" > /dev/null

echo "Built $DIST/SunoDL.exe"
echo "Check it with: $DIST/SunoDL.exe --selftest \"<suno link>\""
