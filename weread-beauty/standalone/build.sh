#!/bin/sh
# Run on the build host, never on Kindle.
set -eu
cd "$(dirname "$0")"
export CACHE="${CACHE:-$PWD/../dist/pw-build}"
export ZIG="${ZIG:-zig}"
mkdir -p "$CACHE" ../dist
CACHE=$(cd "$CACHE" && pwd)

fetch() {
    out="$CACHE/$1"
    if [ ! -f "$out" ]; then
        curl --proto '=https' --proto-redir '=https' --retry 2 -fsSL "$2" -o "$out.part"
        echo "$3  $out.part" | shasum -a 256 -c -
        mv "$out.part" "$out"
    fi
    echo "$3  $out" | shasum -a 256 -c -
}
json=https://raw.githubusercontent.com/DaveGamble/cJSON/v1.7.19
fetch cJSON.c "$json/cJSON.c" 298581a04a36c0165da4b0aade235c23088cb2faa58651d720ea2f3706ed0b0d
fetch cJSON.h "$json/cJSON.h" 25b0145150d500498e4d209cec69c18c42cf818bffcc54690be3b895a2a16dee
fetch LICENSE "$json/LICENSE" a36dda207c36db5818729c54e7ad4e8b0c6fba847491ba64f372c1a2037b6d5c

stage=$(mktemp -d "$PWD/../dist/.standalone.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
cp -R package/. "$stage/"
app=$stage/weread-standalone
"$ZIG" cc -target arm-linux-musleabihf -mcpu=cortex_a7 -static -s -Os \
    -std=gnu11 -Wall -Wextra -Werror -DCJSON_NESTING_LIMIT=48 \
    -I"$CACHE" src/reader.c "$CACHE/cJSON.c" -lm -o "$app/reader"
# The GLib, X11 and DevTools symbols resolve in the stock browser process.
"$ZIG" cc -target arm-linux-gnueabihf.2.20 -mcpu=cortex_a7 -fPIC -Os \
    -std=gnu11 -Wall -Wextra -Werror -c src/session.c -o "$stage/session.o"
"$ZIG" ld.lld -shared -s "$stage/session.o" -o "$app/session.so"
node bundle.js "$app/page.js"
cp "$CACHE/LICENSE" "$app/cJSON.txt"
cp README.md "$app/"
chmod 755 "$stage"/documents/*.sh "$app"/*.sh "$app/reader"
for script in "$stage"/documents/*.sh "$app"/*.sh; do sh -n "$script"; done
out="$PWD/../dist/WeRead-KPW5-5.19.2-0.4.0.zip"
# libarchive marks the Chinese scriptlet filename as UTF-8 in both headers.
(cd "$stage" && COPYFILE_DISABLE=1 bsdtar --format zip -cf package.zip documents extensions weread-standalone)
unzip -tq "$stage/package.zip"
mv "$stage/package.zip" "$out"
shasum -a 256 "$out"
