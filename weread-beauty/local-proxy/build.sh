#!/bin/sh
# Cross-compile the on-device ARMv7 Go proxy and build a single-folder KUAL zip.
set -eu
cd "$(dirname "$0")"

WB_DIR="$(cd .. && pwd)"
DIST_DIR="$WB_DIR/dist"
mkdir -p "$DIST_DIR"

stage="$(mktemp -d "$DIST_DIR/.local-proxy.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT

# The W4 extension ID and folder preserve installed fonts on upgrades.
case "$#:${1:-}" in
    0:|1:webkit|1:kpw1-webkit) ;;
    *) echo 'Usage: sh build.sh [webkit]' >&2; exit 1 ;;
esac
name=weread-kpw1-webkit
root="$stage/$name"
mkdir -p "$root/fonts"
cp package/config.xml package/menu.json package/start.sh package/loopback.sh package/stop.sh \
    package/webkit.lua ../core/kindle-fonts.sh ../core/kindle-fonts.conf README.md "$root/"
sh -n "$root/kindle-fonts.sh"
chmod +x "$root/start.sh" "$root/stop.sh"
sh -n "$root/start.sh"
sh -n "$root/loopback.sh"
sh -n "$root/stop.sh"

cp ../core/kindle-runtime.sh ../core/browser.awk "$root/"
sh -n "$root/kindle-runtime.sh"
cp ../core/kindle-exit.sh "$root/exit.sh"
sh -n "$root/exit.sh"
sh ../font-cache/build.sh "$root"

# Optionally copy pre-built .woff fonts from EXTRA_FONTS directory.
if [ -n "${EXTRA_FONTS:-}" ] && [ -d "$EXTRA_FONTS" ]; then
    for wf in "$EXTRA_FONTS"/*.woff; do
        if [ -f "$wf" ]; then
            cp "$wf" "$root/fonts/"
        fi
    done
fi

out="$DIST_DIR/WeRead-Beauty-WebKit-W13.zip"
export GOTOOLCHAIN=go1.22.12 GOARM=7,softfloat
[ "$(go env GOVERSION)" = go1.22.12 ] || {
    echo 'WebKit requires Go 1.22.12' >&2
    exit 1
}
python3 kpw1-overlay.py "$(go env GOROOT)" "$stage" webkit
set -- -tags=webkit -buildvcs=false "-overlay=$stage/overlay.json"
(
    cd "$WB_DIR"
    CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM="${GOARM:-7}" \
        go build "$@" -trimpath -ldflags="-s -w" -o "$root/weread-proxy" .
)

(cd "$stage" && COPYFILE_DISABLE=1 bsdtar --format zip -cf package.zip "$name")
unzip -tq "$stage/package.zip"
mv "$stage/package.zip" "$out"
ls -lh "$out"
