#!/bin/sh
# Verify parsing of the stock invocation and the redacted timing log.
set -eu
cd "$(dirname "$0")/.."
CACHE=${CACHE:-"$PWD/../dist/pw-build"}
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ext = 'package/extensions/weread-standalone/';
const {items} = JSON.parse(fs.readFileSync(ext + 'menu.json', 'utf8'));
assert.equal(items.length, 1);
assert.equal(items[0].name, 'WeRead Beauty · Chromium');
assert.deepEqual(items[0].items.map(i => i.name), ['启动全屏阅读', '转换本地字体', '退出 WeRead Beauty']);
assert.equal(items[0].items[1].action, '/bin/sh /mnt/us/extensions/weread-standalone/font-menu.sh all');
assert.equal(items[0].items[1].exitmenu, true);
assert.equal(items[0].items[2].action, '/bin/sh /mnt/us/extensions/weread-standalone/exit.sh chromium');
assert.equal(items[0].items[2].exitmenu, true);
assert.ok(items[0].items.every(i => !i.items));
assert.equal(items[0].items[0].action, '/bin/sh /mnt/us/extensions/weread-standalone/fullscreen/start.sh');
assert.match(fs.readFileSync(ext + 'config.xml', 'utf8'), /<name>WeRead Beauty · Chromium<\/name>/);
JS
cat >"$d/browser" <<'BROWSER'
export EXAMPLE=ignored
exec chroot /chroot /usr/bin/chromium/bin/kindle_browser --js-flags="--jitless" \
    --content-shell-hide-toolbar --content-shell-host-window-cord=0,215 \
    --content-shell-host-window-size=1236x1433 --user-agent="Example device (reader)" --enable-grayscale-mode
BROWSER
awk -v fullscreen=1 -f ../core/browser.awk "$d/browser" >"$d/args"
diff -u - "$d/args" <<'ARGS'
--js-flags=--jitless
--content-shell-hide-toolbar
--user-agent=Example device (reader)
--enable-grayscale-mode
ARGS
for arg in '--extra=$(id)' '--flag;exit' 'not-a-switch'; do
    sed "s/--enable-grayscale-mode/$arg/" "$d/browser" >"$d/bad"
    if awk -f ../core/browser.awk "$d/bad" > /dev/null; then exit 1; fi
done
cat >"$d/metrics.c" <<'C'
#define main reader_main
#include "reader.c"
#undef main
int main(void) {
    page_metric("responseStart:235");
    page_metric("responseStart:999");
    page_metric("requestStart:-1");
    page_metric("load:124\nprivate");
    page_metric("load:12x");
    page_metric("responseEnd:1000000");
    page_metric("other:33");
    page_metric("firstContentfulPaint:429");
    reported_metrics = 0;
    reading = true;
    page_metric("textVisible:713");
    return 0;
}
C
cc -Isrc -I"$CACHE" -Wall -Wextra -Werror "$d/metrics.c" "$CACHE/cJSON.c" -o "$d/check"
"$d/check" 2>"$d/result"
diff -u - "$d/result" <<'METRICS'
Web shelf/login responseStart +235ms
Web shelf/login firstContentfulPaint +429ms
Web reader textVisible +713ms
METRICS

# Replay both orders of the initial document event and navigation reply.
cat >"$d/navigation.c" <<'C'
#define main reader_main
#include "reader.c"
#undef main
#include <assert.h>
static bool event(const char *json) {
    cJSON *m = cJSON_Parse(json);
    assert(m);
    bool ok = handle(m);
    cJSON_Delete(m);
    return ok;
}
#define FRAME(url_, loader_) "{\"sessionId\":\"s\",\"method\":\"Page.frameNavigated\",\"params\":{\"frame\":{\"id\":\"main\",\"url\":\"" url_ "\",\"loaderId\":\"" loader_ "\"}}}"
#define CONTEXT "{\"sessionId\":\"s\",\"method\":\"Runtime.executionContextCreated\",\"params\":{\"context\":{\"id\":7,\"auxData\":{\"isDefault\":true,\"frameId\":\"main\"}}}}"
int main(void) {
    strcpy(session, "s");
    navigate = 1;
    waiting_navigation = true;
    assert(event(FRAME("about:blank","old")));
    assert(event(CONTEXT) && !context && !on_site);
    assert(event("{\"sessionId\":\"s\",\"id\":1,\"result\":{\"errorText\":\"net::ERR_ABORTED\"}}"));
    assert(retry_at && event(FRAME("chrome-error://chromewebdata/","old")));
    retry_at = 0;
    retried = true;
    waiting_navigation = true;
    navigate = 2;
    assert(event("{\"sessionId\":\"s\",\"id\":2,\"result\":{\"loaderId\":\"new\"}}"));
    assert(!waiting_navigation);
    assert(event(FRAME("https://example.org/private","old")));
    assert(!event(FRAME("https://example.org/private","new")));
    assert(event(CONTEXT) && !on_site && !context);
    assert(event(FRAME(SITE "shelf","new")) && on_site && !retry_at);
    assert(event(CONTEXT) && context == 7);
    assert(!event(FRAME("about:blank","old")));
    return 0;
}
C
cc -Isrc -I"$CACHE" -Wall -Wextra -Werror "$d/navigation.c" "$CACHE/cJSON.c" -o "$d/navigation"
"$d/navigation" 2>"$d/events" || { cat "$d/events"; exit 1; }
if grep -q 'example.org' "$d/events"; then exit 1; fi

node tests/bridge.js
cc -Isrc -I"$CACHE" -Wall -Wextra -Werror tests/parallel.c "$CACHE/cJSON.c" -o "$d/parallel"
echo "void 0" >"$d/page.js"
echo "void 0" >"$d/beauty.js"
(cd "$d" && ./parallel) 2>"$d/ordering" || { cat "$d/ordering"; exit 1; }
echo "PASS: parallel navigation, first viewport correction and deferred typesetting"

# Exercise launcher cleanup without a device. Replace only system paths,
# privilege and executable checks. Do not use host X11 or LIPC.
sh ../tests/runtime-fixture.sh "$d" "$d"
cp "$d/bin/luajit" "$d/bin/kindle_browser"
echo pipe >"$d/pipe.so"
cp "$d/bin/luajit" "$d/lipc-set-prop"
echo "1.2 0" >"$d/uptime"
sed -e "s@/proc/uptime@$d/uptime@" -e "s|^cd /mnt/us/extensions/weread-standalone/fullscreen|cd '$d'|" \
    -e "s|^run=/tmp/weread-fullscreen|run='$d/lock'|" \
    -e 's@/chroot/mnt/us/extensions/weread-standalone/pipe.so@./mounted-pipe.so@g' \
    -e 's/$(id -u)/0/' -e 's@-x ./reader @-x ./reader-test @' -e 's@-s ../pipe.so@-s ./pipe.so@' \
    -e 's@/mnt/us/koreader/luajit ./screen.lua@./screen-test@' \
    -e 's@/mnt/us/koreader/luajit@./screen-test@g' \
    -e 's@^    ./reader @    ./reader-test @' \
    package/weread-standalone/start.sh > "$d/start.sh"
sed -e "s|/tmp/weread-fullscreen.lock|$d/owner.lock|g" -e "s|/tmp/weread-fullscreen|$d/lock|g" \
    -e "s|/proc|$d/proc|g" -e "s|gone(p, 230)|gone(p, 2)|" src/lifecycle.c > "$d/lifecycle.c"
sed -e "s|#define STOCK .*|#define STOCK \"$d/stock\"|" \
    -e "s|#define BROWSER .*|#define BROWSER \"$d/direct/kindle_browser\"|" \
    -e "s|#define FLAT_BROWSER .*|#define FLAT_BROWSER \"$d/usr/bin/chromium/kindle_browser\"|" src/browser.h > "$d/browser.h"
cat >"$d/check-lifecycle.c" <<'C'
#include <assert.h>
#include <signal.h>
#include <stdio.h>
static int intercept(int pid, int sig) {
    assert(pid == 42 && sig == SIGTERM);
    return rename("proc/42", "retired");
}
#define kill intercept
#include "lifecycle.c"
C
cc -std=gnu11 -Wall -Wextra -Werror "$d/check-lifecycle.c" -o "$d/lifecycle"
cp ../core/kindle-exit.sh "$d/exit.sh"
cd "$d"
ln -s . fullscreen
export PATH="$d:$PATH"
mkdir proc
cat >reader-test <<'READER'
#!/bin/sh
printf '%s\n' "$@" >invocation
READER
printf '%s\n' '#!/bin/sh' 'exit 1' >lipc-wait-event
chmod +x reader-test lipc-wait-event
# Reject an unsupported launcher before taking the session lock, including
# when Chromium and Mesquite binaries coexist. Do not execute stock shell.
cp bin/luajit bin/mesquite
mv browser saved-browser
if sh ./start.sh; then exit 1; fi
grep -q 'Mesquite system browser' entry.log
echo 'touch should-not-run' >browser
if sh ./start.sh; then exit 1; fi
grep -q 'Incompatible browser launcher' entry.log
test ! -e should-not-run
echo 'exec /usr/bin/chromium/bin/kindle_browser --content-shell-hide-toolbar' >browser
if sh ./start.sh; then exit 1; fi
grep -q 'Incompatible browser launcher' entry.log
mkdir direct
cp bin/luajit direct/kindle_browser
cp bin/libchromium.so direct/
cat >browser <<'DIRECT'
if [[ "$(whoami)" = "root" ]]; then
    exec su - framework /usr/bin/browser
fi
exec /usr/bin/chromium/bin/kindle_browser --skia-resource-cache-limit-mb=64 \
    --js-flags="jitless" --content-shell-hide-toolbar --content-shell-host-window-cord=0,215 \
    --force-gpu-mem-available-mb=64 --user-agent="Example device (reader)" --enable-grayscale-mode
DIRECT
if sh ./start.sh; then exit 1; fi
grep -q 'Missing non-root framework' entry.log
echo 'framework:x:9000:150:Framework User:/tmp/framework:/bin/sh' >>passwd
echo invalid >direct/libchromium.so
if sh ./start.sh; then exit 1; fi
grep -q 'Missing Chromium pipe handler' entry.log
cp bin/libchromium.so direct/
cp bin/luajit usr/bin/chromium/kindle_browser
cp bin/libchromium.so usr/bin/chromium/
printf '\0_ZN7content17DevToolsAgentHost31StartRemoteDebuggingPipeHandlerEv\0' >>direct/kindle_browser
for bad in --no-sandbox --no-zygote --single-process --remote-debugging-port=1234 --type=renderer; do
    sed "s/--enable-grayscale-mode/$bad/" browser >bad-browser
    if awk -v probe=1 -f browser.awk bad-browser; then exit 1; fi
done
if awk -v expected='framework /usr/bin/chromium/kindle_browser' -f browser.awk browser >/dev/null; then exit 1; fi
mv browser direct-browser
mv saved-browser browser
mv bin/libchromium.so lib
if sh ./start.sh; then exit 1; fi
grep -q 'Browser library unavailable' entry.log
mv lib bin/libchromium.so
if sh ./start.sh; then exit 1; fi
grep -q 'Browser cannot see plugin' entry.log
cp pipe.so mounted-pipe.so
test ! -e owner.lock
test ! -e invocation
rm bin/libwebkitgtk-1.0.so.0
sh ./start.sh
grep -q 'model=Generic browser=Chromium' entry.log
grep -q 'Controller exit 0' last-run.log
grep -q 'X11 helper unavailable' last-run.log
grep -qx -e '--content-shell-host-window-cord=0,215' invocation
grep -qx -e '--content-shell-host-window-size=1236x1433' invocation
test ! -d lock
printf '%s\n' '#!/bin/sh' 'exit 7' >reader-test
if sh ./start.sh; then exit 1; fi
grep -q 'Controller exit 0' previous-run.log
grep -q 'Controller exit 7' last-run.log
test ! -d lock

# Probe only a synthetic proc directory. Verify identity and PID recycling
# before permitting any recovery action.
touch stock
mkdir -p proc/42
ln -s "$d/stock" proc/42/exe
printf '42 (kindle browser) S 1' >proc/42/stat
for n in 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21; do printf ' 0' >>proc/42/stat; done
printf ' 1234567 0\n' >>proc/42/stat
printf 'kindle_browser\0--content-shell-hide-toolbar\0--content-shell-host-window-cord=0,215\0' >proc/42/cmdline
touch proc/42/maps
test "$(./lifecycle probe)" = 'system 42 1234567'
./lifecycle native 42 1234567
if ./lifecycle recover 42 1234567; then exit 1; fi
if ./lifecycle native 42 1234568; then exit 1; fi
printf '/mnt/us/extensions/weread-standalone/pipe.so.old\n' >proc/42/maps
test "$(./lifecycle probe)" = 'system 42 1234567'
printf '0000 r-xp 00 1:1 55 /mnt/us/extensions/weread-standalone/pipe.so (deleted)\n' >proc/42/maps
test "$(./lifecycle probe)" = 'plugin 42 1234567'
if ./lifecycle native 42 1234567; then exit 1; fi
if ./lifecycle recover 42 1234568; then exit 1; fi
./lifecycle recover 42 1234567
test "$(./lifecycle probe)" = 'clear 0 0'
mv retired proc/42
: >proc/42/maps
printf '%s\n' '#!/bin/sh' 'echo com.lab126.browser' >lipc-get-prop
printf '%s\n' '#!/bin/sh' 'echo "$@" >>calls' 'exit 0' >lipc-set-prop
chmod +x lipc-get-prop lipc-set-prop
# Neither foreground nor background native browsers are shutdown targets.
sh ./exit.sh chromium
grep -Fxq 'WeRead Beauty is not running' exit.log
test ! -e calls
test -d proc/42
if sh ./start.sh; then exit 1; fi
test ! -e calls
grep -q Protecting last-run.log
printf '%s\n' '#!/bin/sh' 'echo com.lab126.booklet.home' >lipc-get-prop
printf '%s\n' '#!/bin/sh' 'echo "$@" >>calls' 'if [ "$3" = stop ]; then mv proc/42 inactive; fi' >lipc-set-prop
printf '%s\n' '#!/bin/sh' 'exit 0' >reader-test
sh ./exit.sh chromium
grep -Fxq 'WeRead Beauty is not running' exit.log
test ! -e calls
test -d proc/42
printf 'kindle_browser\0' >proc/42/cmdline
sh ./exit.sh chromium
grep -Fxq 'WeRead Beauty is not running' exit.log
test ! -e calls
test -d proc/42
printf 'kindle_browser\0--content-shell-hide-toolbar\0--content-shell-host-window-cord=0,215\0' >proc/42/cmdline
# Sandbox workers share the executable. A debugging switch in an unrelated
# browser is insufficient to establish ownership, even with the right PID.
ln -sf "$d/direct/kindle_browser" proc/42/exe
test "$(./lifecycle probe)" = 'system 42 1234567'
cp proc/42/cmdline native-cmd
printf 'kindle_browser\0--remote-debugging-pipe\0' >proc/42/cmdline
test "$(./lifecycle probe)" = 'unknown 42 1234567'
sh ./exit.sh chromium
test -d proc/42
test ! -e calls
mkdir proc/41
touch reader
ln -s "$d/reader" proc/41/exe
sed 's/S 1 /S 41 /' proc/42/stat >parent-stat
mv parent-stat proc/42/stat
test "$(./lifecycle probe)" = 'plugin 42 1234567'
for kind in zygote renderer utility gpu-process; do
    printf 'kindle_browser\0--remote-debugging-pipe\0--type=%s\0' "$kind" >proc/42/cmdline
    test "$(./lifecycle probe)" = 'clear 0 0'
done
ln -sf "$d/usr/bin/chromium/kindle_browser" proc/42/exe
cp native-cmd proc/42/cmdline
test "$(./lifecycle probe)" = 'system 42 1234567'
sh ./exit.sh chromium
test ! -e calls
printf '/mnt/us/extensions/weread-standalone/pipe.so\n' >proc/42/maps
test "$(./lifecycle probe)" = 'plugin 42 1234567'
printf 'kindle_browser\0--type=renderer\0' >proc/42/cmdline
test "$(./lifecycle probe)" = 'clear 0 0'
sh ./exit.sh chromium
test -d proc/42
: >proc/42/maps
rm proc/41/exe reader
rmdir proc/41
ln -sf "$d/stock" proc/42/exe
mv native-cmd proc/42/cmdline
# A separate plugin browser can be recovered even with the native one alive.
mv proc/42 proc/43
cp -R proc/43 proc/42
printf '/mnt/us/extensions/weread-standalone/pipe.so\n' >proc/42/maps
sh ./exit.sh chromium
grep -Fxq 'WeRead Beauty stopped' exit.log
test ! -e calls
test ! -e proc/42
test -d proc/43
mv proc/43 proc/42
mkdir lock
touch lock/pillow lock/no-display lock/ready
sh ./start.sh
grep -q 'Recovering previous session directory' last-run.log
grep -q 'Controller exit 0' last-run.log
test ! -d lock
diff -u - calls <<'CALLS'
-s com.lab126.appmgrd stop app://com.lab126.browser
com.lab126.pillow disableEnablePillow enable
CALLS
# A failed recovery must leave the bar record intact for the next launch.
mkdir lock
echo '42 title' >lock/bars
printf '%s\n' '#!/bin/sh' 'test "$1" = restore && test -f visible' >screen-test
chmod +x screen-test
if sh ./start.sh; then exit 1; fi
grep -q 'Previous display recovery failed' last-run.log
test "$(cat lock/bars)" = '42 title'
if sh ./exit.sh chromium; then exit 1; fi
grep -q 'Exit failed' exit.log
test "$(cat lock/bars)" = '42 title'
touch visible
sh ./exit.sh chromium
test ! -d lock
grep -qx 'WeRead Beauty stopped' exit.log
ln -s proc lock
if sh ./exit.sh chromium; then exit 1; fi
test -L lock
unlink lock
# Start another KUAL session while the first reader is still alive. The
# previous reader exits cooperatively before the second one can enter.
cat > reader-test <<'READER'
#!/bin/sh
if [ -f entered ]; then
    test -f finished || exit 1
    exit 0
fi
touch entered lock/ready
n=0
while [ ! -f lock/reopen ]; do
    n=$((n+1))
    [ "$n" -lt 80 ] || exit 2
    sleep 0.05
done
touch finished
READER
sh ./start.sh &
first=$!
for n in 1 2 3 4 5 6 7 8 9 10; do
    test -f lock/ready && break
    sleep 0.1
done
test -f lock/ready
sh ./start.sh
wait "$first"
test -f finished
test ! -d lock
grep -q 'Controller exit 0' last-run.log
grep -q 'Controller exit 0' previous-run.log
echo "PASS: startup, navigation, browser identity, restoration, live re-entry and cleanup"

# Explicit exit shares the orderly close request but never starts a replacement.
rm -f entered finished
sh ./start.sh &
first=$!
for n in 1 2 3 4 5 6 7 8 9 10; do
    test -e lock/ready && break
    sleep 0.1
done
test -e lock/ready
sh ./exit.sh chromium
wait "$first"
test -f finished
test ! -d lock
grep -qx 'WeRead Beauty stopped' exit.log
sh ./exit.sh chromium
grep -qx 'WeRead Beauty is not running' exit.log
# The same explicit command also cancels a session before page readiness.
sed 's/touch entered lock\/ready/touch entered/' reader-test >early
mv early reader-test
chmod +x reader-test
rm -f entered finished
sh ./start.sh &
first=$!
for n in 1 2 3 4 5 6 7 8 9 10; do
    test -f entered && break
    sleep 0.1
done
test -f entered
test ! -e lock/ready
sh ./exit.sh chromium
wait "$first"
test -f finished
test ! -d lock
echo 'PASS: KUAL explicit exit, shared cleanup, native browser protection and idle'
# A powerd USB notification must terminate the private reader before
# releasing the lock, even when no webpage exit message can arrive.
cat >lipc-wait-event <<'POWER'
#!/bin/sh
case "$2" in *usbConfigured*) ;; *) exit 1 ;; esac
for n in 1 2 3 4 5 6 7 8 9 10; do
    test -f lock/ready && exit 0
    sleep 0.1
done
exit 1
POWER
cat >reader-test <<'READER'
#!/bin/sh
trap 'touch stopped; exit 0' TERM
touch lock/ready
for n in 1 2 3 4 5 6 7 8 9 10; do sleep 0.1; done
exit 1
READER
sh ./start.sh || :
test -f stopped
test ! -d lock
grep -q 'USB or suspend requested' last-run.log
grep -q 'Launcher cleanup complete' last-run.log
echo "PASS: USB exit requests reader shutdown and waits for cleanup"

# Board matching is independent of the firmware build number and X11 support.
printf '%s\n' '#!/bin/sh' 'exit 1' >lipc-wait-event
printf '%s\n' '#!/bin/sh' 'echo 1' >devcap-get-feature
printf '%s\n' '#!/bin/sh' 'echo 1072x1448' 'if test -f fail-display; then touch lock/no-display; fi' >screen-test
chmod +x devcap-get-feature screen-test
cat >reader-test <<'READER'
#!/bin/sh
echo "${WB_MTK_STEPS:-0} ${WB_IMX:-off} ${WB_KO3:-0}" >capabilities
printf '%s\n' "$WB_CHROMIUM_MODE" "$@" >invocation
READER
touch window
chmod +x window
printf '%s\n' 'System Software Version: 023-juno_18010101_moonshine_rex-476968' >version.txt
sh ./start.sh
grep -qx '0 rex 0' capabilities
printf '%s\n' 'System Software Version: 015-juno_18020101_stinger_zelda-482111' >version.txt
sh ./start.sh
grep -qx '0 zelda 1' capabilities
touch fail-display
sh ./start.sh
grep -qx '0 off 1' capabilities
mv fail-display checked
echo 'other board' >version.txt
sh ./start.sh
grep -qx '12 off 0' capabilities
echo "PASS: Rex, Zelda, key-only fallback and swipeMode selection"

echo 'System Software Version: 040-juno_1902_malbec_bellatrix-467076' >version.txt
sh ./start.sh
grep -q 'model=KPW5 mode=chroot pipe=bridge' last-run.log
grep -qx '12 off 0' capabilities
grep -qx 'chroot' invocation
if grep -q -- '--remote-debugging' invocation; then exit 1; fi
rm mounted-pipe.so pipe.so
# The same chroot startup can use the native handler on 5.18.1.
cp direct/kindle_browser bin/kindle_browser
echo 'System Software Version: 025-juno_1801_malbec_bellatrix-441754' >version.txt
sh ./start.sh
grep -q 'model=KPW5 mode=chroot pipe=native' last-run.log
grep -qx -- '--remote-debugging-pipe' invocation
mv direct-browser browser
echo 'System Software Version: 025-juno_1801_sangria_bellatrix4-441755' >version.txt
sh ./start.sh
grep -q 'model=KPW6 mode=framework pipe=native' last-run.log
grep -qx '12 off 0' capabilities
diff -u - invocation <<'ARGS'
framework
/usr/bin/chromium/bin/kindle_browser
--skia-resource-cache-limit-mb=64
--js-flags=jitless
--content-shell-hide-toolbar
--force-gpu-mem-available-mb=64
--user-agent=Example device (reader)
--enable-grayscale-mode
--content-shell-host-window-cord=0,0
--content-shell-host-window-size=1072x1448
--remote-debugging-pipe
ARGS
# KPW6 5.19.2 moves the executable and needs the bridge under framework.
sed 's@chromium/bin/kindle_browser@chromium/kindle_browser@' browser >flat
mv flat browser
echo 'System Software Version: 040-juno_1902_sangria_bellatrix4-467074' >version.txt
if sh ./start.sh; then exit 1; fi
grep -q 'Missing browser bridge' entry.log
echo pipe >pipe.so
sh ./start.sh
grep -q 'model=KPW6 mode=framework pipe=bridge' last-run.log
grep -qx /usr/bin/chromium/kindle_browser invocation
grep -qx -- '--content-shell-host-window-size=1072x1448' invocation
grep -qx '12 off 0' capabilities
if grep -q -- '--remote-debugging' invocation; then exit 1; fi
echo 'unknown device' >version.txt
touch fail-display
sh ./start.sh
grep -q 'model=Generic mode=framework' last-run.log
grep -qx '0 off 0' capabilities
echo "PASS: chroot/framework × native/bridge, flat browser path and worker exclusion"
