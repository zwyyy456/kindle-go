#!/bin/sh
set -eu
: "${CHROME:?Path to a desktop Chromium browser}"
cd "$(dirname "$0")"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cp ink-wipe.html "$d/"
node > "$d/bookmarks.js" <<'JS'
const fs = require('fs');
for (const name of ['full', 'wipe']) {
    const url = fs.readFileSync('../bookmarklet/bookmarklet-' + name + '.txt', 'utf8').trim();
    const code = decodeURIComponent(url.slice('javascript:'.length));
    console.log('function open' + name[0].toUpperCase() + name.slice(1) + '(){' + code + '}');
}
JS
for mode in legacy system mini; do
    "$CHROME" --headless --no-first-run --user-data-dir="$d/$mode" --window-size=600,800 \
        --virtual-time-budget=3000 --dump-dom "file://$d/ink-wipe.html#$mode" > "$d/result.html"
    printf '%s ' "$mode"
    grep -o '<title>[^<]*</title>' "$d/result.html"
    grep -q '<title>PASS</title>' "$d/result.html"
done
