#!/bin/sh
# Static browser controller. Run from the standalone directory.
set -eu
app=$1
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

"$ZIG" cc -target arm-linux-musleabihf -mcpu="${2:?ARM CPU required}" -static -s -Os \
    -std=gnu11 -Wall -Wextra -Werror -DCJSON_NESTING_LIMIT=48 \
    -I"$CACHE" src/reader.c "$CACHE/cJSON.c" -lm -o "$app/reader"
