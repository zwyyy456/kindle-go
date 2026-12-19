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
cp package/weread-standalone/start.sh fullscreen/window \
    ../core/kindle-fonts.sh ../core/kindle-fonts.conf ../core/framebuffer.lua ../core/screen.lua ../core/turn.lua fullscreen/README.md "$app/"
chmod +x "$app/start.sh" "$app/window"
sh -n "$app/start.sh"
sh -n "$app/kindle-fonts.sh"
sh -n "$app/window"
# PW4 lacks ARM integer division. All three binaries must run on Cortex-A9.
cpu=cortex_a9
sh ./build-reader.sh "$app" "$cpu"
"$ZIG" cc -target arm-linux-musleabihf -mcpu="$cpu" -static -s -Os \
    -std=gnu11 -Wall -Wextra -Werror src/lifecycle.c -o "$app/lifecycle"
cp "$CACHE/LICENSE" "$app/cJSON.txt"
# Resolve imports in the stock browser. Linking the compiler runtime
# into a preloaded library would also export its libc and ARM helpers.
"$ZIG" cc -target arm-linux-gnueabihf.2.20 -mcpu="$cpu" -fPIC -Os \
    -std=gnu11 -Wall -Wextra -Werror -c src/pipe.c -o "$stage/pipe.o"
"$ZIG" ld.lld -shared -s "$stage/pipe.o" -o "$root/pipe.so"
cp ../core/kindle-runtime.sh ../core/browser.awk "$app/"
sh -n "$app/kindle-runtime.sh"
cp ../core/kindle-exit.sh "$root/exit.sh"
sh -n "$root/exit.sh"
sh ../font-cache/build.sh "$root"
node bundle.js "$app/page.js"
out="$PWD/../dist/WeRead-Beauty-Chromium-F5.18.zip"
(cd "$stage" && COPYFILE_DISABLE=1 bsdtar --format zip -cf package.zip weread-standalone)
unzip -tq "$stage/package.zip"
mv "$stage/package.zip" "$out"
ls -lh "$out"
