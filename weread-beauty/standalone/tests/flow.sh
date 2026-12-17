#!/bin/sh
# Only the temporary test build uses a desktop process and local file URLs.
set -eu
: "${CHROME:?Path to a desktop Chromium browser}"
: "${CACHE:?Directory with cJSON.c and cJSON.h}"
d=$(mktemp -d "$CACHE/flow.XXXXXXXX")
trap 'rm -rf "$d"' EXIT
mkdir "$d/reader"
cc -Wall -Wextra -Werror tests/session.c -o "$d/window"
"$d/window"
cp tests/page.html "$d/reader/chapter.html"
node bundle.js "$d/original.js"
sed -e "s|location.origin !== 'https://weread.qq.com'|location.protocol !== 'file:'|" \
    -e "s|location.pathname|location.pathname.replace('$d', '/wrwebsimplenjlogic')|g" \
    "$d/original.js" > "$d/page.js"
sed -e '/if (chroot(/,/session.so/d' \
    -e 's|argc < 2 .*return 2;|argc < 2) return 2;|' \
    -e "s|https://weread.qq.com/wrwebsimplenjlogic/|file://$d/|" \
    -e 's#SITE "shelf"#SITE "reader/chapter.html"#' \
    -e '/const char \*action = str(params/r tests/tap.c' src/reader.c > "$d/controller.c"
cc -std=gnu11 -Wall -Wextra -Werror -I"$CACHE" "$d/controller.c" "$CACHE/cJSON.c" -lm -o "$d/check"
cp package/weread-standalone/display.sh "$d/"
cd "$d"
export PATH="$d:$PATH"
cat >lipc-get-prop <<'SCRIPT'
#!/bin/sh
case "$2" in
    getActiveAppTitle) echo "${APP_TITLE:-L:A_N:application_PC:N_ID:com.lab126.browser_WT:true}" ;;
    liglPause) if [ -e paused ]; then echo 1; else echo 0; fi ;;
    *) exit 1 ;;
esac
SCRIPT
cat >lipc-set-prop <<'SCRIPT'
#!/bin/sh
if [ "$2" = createTrigger ] && [ -f reject ]; then
    unlink reject
    exit 1
fi
echo "$@" >> calls
case "$2:$3" in
    createTrigger:0:2:*) touch paused ;;
    clearTrigger:*)
        unlink paused
        if [ "$(grep -c clearTrigger calls)" = 3 ]; then touch reject; fi ;;
esac
SCRIPT
chmod +x lipc-*-prop
if APP_TITLE=Home sh display.sh begin; then exit 1; fi
if APP_TITLE=Home sh display.sh touch-next; then exit 1; fi
sh display.sh begin
if sh display.sh begin; then exit 1; fi
sh display.sh cancel
test ! -f paused
: > calls
export WB_MTK_STEPS=12
timeout 20 ./check "$CHROME" --remote-debugging-pipe --headless --no-first-run \
    --no-default-browser-check --user-data-dir="$d/profile" --window-size=618,824 about:blank
diff -u - calls <<'RESULT'
com.lab126.winmgr createTrigger 0:0:18:320:20:0:0:0:0:72
com.lab126.winmgr createTrigger 0:0:18:320:20:0:0:0:0:68
com.lab126.winmgr createTrigger 0:2:0:850:20:0:0:0:0:0
com.lab126.winmgr createTrigger 0:2:18:240:20:0:0:0:0:8
com.lab126.winmgr clearTrigger 1:0:0
com.lab126.winmgr createTrigger 0:2:0:850:20:0:0:0:0:0
com.lab126.winmgr createTrigger 0:2:18:240:20:0:0:0:0:4
com.lab126.winmgr clearTrigger 1:0:0
com.lab126.winmgr createTrigger 0:2:0:850:20:0:0:0:0:0
com.lab126.winmgr clearTrigger 1:0:0
com.lab126.winmgr createTrigger 0:0:18:320:20:0:0:0:0:72
com.lab126.winmgr liglFlash 0:0:1236:1648:7:0
RESULT
test ! -e paused
test ! -e reject
WB_MTK_STEPS=0 timeout 15 ./check "$CHROME" --remote-debugging-pipe --headless --no-first-run \
    --no-default-browser-check --user-data-dir="$d/other-profile" --window-size=618,824 about:blank
echo "PASS: touch default, live switching, reload, both directions, no change, busy, disabled/unavailable, full refresh and exit"
