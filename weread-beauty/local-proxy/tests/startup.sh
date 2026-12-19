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

for file in build.sh package/start.sh package/loopback.sh package/stop.sh; do
    sh -n "$file"
done

node <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const xml = fs.readFileSync('package/config.xml', 'utf8');
assert.match(xml, /<id>weread-kpw1-webkit<\/id>/);
const menu = JSON.parse(fs.readFileSync('package/menu.json', 'utf8'));
assert.equal(menu.items.length, 1);
assert.equal(menu.items[0].name, 'WeRead Beauty · WebKit');
assert.ok(xml.includes('<name>' + menu.items[0].name + '</name>'));
const sub = menu.items[0].items;
assert.equal(sub.length, 3);
assert.deepEqual(sub.map(i => i.name), ['启动全屏阅读', '转换本地字体', '退出 WeRead Beauty']);
assert.equal(sub[1].action, '/bin/sh /mnt/us/extensions/weread-kpw1-webkit/font-menu.sh all');
assert.equal(sub[1].exitmenu, true);
assert.equal(sub[2].exitmenu, true);
assert.ok(sub.every(i => !i.items));
assert.equal(sub[0].action, '/bin/sh /mnt/us/extensions/weread-kpw1-webkit/start.sh webkit');
assert.equal(sub[2].action, '/bin/sh /mnt/us/extensions/weread-kpw1-webkit/exit.sh webkit');
JS

ext="$d/ext"
run="$d/run"
bin="$d/bin"
mkdir -p "$ext/fonts" "$bin"
cp package/loopback.sh package/stop.sh "$ext/"
# Test the HTTP lifecycle on the host. The GTK handoff is covered by webkit.sh.
{
    echo 'command() { return 127; }'
    sed 's/export WB_PROXY_DISPLAY=webkit/export WB_PROXY_DISPLAY=/' package/start.sh
} >"$ext/start.sh"

. ./tests/proc-fixture.sh
chmod +x "$ext/start.sh" "$ext/stop.sh"

# The pinned toolchain can exercise the KPW1 HTTP overlay on the host. Its
# Linux/ARM poller still requires the device.
case "${1:-}" in
    kpw1)
        export GOTOOLCHAIN=go1.22.12
        python3 kpw1-overlay.py "$(go env GOROOT)" "$d"
        # New macOS loaders require LC_UUID, absent in Go 1.22's internal linker.
        ldflags=""
        if [ "$(go env GOOS)" = darwin ]; then ldflags=-linkmode=external; fi
        (cd "$WB_DIR" && go build -tags=kpw1 -buildvcs=false "-ldflags=$ldflags" "-overlay=$d/overlay.json" -o "$ext/weread-proxy" .) ;;
    "") (cd "$WB_DIR" && go build -o "$ext/weread-proxy" .) ;;
    *) exit 2 ;;
esac
if [ -f "$WB_DIR/fonts/ink/fzys-v1.table" ]; then
    cp "$WB_DIR/fonts/ink/fzys-v1.table" "$ext/fonts/"
fi

# Stub Kindle LIPC binaries.
cat >"$bin/ip" <<'SH'
#!/bin/sh
[ "$*" = "addr show dev lo" ] || exit 1
echo 'inet 127.0.0.1/32 scope host lo'
SH
cat >"$bin/lipc-set-prop" <<'SH'
#!/bin/sh
printf '%s\n' "$*" >>"$WB_TEST_CALLS"
exit "${WB_TEST_LIPC_EXIT:-0}"
SH
cat >"$bin/lipc-wait-event" <<'SH'
#!/bin/sh
[ "$2" = goingToScreenSaver,readyToSuspend,usbConfigured ] || exit 2
# Simulate one of the registered powerd events.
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

echo 'System Software Version: 035-juno_6011_celeste_yoshime3-268989' >"$d/version.txt"
cp package/webkit.lua "$ext/"
sh ../tests/runtime-fixture.sh "$d" "$ext"
printf '%s\n' '#!/bin/sh' 'echo 0' > "$bin/lipc-get-prop"
chmod +x "$bin/lipc-get-prop"
# 1. An unknown file prevents rmdir after cleanup. Preserve it across restarts.
mkdir -p "$run"
echo 999999 >"$run/ready"
echo "old failed probe" >"$run/failed"
echo keep >"$run/leftover"
WB_BIND_HOST="" WB_ALIAS_IP=127.0.0.1 sh "$ext/start.sh"
pid1="$(cat "$run/proxy.pid")"
kill -0 "$pid1"
test "$(cat "$run/ready")" = "$pid1"
test ! -e "$d/calls.external-probe"
start_url=http://127.0.0.1:18797/
test ! -s "$d/calls"
grep -q 'Local TCP accepted=1$' "$ext/last-run.log"
# A connection rejected by the HTTP parser still counts but has no route.
node -e '
    const socket = require("node:net").connect(18797, "127.0.0.1");
    socket.setTimeout(3000, () => process.exit(1));
    socket.on("connect", () => socket.write("BAD private-test-value\r\n\r\n"));
    socket.resume();
'
grep -q 'Local TCP accepted=2$' "$ext/last-run.log"
test "$(grep -c 'Request .*route=' "$ext/last-run.log")" = 1
"$host_curl" --noproxy '*' -sf --max-time 3 -D "$d/headers" "$start_url" >/dev/null
grep -qi '^HTTP/1.1 302' "$d/headers"
grep -qi '^Location: /wrwebsimplenjlogic/shelf' "$d/headers"
grep -q 'Request 2: route=home$' "$ext/last-run.log"
if [ "${1:-}" = kpw1 ]; then
    grep -q 'Kindle proxy TLS: DigiCert Global Root G2 loaded' "$ext/last-run.log"
    grep -q 'KPW1 HTTP: reason=malformed-HTTP-request data=true' "$ext/last-run.log"
    grep -q 'KPW1 URL: get=true target=root hosts=1 host_match=false' "$ext/last-run.log"
    test "$(grep -c 'KPW1 HTTP: parsed$' "$ext/last-run.log")" = 2
    node <<'JS'
const assert = require("node:assert/strict");
const net = require("node:net");
for (const header of ["Host: private-test-value", "X-Test: private-test-value\x00", "Expect: private-test-value"]) {
    const socket = net.connect(18797, "127.0.0.1");
    socket.setTimeout(3000, () => process.exit(1));
    let response = "";
    const path = header.startsWith("Host") ? "/?private-test-value" : "/";
    socket.on("connect", () => socket.write("GET " + path + " HTTP/1.1\r\nHost: 10.254.254.1:8797\r\n" + header + "\r\n\r\n"));
    socket.on("data", chunk => response += chunk);
    socket.on("end", () => assert.ok(response.startsWith(header.startsWith("Expect") ? "HTTP/1.1 417 " : "HTTP/1.1 400 ")));
}
JS
    grep -q 'KPW1 HTTP: reason=too-many-Host-headers ' "$ext/last-run.log"
    grep -q 'KPW1 URL: get=true target=other hosts=2 host_match=false' "$ext/last-run.log"
    grep -q 'KPW1 URL: get=true target=root hosts=1 host_match=true' "$ext/last-run.log"
    grep -q 'KPW1 HTTP: reason=header-value-nul ' "$ext/last-run.log"
    grep -q 'KPW1 HTTP: expectation-failed$' "$ext/last-run.log"
    test "$(grep -c 'Request .*route=' "$ext/last-run.log")" = 2
fi
"$host_curl" --noproxy '*' -sf --max-time 3 "http://127.0.0.1:18797/fonts?private-test-value" | grep -q "字体"
grep -q 'Local probe: status=200' "$ext/last-run.log"
grep -q 'route=fonts$' "$ext/last-run.log"
if grep -q 'private-test-value' "$ext/last-run.log"; then exit 1; fi

# 2. Restart cleanly and replace the old PID.
sh "$ext/start.sh" webkit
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
test ! -s "$d/calls"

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
test ! -s "$d/calls"
pid3="$(cat "$run/proxy.pid")"
kill -0 "$pid3"
sh "$ext/exit.sh" webkit
grep -Fxq 'WeRead Beauty stopped' "$ext/exit.log"
test ! -d "$run"
if kill -0 "$pid3" 2>/dev/null; then
    echo "proxy PID $pid3 still running after stop.sh" >&2
    exit 1
fi

sh "$ext/exit.sh" webkit
grep -Fxq 'WeRead Beauty is not running' "$ext/exit.log"
# Stale PID files may point to unrelated processes, even another /bin/sh.
mkdir "$run"
sleep 60 &
unrelated=$!
printf '%s\n' "$unrelated" >"$run/proxy.pid"
echo "$$" >"$run/watch.pid"
mkdir -p "$d/proc/$unrelated" "$d/proc/$$"
ln -sf /bin/sleep "$d/proc/$unrelated/exe"
ln -sf /bin/sh "$d/proc/$$/exe"
printf '/bin/sh\0other.sh\0' >"$d/proc/$$/cmdline"
sh "$ext/exit.sh" webkit
kill -0 "$unrelated"
kill "$unrelated"
wait "$unrelated" 2>/dev/null || :
test ! -d "$run"
test ! -s "$d/calls"

# The proxy's own Home cleanup must not kill itself or a newer session.
mkdir "$run"
echo $$ >"$run/proxy.pid"
touch "$run/ready"
if sh "$ext/stop.sh" home 1; then exit 1; fi
test -e "$run/ready"
sh "$ext/stop.sh" home "$$"
test ! -d "$run"

# 5. A failed self-check must surface its reason and never invoke the browser.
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

# The independent host requests a saved connection without switching the
# radio on. Reuse the failing HTTP probe so no real WebKit process runs.
cat >"$bin/lipc-get-prop" <<'SH'
#!/bin/sh
case "$*" in
    "-i com.lab126.cmd wirelessEnable") echo "$WB_TEST_RADIO" ;;
    "-s com.lab126.cmd activeInterface") echo "$WB_TEST_INTERFACE" ;;
    *) exit 1 ;;
esac
SH
chmod +x "$bin/luajit" "$bin/lipc-get-prop"
for state in 0:none 1:wifi 1:none; do
    : >"$d/calls"
    if WB_TEST_RADIO="${state%:*}" WB_TEST_INTERFACE="${state#*:}" sh "$ext/start.sh" webkit; then exit 1; fi
    grep -q 'Local TCP timeout on 8797' "$ext/last-run.log"
    if [ "$state" = 1:none ]; then
        test "$(cat "$d/calls")" = "-s com.lab126.cmd ensureConnection "
    else
        test ! -s "$d/calls"
    fi
done

# Never clean files through a symlink in the shared temporary directory.
mkdir "$d/other"
echo keep >"$d/other/ready"
ln -s "$d/other" "$run"
if sh "$ext/start.sh"; then exit 1; fi
test "$(cat "$d/other/ready")" = keep

echo "PASS: local-proxy directory reuse, symlink rejection, /fonts, HTTP failure without browser launch, restart, USB stop and cleanup"
