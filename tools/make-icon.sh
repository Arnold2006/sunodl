#!/usr/bin/env bash
# Rebuild assets/icon.png and assets/icon.ico from assets/icon-source.jpg.
set -euo pipefail
cd "$(dirname "$0")/.."

FF="${FF:-bin/ffmpeg.exe}"
BUN_BIN="${BUN:-${FREEBUFF_BUN:-bun}}"
TMP=".cache/icons"
SIZES="16 24 32 48 64 128 256"

mkdir -p "$TMP" assets

# Cut the white corners off the artwork and round the tile to a 210 px radius.
"$FF" -hide_banner -loglevel error -y -i "$(cygpath -w assets/icon-source.jpg)" \
  -vf "crop=1000:1000:12:12,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(pow(max(210-X,0),2)+pow(max(210-Y,0),2)+pow(max(X-789,0),2)+pow(max(Y-789,0),2),44100),255,0)'" \
  -frames:v 1 "$(cygpath -w "$TMP/masked.png")"

"$FF" -hide_banner -loglevel error -y -i "$(cygpath -w "$TMP/masked.png")" \
  -vf "scale=512:512:flags=lanczos" -frames:v 1 "$(cygpath -w "$TMP/icon-512.png")"
cp "$TMP/icon-512.png" assets/icon.png

SPECS=""
for size in $SIZES; do
  "$FF" -hide_banner -loglevel error -y -i "$(cygpath -w "$TMP/masked.png")" \
    -vf "scale=${size}:${size}:flags=lanczos" -f rawvideo -pix_fmt rgba \
    "$(cygpath -w "$TMP/raw-${size}.bin")"
  SPECS="$SPECS ${size}:$TMP/raw-${size}.bin"
done

# shellcheck disable=SC2086
"$BUN_BIN" tools/ico.js assets/icon.ico $SPECS
echo "Icons ready: assets/icon.png and assets/icon.ico"
