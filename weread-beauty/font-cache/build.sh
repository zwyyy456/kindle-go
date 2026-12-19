#!/bin/sh
# Called by both packages after their menus have been installed.
set -eu
root=${1:?extension root}
cd "$(dirname "$0")"
stage=$(mktemp -d "$root/.tool-XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
(
export GOTOOLCHAIN=go1.22.12
[ "$(go env GOVERSION)" = go1.22.12 ] || exit 1
python3 ../local-proxy/kpw1-overlay.py "$(go env GOROOT)" "$stage" webkit
CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=7,softfloat go build -overlay="$stage/overlay.json" -buildvcs=false \
    -trimpath -ldflags="-s -w" -o "$root/font-cache" .
)
sh -n start.sh
cp start.sh "$root/font-menu.sh"
cp README.md "$root/font-manager.md"
mkdir -p "$root/fonts" "$root/wenkai" "$root/font-index"
cp ../fonts/ink/fzys-v1.table "$root/fonts/"
cache=${WENKAI_CACHE:-${CACHE:-$PWD/../dist}/wenkai-1.530}
mkdir -p "$cache"
fetch() {
    if [ ! -f "$cache/$1" ]; then
        curl -fLsS --retry 2 "$2" -o "$stage/$1"
        echo "$3  $stage/$1" | shasum -a 256 -c -
        cp "$stage/$1" "$cache/$1"
    fi
    echo "$3  $cache/$1" | shasum -a 256 -c -
}
fetch WenKai.ttf https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Regular.ttf 2d73eea94ad808999d90c0000c239a84a33b09d4bc6ab6c5b8bbf1eda8a7fc8b
fetch WenKai-OFL.txt https://raw.githubusercontent.com/lxgw/LxgwWenKai/v1.530/OFL.txt 1a25e35da1031c6c3436fde545bb9cb5aca954e9873afe510c834b8b79bd21a0
# Use the same remapper as the device. The two private indexes describe this
# exact TTF at different absolute extension paths. Never index a user directory.
reader=$(basename "$root")
case "$reader" in
    weread-kpw1-webkit) index=22f65f0f496e1a906e72e63be5c3f169 ;;
    weread-standalone) index=767056202de29d7c44d189f763bcd656 ;;
    *) echo "Unknown reader directory" >&2; exit 1 ;;
esac
face="$root/wenkai/WBInk6bf8affca56ecbceef208bab.ttf"
go run . -table "$root/fonts/fzys-v1.table" "$cache/WenKai.ttf" "$face"
echo "74acc1f3c80caf1f1c020fdda7d8d6a1fb62fd2a052234ee81fced8eb92fa00c  $face" | shasum -a 256 -c -
cp "index/$index-le32d8.cache-3" "$root/font-index/"
cp "$cache/WenKai-OFL.txt" "$root/"
if [ -d "$root/fullscreen" ]; then app="$root/fullscreen"; else app="$root"; fi
sed "s|@READER@|$reader|g" ../core/kindle-fonts.conf >"$app/kindle-fonts.conf"
# Without source fonts there is no reason to scan old, unreferenced conversions.
sed '/weread-beauty-cache-v2/d' "$app/kindle-fonts.conf" >"$app/kindle-builtin.conf"
