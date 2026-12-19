#!/bin/sh
# Exercise the real launcher until handoff. Substitute system files, LIPC
# and the ARM process only. Missing runtime dependencies must leave a live session alone.
set -eu
cd "$(dirname "$0")/.."
d="$(mktemp -d)"
export WB_EXT_DIR="$d/ext" WB_RUN_DIR="$d/run" WB_BIND_HOST=127.0.0.1 WB_QUIET=1
ext=$WB_EXT_DIR
trap 'sh "$ext/stop.sh" 2>/dev/null || :; rm -rf "$d"' EXIT
mkdir "$ext" "$d/bin"
export PATH="$d/bin:$PATH"
cp package/stop.sh package/webkit.lua package/loopback.sh "$ext/"
cp package/start.sh "$ext/"
sh ../tests/runtime-fixture.sh "$d" "$ext"
. ./tests/proc-fixture.sh
cp "$d/bin/luajit" "$d/bin/mesquite"
printf '%s\n' '#!/bin/sh' 'exit 1' >"$d/bin/lipc-wait-event"
printf '%s\n' '#!/bin/sh' 'echo 0' >"$d/bin/lipc-get-prop"
printf '%s\n' '#!/bin/sh' 'touch "$WB_EXT_DIR/stock"; exit 1' >"$d/bin/lipc-set-prop"
chmod +x "$d/bin/"*
cat >"$ext/weread-proxy" <<'SH'
#!/bin/sh
set -eu
test "$WB_PROXY_DISPLAY" = webkit
test "$WB_WEBKIT_MODEL" = "$WB_EXPECT"
cmp "$WB_EXT_DIR/webkit.lua" screen.lua
echo $$ >"$WB_KUAL_READY_FILE"
exec sleep 120
SH
check_start() {
    model=$1
    engine=$2
    WB_EXPECT="$model" sh "$ext/start.sh" webkit
    grep -q "model=$model browser=$engine" "$ext/last-run.log"
    grep -q 'WebKit window ready' "$ext/last-run.log"
    test ! -e "$ext/stock"
    pid=$(cat "$WB_RUN_DIR/proxy.pid")
    # No compatibility failure may stop a running reader or replace its files.
    mv "$d/bin/libwebkitgtk-1.0.so.0" "$d/hidden"
    if sh "$ext/start.sh" webkit; then exit 1; fi
    grep -q 'Missing firmware library libwebkitgtk' "$ext/last-run.log"
    mv "$d/hidden" "$d/bin/libwebkitgtk-1.0.so.0"
    test "$(cat "$WB_RUN_DIR/proxy.pid")" = "$pid"
    kill -0 "$pid"
    sh "$ext/stop.sh"
    test ! -d "$WB_RUN_DIR"
}

while read -r model build; do
    echo "System Software Version: $build" >"$d/version.txt"
    check_start "$model" Mesquite
done <<'BUILDS'
KPW1 035-juno_6011_celeste_yoshime3-268989
KPW2 038-juno_120202_pinot_wario-379151
KPW3 002-juno_16020101_muscat_wario-409747
KPW4 002-juno_16020101_moonshine_rex-409754
KPW4 023-juno_18010101_moonshine_rex-476968
KV 038-juno_1306_icewine_wario-373199
KO2 002-juno_16020101_cognac_zelda-409745
KO3 042-juno_1501_stinger_zelda-388929
KO3 015-juno_18020101_stinger_zelda-482111
BUILDS
# Changed build and version, coexistence of both engines, and no board hint.
echo 'System Software Version: 099-juno_9999_celeste_yoshime3-7654321' >"$d/version.txt"
check_start KPW1 Mesquite
cp "$d/bin/luajit" "$d/bin/kindle_browser"
echo 'exec chroot /chroot /usr/bin/chromium/bin/kindle_browser --content-shell-hide-toolbar' >"$d/browser"
echo 'System Software Version: 011-juno_1234_stinger_zelda-1234567' >"$d/version.txt"
check_start KO3 Chromium
echo 'System Software Version: 040-juno_1902_malbec_bellatrix-467076' >"$d/version.txt"
check_start KPW5 Chromium
echo 'unrecognized <board> $(exit 1)' >"$d/version.txt"
check_start Generic Chromium
rm "$d/version.txt" "$d/browser" "$d/bin/mesquite"
check_start Generic unknown
echo 'nobody:x:65534:65534::/:/bin/false' >"$d/passwd"
if sh "$ext/start.sh" webkit; then exit 1; fi
grep -q 'Unsupported WebKit account' "$ext/last-run.log"
rm "$d/bin/libwebkitgtk-1.0.so.0"
if sh "$ext/start.sh" webkit; then exit 1; fi
grep -q 'Missing firmware library libwebkitgtk' "$ext/last-run.log"
test ! -d "$WB_RUN_DIR"
echo 'PASS: WebKit launcher, board hints, new builds, missing version, dual runtime, wrong account and missing library'
