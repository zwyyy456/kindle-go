#!/bin/sh
# Firmware 5.19.2 lab126_ligl.lua. Window ID 0 selects the focused client.
# Trigger 0 waits for the next draw. Fidelity 18 uses the native WIPE mode
# without the legacy swipemode override. 0x40 smooth + west/east.
set -eu
wm=com.lab126.winmgr
case "$(lipc-get-prop "$wm" getActiveAppTitle)" in
    L:A_N:application_PC:N_ID:com.lab126.browser_WT:true) ;;
    *) exit 1 ;;
esac
case "$1" in
    next) flags=72 ;;
    prev) flags=68 ;;
    full) exec lipc-set-prop "$wm" liglFlash "0:0:1236:1648:7:0" ;;
    *) exit 1 ;;
esac
exec lipc-set-prop "$wm" createTrigger "0:0:18:320:20:0:0:0:0:$flags"
