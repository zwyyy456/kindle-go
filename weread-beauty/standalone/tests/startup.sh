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
assert.equal(items[0].name, 'weread-web-optimize');
assert.equal(items[0].action, '/bin/sh /mnt/us/extensions/weread-standalone/fullscreen/start.sh');
assert.match(fs.readFileSync(ext + 'config.xml', 'utf8'), /<name>weread-web-optimize<\/name>/);
JS
cat >"$d/browser" <<'BROWSER'
export EXAMPLE=ignored
exec chroot /chroot /usr/bin/chromium/bin/kindle_browser --js-flags="--jitless" \
    --content-shell-hide-toolbar --content-shell-host-window-cord=0,215 \
    --content-shell-host-window-size=1236x1433 --user-agent="Example device (reader)" --enable-grayscale-mode
BROWSER
awk -v fullscreen=1 -f fullscreen/browser.awk "$d/browser" >"$d/args"
diff -u - "$d/args" <<'ARGS'
--js-flags=--jitless
--content-shell-hide-toolbar
--user-agent=Example device (reader)
--enable-grayscale-mode
ARGS
for arg in '--extra=$(id)' '--flag;exit' 'not-a-switch'; do
    sed "s/--enable-grayscale-mode/$arg/" "$d/browser" >"$d/bad"
    if awk -f fullscreen/browser.awk "$d/bad" > /dev/null; then exit 1; fi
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
cp fullscreen/browser.awk "$d/"
echo "1.2 0" >"$d/uptime"
sed -e "s@/proc/uptime@$d/uptime@" -e "s|^cd /mnt/us/extensions/weread-standalone/fullscreen|cd '$d'|" \
    -e "s|^run=/tmp/weread-fullscreen|run='$d/lock'|" \
    -e '/^\[ "$(id -u)"/,/^\[ -s \/chroot/d' \
    -e 's@./browser.awk /usr/bin/browser@./browser.awk ./browser@' \
    -e 's@/mnt/us/koreader/luajit ./screen.lua@./screen-test@' \
    -e 's@^    ./reader @    ./reader-test @' \
    package/weread-standalone/start.sh > "$d/start.sh"
sed -e "s|/tmp/weread-fullscreen.lock|$d/owner.lock|g" -e "s|/tmp/weread-fullscreen|$d/lock|g" \
    -e "s|/proc|$d/proc|g" -e "s|#define STOCK .*|#define STOCK \"$d/stock\"|" \
    -e "s|gone(p, 230)|gone(p, 2)|" src/lifecycle.c > "$d/lifecycle.c"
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
cd "$d"
export PATH="$d:$PATH"
mkdir proc
cat >reader-test <<'READER'
#!/bin/sh
printf '%s\n' "$@" >invocation
READER
printf '%s\n' '#!/bin/sh' 'exit 1' >lipc-wait-event
chmod +x reader-test lipc-wait-event
sh ./start.sh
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
if sh ./start.sh; then exit 1; fi
test ! -e calls
grep -q Protecting last-run.log
printf '%s\n' '#!/bin/sh' 'echo com.lab126.booklet.home' >lipc-get-prop
printf '%s\n' '#!/bin/sh' 'echo "$@" >>calls' 'if [ "$3" = stop ]; then mv proc/42 inactive; fi' >lipc-set-prop
printf '%s\n' '#!/bin/sh' 'exit 0' >reader-test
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
touch visible
sh ./start.sh
test ! -d lock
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
