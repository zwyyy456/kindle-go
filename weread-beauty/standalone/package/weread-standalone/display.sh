#!/bin/sh
# KPW5 5.19.2 lab126_ligl.lua. All parameters are constants. Window ID 0
# means the focused client, so never signal a different application.
set -eu
wm=com.lab126.winmgr
[ "$(lipc-get-prop "$wm" getActiveAppTitle)" = L:A_N:application_PC:N_ID:com.lab126.browser_WT:true ] || exit 1
case "$1" in
    full) exec lipc-set-prop "$wm" liglFlash "0:0:1236:1648:7:0" ;;
    touch-next|touch-prev)
        # 0.2.0: next draw, smooth (0x40) plus WEST or EAST.
        if [ "$1" = touch-next ]; then flags=72; else flags=68; fi
        exec lipc-set-prop "$wm" createTrigger "0:0:18:320:20:0:0:0:0:$flags" ;;
    begin)
        [ "$(lipc-get-prop "$wm" liglPause)" = 0 ] || exit 1
        # CLIENT_SIGNAL (2), no animation yet. The WM owns the 850 ms
        # watchdog and resumes even if the browser or controller exits.
        lipc-set-prop "$wm" createTrigger "0:2:0:850:20:0:0:0:0:0"
        [ "$(lipc-get-prop "$wm" liglPause)" = 1 ]
        exit ;;
    next) flags=8 ;; # WEST -> MTK_SWIPE_LEFT (2)
    prev) flags=4 ;; # EAST -> MTK_SWIPE_RIGHT (3)
    cancel) flags=0 ;;
    *) exit 1 ;;
esac
[ "$(lipc-get-prop "$wm" liglPause)" = 1 ] || exit 1
rc=0
if [ "$flags" != 0 ]; then
    # Replace the same client's signal trigger only after a confirmed draw.
    # WIPE (18) uses MTK ENABLE_SWIPE and 12 steps on the checked firmware.
    # Leave 0x2000 (legacy software wipe) and global wipeSections untouched.
    lipc-set-prop "$wm" createTrigger "0:2:18:240:20:0:0:0:0:$flags" || rc=1
fi
lipc-set-prop "$wm" clearTrigger "1:0:0"
exit "$rc"
