#!/bin/sh
# Only the temporary test build uses a desktop process and local file URLs.
set -eu
: "${CHROME:?Path to a desktop Chromium browser}"
: "${CACHE:?Directory with cJSON.c and cJSON.h}"
d=$(mktemp -d "$CACHE/flow.XXXXXXXX")
trap 'rm -rf "$d"' EXIT
mkdir "$d/reader"
# Check the controller protocol only. Actual WIPE and geometry require a Kindle.
cat > "$d/window.c" <<'C'
#include "display.h"
#include <stdio.h>
#include <unistd.h>
int main(void) {
    FILE *out = fopen("calls","w");
    if (!out) return 1;
    unsigned char op;
    while (read(3,&op,1) == 1) {
        fputc(op,out);
        fflush(out);
        unsigned char ok = 1;
        if (write(3,&ok,1) != 1) return 1;
    }
    return 0;
}
C
cc -Wall -Wextra -Werror -Isrc "$d/window.c" -o "$d/window"
cp tests/keys.html "$d/keys.html"
cp tests/close.js "$d/close.js"
cp tests/page.html "$d/reader/chapter.html"
cat > "$d/shelf.html" <<'HTML'
<!DOCTYPE html>
<meta charset="UTF-8">
<a href="reader/chapter.html">书架</a>
<script>
window.addEventListener('load', () => {
  if (document.querySelector('button, #wb-native-action, #wb-navigation')) return;
  if (!sessionStorage.getItem('resume')) return document.querySelector('a').click();
  wbDisplay('hold');
  setTimeout(() => {
    wbDisplay('release');
    const buttons = document.querySelectorAll('#wb-navigation button');
    if (buttons.length === 2 && buttons[1].textContent === '退出到 Kindle' &&
        document.querySelector('#wb-navigation').getBoundingClientRect().bottom === innerHeight) buttons[1].click();
  }, 1550);
});
</script>
HTML
node bundle.js "$d/original.js"
sed -e "s|location.assign('/wrwebsimplenjlogic/shelf')|location.assign('../shelf.html')|" \
    -e "s|location.origin !== 'https://weread.qq.com'|location.protocol !== 'file:'|" \
    -e "s|location.pathname|location.pathname.replace('$d', '/wrwebsimplenjlogic')|g" \
    "$d/original.js" > "$d/page.js"
cc -std=gnu11 -Wall -Wextra -Werror src/pipe.c tests/activation.c -o "$d/shell"
cc -std=gnu11 -Wall -Wextra -Werror tests/activation.c -o "$d/direct"
sed -e '/^static bool enter_framework(void) {/,/^}/c\
static bool enter_framework(void) { return true; }
' -e '/if (access(BRIDGE/d' -e '/if (chroot(/d' -e '/if (setenv("LD_PRELOAD"/d' \
    -e 's|argc < 2 .*return 2;|argc < 2) return 2;|' \
    -e "s|https://weread.qq.com/wrwebsimplenjlogic/|file://$d/|" \
    -e 's#SITE "shelf"#SITE "shelf.html"#' \
    -e '/const char \*action = str(params/r tests/tap.c' src/reader.c > "$d/controller.c"
cc -std=gnu11 -Wall -Wextra -Werror -Isrc -I"$CACHE" "$d/controller.c" "$CACHE/cJSON.c" -lm -o "$d/check"
cd "$d"
export PATH="$d:$PATH"
cat >lipc-set-prop <<'SCRIPT'
#!/bin/sh
[ "$1" = -s ] && [ "$2" = com.lab126.browser ] && [ "$3" = load ] || exit 127
case "$4" in weread-*:app://com.lab126.browser) ;; *) exit 127 ;; esac
if [ ! -f registered ]; then touch registered; exit 255; fi
test ! -e activated || exit 127
touch activated
SCRIPT
chmod +x lipc-set-prop
export WB_FONT_FAMILIES='Arial
A & B
Local "Quoted"
Bad";}body{color:red'
export WB_MTK_STEPS=12
# A real desktop browser cannot exercise the unsupported-command branches.
for close in page browser signal kill; do
    WB_CHROMIUM_MODE=framework WB_CHROMIUM_PIPE=bridge WB_NO_WINDOW=1 \
        timeout 8 ./check "$(command -v node)" close.js "$close" 2>close.log || { cat close.log; exit 1; }
    grep -q 'Requesting Target.closeTarget' close.log
    grep -q 'Session closed' close.log
    case "$close" in
        page) if grep -q 'Requesting Browser.close' close.log; then exit 1; fi ;;
        *) grep -q 'Requesting Browser.close' close.log ;;
    esac
    case "$close" in
        kill) grep -q 'Browser signal 9 at' close.log ;;
        signal) grep -q 'Browser signal 15 at' close.log ;;
        *) grep -q 'Browser exit 0 at' close.log ;;
    esac
    echo "PASS: $close shutdown"
done
# Exercise the same book under both activation protocols. The ARM test
# separately checks the real process identity and dynamic loading.
for WB_CHROMIUM_MODE in chroot framework; do
    for WB_CHROMIUM_PIPE in bridge native; do
        export WB_CHROMIUM_MODE WB_CHROMIUM_PIPE
        rm -f registered activated calls
        if [ "$WB_CHROMIUM_PIPE" = bridge ]; then app=./shell; else app=./direct; fi
        profile="$WB_CHROMIUM_MODE-$WB_CHROMIUM_PIPE"
        timeout 20 ./check "$app" "$CHROME" --remote-debugging-pipe --headless --no-first-run \
            --no-default-browser-check --user-data-dir="$d/$profile" --window-size=618,824 about:blank \
            2>flow.log || { cat flow.log; exit 1; }
        grep -q 'Browser load accepted' flow.log
        grep -q 'System browser pipe connected' flow.log
        if [ "$WB_CHROMIUM_PIPE" = bridge ]; then
            grep -q 'Browser UI loop ready' flow.log
        elif grep -q 'Browser companion loaded' flow.log; then exit 1; fi
        grep -q 'Page viewport ' flow.log
        test "$(grep -c 'Shelf or login ready' flow.log)" = 2
        test "$(grep -c 'Layout button mounted' flow.log)" = 2
        # Layout, direct & armed taps, chapter change, refresh and exit.
        test "$(cat calls)" = '?><bnbpbnbnc>fh'
        grep -q 'Requesting Target.closeTarget' flow.log
        grep -q 'Session closed' flow.log
        echo "PASS: $profile activation, display commands and exit"
    done
done
# These tests launch desktop Chrome directly, without the load barrier.
export WB_CHROMIUM_MODE=chroot WB_CHROMIUM_PIPE=bridge
WB_IMX=rex WB_MTK_STEPS=0 timeout 20 ./check "$CHROME" --remote-debugging-pipe --headless --no-first-run \
    --no-default-browser-check --user-data-dir="$d/rex" --window-size=536,724 about:blank 2>rex.log || { cat rex.log; exit 1; }
grep -q 'animation=rex' rex.log
test "$(cat calls)" = '?><bnbpbnbnc>fh'
mv reader/chapter.html original.html
cp keys.html reader/chapter.html
for driver in zelda off; do
    WB_KO3=1 WB_IMX="$driver" WB_MTK_STEPS=0 timeout 12 ./check "$CHROME" --remote-debugging-pipe --headless \
        --no-first-run --no-default-browser-check --user-data-dir="$d/keys-$driver" --window-size=632,840 \
        about:blank 2>keys.log || { cat keys.log; exit 1; }
    grep -q "wbOasisDisplay animation=$driver" keys.log
    echo "KO3 $driver requests: $(cat calls)"
    if [ "$driver" = zelda ]; then test "$(cat calls)" = '?bnbph'; else test "$(cat calls)" = '?h'; fi
done
mv original.html reader/chapter.html
WB_NO_WINDOW=1 WB_MTK_STEPS=0 timeout 15 ./check "$CHROME" --remote-debugging-pipe --headless --no-first-run \
    --no-default-browser-check --user-data-dir="$d/other-profile" --window-size=618,824 \
    --no-startup-window 2>startup.log || { cat startup.log; exit 1; }
cat startup.log
test "$(grep -c 'Initial blank page requested' startup.log)" = 1
grep -q 'Reader ready' startup.log
grep -q 'Layout button mounted' startup.log
echo "PASS: controller activation, turns, reload, refresh and exit"
