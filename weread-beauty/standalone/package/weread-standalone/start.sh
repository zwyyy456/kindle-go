#!/bin/sh
# Launch only the stock browser. Optional display features are probed below.
set -eu
umask 077
cd /mnt/us/extensions/weread-standalone/fullscreen
unset WB_FONT_FAMILIES WB_FONT_CONFIG FONTCONFIG_FILE LD_PRELOAD LD_LIBRARY_PATH WB_MTK_STEPS WB_NO_WINDOW WB_IMX WB_KO3
export DISPLAY=:0
stamp() {
    read -r uptime idle </proc/uptime
    echo "Time $uptime $1" >&2
}
run=/tmp/weread-fullscreen
screen() {
    LD_LIBRARY_PATH=/mnt/us/koreader/libs /mnt/us/koreader/luajit ./screen.lua "$1"
}
restore_ui() {
    ok=yes
    if lipc-set-prop com.lab126.pillow disableEnablePillow enable; then
        echo 'Pillow enabled' >&2
        rm -f "$run/pillow"
    else
        echo 'Pillow enable failed' >&2
        ok=no
    fi
    if [ -s "$run/bars" ]; then
        screen restore && [ "$ok" = yes ] && rm -f "$run/bars" || ok=no
    fi
    [ "$ok" = yes ]
}
clear_session() {
    rm -f "$run/no-display" "$run/args" "$run/ready" "$run/reopen"
}
restore_pending() {
    if [ -f "$run/pillow" ] || [ -f "$run/bars" ]; then
        restore_ui || return 1
    fi
    clear_session
}
# lifecycle holds the session lock and has closed only verified plugin processes.
if [ "${2:-}" = restore ]; then
    restore_pending && rmdir "$run" || exit 1
    exit 0
fi
# Validate the installation before asking an existing session to exit.
# The recovery-only path above must still work if browser files are missing.
fail() {
    echo "$1" >&2
    eips 1 1 "${2:-Chromium - check $logfile}" >/dev/null 2>&1 || :
    exit 1
}
logfile=entry.log
if [ "${1:-}" != locked ]; then
    echo 'F5.18 KUAL entry' >entry.log
    exec 2>>entry.log
    [ "$(id -u)" = 0 ] || fail 'Use privileged KUAL'
    [ -x ./reader ] && [ -x ./lifecycle ] && [ -s page.js ] && [ -s beauty.js ] || fail 'Incomplete install'
    [ -s ./kindle-runtime.sh ] && [ -s ./browser.awk ] || fail 'Missing browser probe'
    . ./kindle-runtime.sh
    wb_probe_runtime .
    if [ -n "$WB_CHROMIUM_ISSUE" ]; then
        if [ -z "$WB_WEBKIT_ISSUE" ]; then
            fail "$WB_CHROMIUM_ISSUE" 'Chromium unavailable - try WebKit'
        fi
        fail "$WB_CHROMIUM_ISSUE"
    fi
    if [ "$WB_CHROMIUM_PIPE" = bridge ]; then
        [ -s ../pipe.so ] || fail 'Missing browser bridge'
        if [ "$WB_CHROMIUM_MODE" = chroot ]; then
            [ -s /chroot/mnt/us/extensions/weread-standalone/pipe.so ] || fail 'Browser cannot see plugin pipe.so'
        fi
    fi
    export WB_CHROMIUM_MODE WB_CHROMIUM_PATH WB_CHROMIUM_PIPE
    type lipc-set-prop >/dev/null 2>&1 || fail 'Missing browser activation service'
    exec ./lifecycle
fi
if [ -f last-run.log ]; then mv -f last-run.log previous-run.log; fi
logfile=last-run.log
exec 2>last-run.log
echo 'WeRead Beauty · Chromium F5.18' >&2
stamp 'KUAL entry'
. ./kindle-runtime.sh
wb_detect_model
echo "Chromium model=$WB_MODEL mode=$WB_CHROMIUM_MODE pipe=$WB_CHROMIUM_PIPE browser=$WB_CHROMIUM_PATH" >&2
background() {
    title=$(lipc-get-prop com.lab126.winmgr getActiveAppTitle 2>/dev/null) || title=
    app=$(lipc-get-prop com.lab126.appmgrd activeApp 2>/dev/null) || app=
    case "$title $app" in *com.lab126.browser*) return 1 ;; esac
    case "$title $app" in *"_N:application"*|*com.lab126.*) return 0 ;; esac
    return 1
}
# Do not open two profiles or send a generic close to the foreground app.
prepare_browser() {
    count=0
    while [ "$count" -lt 4 ]; do
        state=$(./lifecycle probe) || fail 'Cannot inspect browser'
        set -- $state
        echo "Browser check $state" >&2
        case "$1" in
            clear) return ;;
            plugin|controller)
                ./lifecycle recover "$2" "$3" || fail 'Previous reader still closing' ;;
            system)
                if background && ./lifecycle native "$2" "$3"; then
                    stamp 'Requesting background browser unload via appmgrd'
                    lipc-set-prop -s com.lab126.appmgrd stop app://com.lab126.browser ||
                        echo 'Background browser unload unavailable' >&2
                else
                    echo 'Protecting foreground or unconfirmed browser' >&2
                fi
                ./lifecycle wait "$2" "$3" || fail 'Exit Web Browser with X, then reopen WeRead' ;;
            unknown)
                echo 'Waiting for unrecognized browser without signaling it' >&2
                ./lifecycle wait "$2" "$3" || fail 'Exit Web Browser with X, then reopen WeRead' ;;
            *) fail 'Browser check failed' ;;
        esac
        count=$((count+1))
    done
    fail 'Browser changed during recovery'
}

prepare_browser
if ! mkdir "$run" 2>/dev/null; then
    [ -d "$run" ] && [ ! -L "$run" ] || fail 'Invalid session directory'
    stamp 'Recovering previous session directory'
    restore_pending || fail 'Previous display recovery failed'
fi
child=
watch=
timer=
restore=
cleanup() {
    trap - EXIT
    trap '' INT TERM HUP
    set +e
    for task in "$timer" "$watch"; do
        if [ -n "$task" ]; then
            kill "$task" 2>/dev/null
            wait "$task" 2>/dev/null
        fi
    done
    if [ -n "$child" ]; then
        kill -TERM "$child" 2>/dev/null
        wait "$child"
        echo "Controller exit $?" >&2
    fi
    if [ -n "$restore" ] && { [ -f "$run/pillow" ] || [ -f "$run/bars" ]; }; then
        restore_ui || echo 'Display recovery pending' >&2
        if [ -z "$child" ]; then
            lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home || echo 'Home request failed' >&2
        fi
    fi
    clear_session
    rmdir "$run" || echo 'Kept session journal for next launch' >&2
    stamp 'Launcher cleanup complete'
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
# Match the board, not a firmware revision. Keys remain usable without X11.
case "$WB_MODEL" in
    KO3) export WB_KO3=1 WB_IMX=zelda ;;
    KPW4) export WB_IMX=rex ;;
    *) if [ "$(devcap-get-feature -a swipeMode 2>/dev/null)" = 1 ]; then
           export WB_MTK_STEPS=12
       fi ;;
esac
size=
if [ -x ./window ] && [ -x /mnt/us/koreader/luajit ]; then
    size=$(screen before) || size=
fi
fullscreen=0
case "$size" in
    ''|*[!0-9x]*)
        export WB_NO_WINDOW=1
        unset WB_MTK_STEPS WB_IMX
        echo 'X11 helper unavailable, using stock browser layout' >&2 ;;
    *)
        fullscreen=1
        if [ -f "$run/no-display" ]; then unset WB_MTK_STEPS WB_IMX; fi ;;
esac
wb_browser_args . "$fullscreen" >"$run/args" || fail 'Incompatible browser launcher'
set -- "$WB_CHROMIUM_PATH"
while IFS= read -r arg; do set -- "$@" "$arg"; done <"$run/args"
if [ "$fullscreen" = 1 ]; then
    set -- "$@" --content-shell-host-window-cord=0,0 "--content-shell-host-window-size=$size"
fi
if [ "$WB_CHROMIUM_PIPE" = native ]; then
    set -- "$@" --remote-debugging-pipe
fi
browser_root=
if [ "$WB_CHROMIUM_MODE" = chroot ]; then browser_root=/chroot; fi
if [ -r ./kindle-fonts.sh ] && [ -d "$browser_root/mnt/us/extensions/weread-standalone/wenkai" ] &&
    [ -r "$browser_root/etc/fonts/fonts.conf" ]; then
    . ./kindle-fonts.sh
    wb_prepare_fonts "$PWD" "$PWD/.."
fi
stamp 'Browser capabilities checked'
# Do not inherit the session lock in the browser or the long-lived watchers.
owner=$$
(
    trap - EXIT
    lipc-wait-event com.lab126.powerd goingToScreenSaver,readyToSuspend,usbConfigured >/dev/null &
    listener=$!
    trap 'kill "$listener" 2>/dev/null || :; exit 0' TERM HUP INT
    if wait "$listener"; then
        stamp 'USB or suspend requested'
        kill -TERM "$owner" 2>/dev/null || :
    else
        echo 'Power listener unavailable' >&2
    fi
) 9>&- &
watch=$!
if [ -z "${WB_NO_WINDOW:-}" ]; then
    restore=yes
    : >"$run/pillow"
    lipc-set-prop com.lab126.pillow disableEnablePillow disable && echo 'Pillow disabled' >&2 || echo 'Pillow unavailable' >&2
fi
stamp 'Launching browser'
XDG_CONFIG_HOME=/mnt/us/system/browser/ \
LD_LIBRARY_PATH=/usr/bin/chromium/lib:/usr/bin/chromium/usr/lib:/usr/lib/ \
    ./reader "$@" 9>&- </dev/null >/dev/null &
child=$!
(
    trap - EXIT INT HUP TERM
    sleep 60 &
    countdown=$!
    trap 'kill "$countdown" 2>/dev/null || :; exit 0' TERM HUP INT
    wait "$countdown" || exit 0
    if [ "/proc/$child/exe" -ef ./reader ] && [ ! -f "$run/ready" ]; then
        echo 'Startup timed out, closing controller' >&2
        kill -TERM "$child" 2>/dev/null || :
    fi
) 9>&- &
timer=$!
result=0
wait "$child" || result=$?
child=
echo "Controller exit $result" >&2
exit "$result"
