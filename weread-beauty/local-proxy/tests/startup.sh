#!/bin/sh
# Offline verification for the on-device Go local-proxy KUAL package.
set -eu
cd "$(dirname "$0")/.."

WB_DIR="$(cd .. && pwd)"
d="$(mktemp -d)"
cleanup() {
    if [ -f "$d/run/proxy.pid" ]; then
        WB_BIND_HOST=127.0.0.1 WB_RUN_DIR="$d/run" sh "$d/ext/stop.sh"
    fi
    rm -rf "$d"
}
trap cleanup EXIT

for file in build.sh package/start.sh package/loopback.sh package/open-fonts.sh package/stop.sh; do
    sh -n "$file"
done

node <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const xml = fs.readFileSync('package/config.xml', 'utf8');
assert.match(xml, /<id>weread-local-proxy<\/id>/);
const menu = JSON.parse(fs.readFileSync('package/menu.json', 'utf8'));
assert.equal(menu.items.length, 1);
const sub = menu.items[0].items;
assert.equal(sub.length, 3);
assert.equal(sub[0].action, '/bin/sh /mnt/us/extensions/weread-local-proxy/start.sh');
assert.equal(sub[1].action, '/bin/sh /mnt/us/extensions/weread-local-proxy/open-fonts.sh');
assert.equal(sub[2].action, '/bin/sh /mnt/us/extensions/weread-local-proxy/stop.sh');
JS

ext="$d/ext"
run="$d/run"
bin="$d/bin"
mkdir -p "$ext/fonts" "$bin"
cp package/start.sh package/loopback.sh package/open-fonts.sh package/stop.sh "$ext/"
cp package/framebuffer.lua ../standalone/fullscreen/screen.lua ../standalone/fullscreen/turn.lua "$ext/"
chmod +x "$ext/start.sh" "$ext/open-fonts.sh" "$ext/stop.sh"

# Build host weread-proxy binary for real HTTP /fonts readiness verification.
(cd "$WB_DIR" && go build -o "$ext/weread-proxy" .)
if [ -f "$WB_DIR/fonts/ink/fzys-v1.table" ]; then
    cp "$WB_DIR/fonts/ink/fzys-v1.table" "$ext/fonts/"
fi

# Stub Kindle LIPC binaries.
cat >"$bin/lipc-set-prop" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >>"$WB_TEST_CALLS"
exit "${WB_TEST_LIPC_EXIT:-0}"
SH
cat >"$bin/lipc-wait-event" <<'SH'
#!/bin/sh
# Block until test writes $WB_TEST_USB_TRIGGER, then simulate usbConfigured.
while [ ! -f "$WB_TEST_USB_TRIGGER" ]; do
    sleep 0.1
done
exit 0
SH
host_curl="$(command -v curl)"
cat >"$bin/iptables" <<'SH'
#!/bin/sh
echo "$*" >>"$WB_TEST_CALLS.rules"
SH
for tool in curl wget; do
    cat >"$bin/$tool" <<'SH'
#!/bin/sh
touch "$WB_TEST_CALLS.external-probe"
exit 2
SH
done
chmod +x "$bin/"*

export PATH="$bin:$PATH"
export WB_EXT_DIR="$ext"
export WB_RUN_DIR="$run"
export WB_BIND_HOST="127.0.0.1"
export WB_PORT="18797"
export WB_TEST_CALLS="$d/calls"
export WB_TEST_USB_TRIGGER="$d/usb-trigger"

# 1. An unknown file prevents rmdir after cleanup. Preserve it across restarts.
mkdir -p "$run"
echo 999999 >"$run/ready"
echo "old failed probe" >"$run/failed"
echo keep >"$run/leftover"
sh "$ext/start.sh"
pid1="$(cat "$run/proxy.pid")"
kill -0 "$pid1"
test "$(cat "$run/ready")" = "$pid1"
test ! -e "$d/calls.external-probe"
grep -Fqx -- "-s com.lab126.appmgrd start app://com.lab126.browser#going?url=http://127.0.0.1:18797/" "$d/calls"
"$host_curl" --noproxy '*' -sf --max-time 3 "http://127.0.0.1:18797/fonts?private-test-value" | grep -q "字体"
grep -q 'Local probe: status=200' "$ext/last-run.log"
grep -q 'route=fonts$' "$ext/last-run.log"
if grep -q 'private-test-value' "$ext/last-run.log"; then exit 1; fi

# 2. open-fonts.sh restarts cleanly (replaces old PID) and opens /fonts.
sh "$ext/open-fonts.sh"
pid2="$(cat "$run/proxy.pid")"
test "$pid1" != "$pid2"
if kill -0 "$pid1" 2>/dev/null; then
    echo "old proxy PID $pid1 still running" >&2
    exit 1
fi
kill -0 "$pid2"
test "$(cat "$run/leftover")" = keep
test "$(cat "$run/ready")" = "$pid2"
rm "$run/leftover"
grep -Fqx -- "-s com.lab126.appmgrd start app://com.lab126.browser#going?url=http://127.0.0.1:18797/fonts" "$d/calls"

# 3. USB cleanup must also remove a rule left by a terminated process.
test ! -f "$d/calls.rules"
echo 10.254.254.1 >"$run/loopback.rule"
echo 10.254.254.1 >"$run/loopback.rule.output-reply"
touch "$WB_TEST_USB_TRIGGER"
tries=0
while [ "$tries" -lt 30 ] && [ -d "$run" ]; do
    tries=$((tries + 1))
    sleep 0.1
done
test ! -d "$run"
grep -Fxq -- "-D INPUT -i lo -s 10.254.254.1/32 -d 10.254.254.1/32 -p tcp --dport 8797 -j ACCEPT" "$d/calls.rules"
grep -Fxq -- "-D OUTPUT -o lo -s 10.254.254.1/32 -d 10.254.254.1/32 -p tcp --sport 8797 --tcp-flags ACK ACK -j ACCEPT" "$d/calls.rules"
if kill -0 "$pid2" 2>/dev/null; then
    echo "proxy PID $pid2 did not stop on USB event" >&2
    exit 1
fi

# 4. Restart and verify explicit stop.sh cleanup.
rm -f "$WB_TEST_USB_TRIGGER"
sh "$ext/start.sh"
pid3="$(cat "$run/proxy.pid")"
kill -0 "$pid3"
sh "$ext/stop.sh"
test ! -d "$run"
if kill -0 "$pid3" 2>/dev/null; then
    echo "proxy PID $pid3 still running after stop.sh" >&2
    exit 1
fi

# 5. LIPC failure must be visible and leave no orphaned listener.
if WB_TEST_LIPC_EXIT=7 sh "$ext/start.sh"; then exit 1; fi
grep -q 'Browser launch failed (exit=7)' "$ext/last-run.log"
test ! -d "$run"

# 6. A failed self-check must surface its reason and never invoke the browser.
: >"$d/calls"
cat >"$ext/weread-proxy" <<'SH'
#!/bin/sh
echo "Local TCP timeout on 8797" >"$WB_RUN_DIR/failed"
exit 1
SH
if sh "$ext/start.sh"; then exit 1; fi
grep -Fxq "ERROR: Local TCP timeout on 8797" "$ext/last-run.log"
test ! -s "$d/calls"
test ! -d "$run"

# Never clean files through a symlink in the shared temporary directory.
mkdir "$d/other"
echo keep >"$d/other/ready"
ln -s "$d/other" "$run"
if sh "$ext/start.sh"; then exit 1; fi
test "$(cat "$d/other/ready")" = keep

echo "PASS: local-proxy directory reuse, symlink rejection, /fonts, HTTP failure without browser launch, restart, USB stop and cleanup"
