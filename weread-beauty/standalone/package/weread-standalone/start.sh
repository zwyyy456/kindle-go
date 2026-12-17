#!/bin/sh
set -eu
cd /mnt/us/weread-standalone
unset LD_PRELOAD LD_LIBRARY_PATH
export DISPLAY=:0
umask 077

fail() {
    echo "$1" >&2
    eips 1 1 "WeRead: $1" || :
    exit 1
}

IFS= read -r version < /etc/version.txt
[ "$version" = "System Software Version: 040-juno_1902_malbec_bellatrix-467076" ] || fail "Requires KPW5 5.19.2"
case "$(cut -c4-6 /proc/usid)" in
    1Q0|1PX|1VD|21A|2BJ|2DK|1LG|219|2BH) ;;
    *) fail "Requires Paperwhite 5" ;;
esac
[ "$(id -u)" = 0 ] || fail "Use a privileged scriptlet or KUAL"
[ -x ./reader ] && [ -r ./session.so ] && [ -s ./page.js ] && [ -s ./display.sh ] || fail "Incomplete install"
[ ! -e engine ] || fail "Remove old weread-standalone folder first"
bin=/usr/bin/chromium/bin/kindle_browser
[ -x "/chroot$bin" ] || fail "Eject USB and wait for the browser"
for exe in /proc/[0-9]*/exe; do
    [ ! "$exe" -ef "/chroot$bin" ] || fail "Close Web Browser first"
done

matches() {
    digest=$(sha256sum "$1" 2>/dev/null) && [ "${digest%% *}" = "$2" ]
}
check() {
    matches "$1" "$2" || fail "Unsupported browser build"
}
check /usr/bin/browser 9feb9fc9f8aa613b508ca621c3dffadfa62b04a8269266c7338eb9f7ed5abc02
check "/chroot$bin" 7de26c3ea9db02342b5df3d54430e1ee0a2d80b26466e212adfef7064ff9cb14
check /chroot/usr/bin/chromium/bin/libchromium.so 68dd627bec2f77e2cc4c7319fc14ac4600b8458254001ad698a09686ceaaab91

# The WIPE branch is hardware-backed only when swipeMode is available.
# Verify the code that supplies the MTK step count without changing global settings.
export WB_MTK_STEPS=0
if [ "$(devcap-get-feature -a swipeMode 2>/dev/null)" = 1 ] &&
    matches /usr/lib/liblab126IGL.so.1.0 f4f199a866a87954638c5dd5770bdfff97c01c5aa2e438df0490a734cb1a63d5 &&
    matches /etc/xdg/awesome/lab126_ligl.lua 82a353c97f44eefba8c003012d82bf3f3a7edb1266b8b11ac27502afb9e5db43 &&
    matches /etc/xdg/awesome/lab126_flash_triggers.lua ae7bf9b500c10b7fd31a8a9fbdced8745600b0aa2dc644c049294baf8db713fd; then
    WB_MTK_STEPS=12
fi

# Keep the verified firmware's exact argument quoting, library paths and UA.
# Omit the launcher's cache deletion and activity indicator.
run=/tmp/weread-standalone
mkdir "$run" 2>/dev/null || fail "Already running or restart needed"
child=
cleanup() {
    trap - EXIT HUP INT TERM
    if [ -n "$child" ]; then
        kill "$child" 2>/dev/null || :
        wait "$child" 2>/dev/null || :
    fi
    rmdir "$run"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
launch=$(
sed -n -e '/^export XDG_CONFIG_HOME=/p' -e '/^export LD_LIBRARY_PATH=/p' \
    -e '/^exec chroot \/chroot /,$ { s|^exec chroot /chroot |exec ./reader |; s/cord=0,215/cord=0,0/; p; }' \
    /usr/bin/browser
)
/bin/sh -c "$launch" </dev/null >/dev/null 2>last-run.log &
child=$!
result=0
wait "$child" || result=$?
child=
[ "$result" = 0 ] || fail "See weread-standalone/last-run.log"
