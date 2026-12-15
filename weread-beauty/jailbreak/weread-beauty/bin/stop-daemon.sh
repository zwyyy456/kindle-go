#!/bin/sh
# Kindle WeRead Beauty - Stop Daemon & Restore Original State

PID_FILE="/tmp/weread-beauty.pid"

say_eink() {
    if [ -x /usr/sbin/eips ]; then
        /usr/sbin/eips 1 1 "$1" >/dev/null 2>&1
    fi
    echo "$1"
}

if [ -f "$PID_FILE" ]; then
    OLD_PID="$(cat "$PID_FILE" 2>/dev/null)"
    if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
        kill "$OLD_PID" 2>/dev/null
        sleep 1
        kill -9 "$OLD_PID" 2>/dev/null
    fi
    rm -f "$PID_FILE"
fi

# Fallback cleanup for any lingering server.py instance
if command -v pkill >/dev/null 2>&1; then
    pkill -f "weread-beauty/server.py" 2>/dev/null
fi

# Restore normal Kindle screensaver behavior
if command -v lipc-set-prop >/dev/null 2>&1; then
    lipc-set-prop com.lab126.powerd preventScreenSaver 0 >/dev/null 2>&1
    lipc-set-prop com.lab126.appmgrd start "app://com.lab126.booklet.home" >/dev/null 2>&1
fi

say_eink "WeRead Beauty: Stopped (Restored)"
exit 0
