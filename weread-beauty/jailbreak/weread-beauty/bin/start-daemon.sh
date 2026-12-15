#!/bin/sh
# Kindle WeRead Beauty - Daemon & Browser Launcher (KPW1 / Kindle 7 / KPW2-5)
# POSIX sh only (BusyBox compatible)

BASE_DIR="/mnt/us/weread-beauty"
if [ ! -d "$BASE_DIR" ]; then
    SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
    BASE_DIR="$SCRIPT_DIR"
fi

PORT="${WB_PORT:-8795}"
PID_FILE="/tmp/weread-beauty.pid"
LOG_FILE="/tmp/weread-beauty.log"
TARGET_URL="http://127.0.0.1:${PORT}/"

say_eink() {
    if [ -x /usr/sbin/eips ]; then
        /usr/sbin/eips 1 1 "$1" >/dev/null 2>&1
    fi
    echo "$1"
}

find_python3() {
    for bin in \
        "$(command -v python3 2>/dev/null)" \
        "/usr/bin/python3" \
        "/mnt/us/python3/bin/python3" \
        "/mnt/us/extensions/python3/bin/python3" \
        "/mnt/us/linkss/bin/python3"
    do
        if [ -n "$bin" ] && [ -x "$bin" ]; then
            echo "$bin"
            return 0
        fi
    done
    return 1
}

PYTHON_BIN="$(find_python3)"
if [ -z "$PYTHON_BIN" ]; then
    say_eink "WeRead Beauty: python3 not found! Install MobileRead Python3."
    exit 1
fi

# Stop existing daemon cleanly before restarting (picks up newly added fonts)
if [ -f "$PID_FILE" ]; then
    OLD_PID="$(cat "$PID_FILE" 2>/dev/null)"
    if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
        kill "$OLD_PID" 2>/dev/null
        sleep 1
    fi
    rm -f "$PID_FILE"
fi

say_eink "WeRead Beauty: Starting local service..."

# Start local reverse proxy & font server
nohup "$PYTHON_BIN" "${BASE_DIR}/server.py" \
    --host 127.0.0.1 \
    --port "$PORT" \
    --base-dir "$BASE_DIR" \
    --no-verify-ssl \
    >"$LOG_FILE" 2>&1 &
NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"

# Wait up to 6 seconds for server readiness
READY=0
TRIES=0
while [ "$TRIES" -lt 12 ]; do
    if command -v wget >/dev/null 2>&1; then
        if wget -q -O /dev/null "http://127.0.0.1:${PORT}/__wb__/health" 2>/dev/null; then
            READY=1
            break
        fi
    elif command -v curl >/dev/null 2>&1; then
        if curl -sf "http://127.0.0.1:${PORT}/__wb__/health" >/dev/null 2>&1; then
            READY=1
            break
        fi
    else
        sleep 1
        if kill -0 "$NEW_PID" 2>/dev/null; then
            READY=1
            break
        fi
    fi
    TRIES=$((TRIES + 1))
    sleep 1
done

if [ "$READY" -ne 1 ]; then
    say_eink "WeRead Beauty: Server failed to start. Check /tmp/weread-beauty.log"
    exit 1
fi

# Launch native Kindle browser (works across KPW1 FW 5.4-5.6 through KPW5 FW 5.16+)
if command -v lipc-set-prop >/dev/null 2>&1; then
    # Optional: set WB_USE_MESQUITE=1 on legacy KPW1/Kindle 7 if you want Mesquite chromeless mode
    if [ "${WB_USE_MESQUITE:-0}" = "1" ] && [ -x /usr/bin/mesquite ]; then
        /usr/bin/mesquite -l com.lab126.booklet.web -url "$TARGET_URL" >/dev/null 2>&1 &
    else
        lipc-set-prop com.lab126.appmgrd start "app://com.lab126.browser?view=${TARGET_URL}" >/dev/null 2>&1
    fi
fi

exit 0
