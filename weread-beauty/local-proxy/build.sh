#!/bin/sh
# Cross-compile the on-device ARMv7 Go proxy and build a single-folder KUAL zip.
set -eu
cd "$(dirname "$0")"

WB_DIR="$(cd .. && pwd)"
DIST_DIR="$WB_DIR/dist"
mkdir -p "$DIST_DIR"

stage="$(mktemp -d "$DIST_DIR/.local-proxy.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT

root="$stage/weread-local-proxy"
mkdir -p "$root/fonts"

cp package/config.xml package/menu.json package/start.sh package/loopback.sh package/open-fonts.sh package/stop.sh README.md "$root/"
cp package/framebuffer.lua ../standalone/fullscreen/screen.lua ../standalone/fullscreen/turn.lua "$root/"
chmod +x "$root/start.sh" "$root/open-fonts.sh" "$root/stop.sh"
sh -n "$root/start.sh"
sh -n "$root/loopback.sh"
sh -n "$root/open-fonts.sh"
sh -n "$root/stop.sh"

# Embed the device glyph table if present (enables STSong / STKai / STHeiti).
if [ -f "$WB_DIR/fonts/ink/fzys-v1.table" ]; then
    cp "$WB_DIR/fonts/ink/fzys-v1.table" "$root/fonts/"
fi

# Optionally copy pre-built .woff fonts from EXTRA_FONTS directory.
if [ -n "${EXTRA_FONTS:-}" ] && [ -d "$EXTRA_FONTS" ]; then
    for wf in "$EXTRA_FONTS"/*.woff; do
        if [ -f "$wf" ]; then
            cp "$wf" "$root/fonts/"
        fi
    done
fi

# Cross-compile static ARMv7 binary (zero libc / armel vs armhf ABI dependency).
GOARM_VAL="${GOARM:-7}"
(
    cd "$WB_DIR"
    CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM="$GOARM_VAL" \
        go build -trimpath -ldflags="-s -w" -o "$root/weread-proxy" .
)

out="$DIST_DIR/WeRead-local-proxy.zip"
(cd "$stage" && COPYFILE_DISABLE=1 bsdtar --format zip -cf package.zip weread-local-proxy)
unzip -tq "$stage/package.zip"
mv "$stage/package.zip" "$out"
ls -lh "$out"
