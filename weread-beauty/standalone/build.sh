#!/bin/sh
# Build on the host. New installations and upgrades use the same archive.
set -eu
cd "$(dirname "$0")"
export CACHE="${CACHE:-$PWD/../dist/pw-build}"
export ZIG="${ZIG:-zig}"
mkdir -p "$CACHE" ../dist
stage=$(mktemp -d "$PWD/../dist/.standalone.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
root="$stage/weread-standalone"
app="$root/fullscreen"
mkdir -p "$app"
cp package/extensions/weread-standalone/config.xml package/extensions/weread-standalone/menu.json "$root/"
cp package/weread-standalone/start.sh fullscreen/browser.awk fullscreen/window \
    fullscreen/screen.lua fullscreen/turn.lua fullscreen/README.md "$app/"
chmod +x "$app/start.sh" "$app/window"
sh -n "$app/start.sh"
sh -n "$app/window"
sh ./build-reader.sh "$app"
"$ZIG" cc -target arm-linux-musleabihf -mcpu=cortex_a7 -static -s -Os \
    -std=gnu11 -Wall -Wextra -Werror src/lifecycle.c -o "$app/lifecycle"
cp "$CACHE/LICENSE" "$app/cJSON.txt"
# Resolve imports in the stock browser. Linking the compiler runtime
# into a preloaded library would also export its libc and ARM helpers.
"$ZIG" cc -target arm-linux-gnueabihf.2.20 -mcpu=cortex_a7 -fPIC -Os \
    -std=gnu11 -Wall -Wextra -Werror -c src/pipe.c -o "$stage/pipe.o"
"$ZIG" ld.lld -shared -s "$stage/pipe.o" -o "$root/pipe.so"
node bundle.js "$app/page.js" --x11-paint
grep -q 'const checkPaintOnDevice = true;' "$app/page.js"
out="$PWD/../dist/WeRead-fullscreen-F5.7.zip"
(cd "$stage" && COPYFILE_DISABLE=1 bsdtar --format zip -cf package.zip weread-standalone)
unzip -tq "$stage/package.zip"
mv "$stage/package.zip" "$out"
ls -lh "$out"
