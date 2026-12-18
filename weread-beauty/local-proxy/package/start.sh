#!/bin/sh
# Run the on-device Go proxy from /tmp and keep the launch log with the extension.
# Uses a private /32 alias on lo (10.254.254.1) instead of 127.0.0.1 because Kindle's
# stock browser blocks 127.0.0.1/localhost with "Invalid Protocol".
set -eu
umask 077

EXT_DIR="${WB_EXT_DIR:-/mnt/us/extensions/weread-local-proxy}"
RUN_DIR="${WB_RUN_DIR:-/tmp/weread-local-proxy}"
ALIAS_IP="${WB_ALIAS_IP:-10.254.254.1}"
PORT="${WB_PORT:-8797}"
TARGET_PATH="${1:-/}"

say_eink() {
    if [ -x /usr/sbin/eips ]; then
        /usr/sbin/eips 1 1 "$1" >/dev/null 2>&1 || :
    fi
}

fail() {
    echo "ERROR: $1" >&2
    say_eink "WeRead Proxy: $1"
    exit 1
}

setup_bind_host() {
    if [ -n "${WB_BIND_HOST:-}" ]; then
        echo "$WB_BIND_HOST"
        return 0
    fi
    # Never bind the proxy to wlan0. Only remove an alias this session owns.
    if command -v ip >/dev/null 2>&1; then
        if ip addr show dev lo | grep -Fq "inet ${ALIAS_IP}/32 "; then
            echo "$ALIAS_IP"
            return 0
        fi
        if ip addr add "${ALIAS_IP}/32" dev lo; then
            echo ip >"$RUN_DIR/alias" || return 1
            echo "$ALIAS_IP"
            return 0
        fi
    fi
    if command -v ifconfig >/dev/null 2>&1 && ! ifconfig lo:wb >/dev/null 2>&1; then
        if ifconfig lo:wb "$ALIAS_IP" netmask 255.255.255.255 up; then
            echo ifconfig >"$RUN_DIR/alias" || return 1
            echo "$ALIAS_IP"
            return 0
        fi
    fi
    return 1
}

[ -d "$EXT_DIR" ] || fail "Missing $EXT_DIR"

if [ -f "$EXT_DIR/last-run.log" ]; then
    mv -f "$EXT_DIR/last-run.log" "$EXT_DIR/previous-run.log" 2>/dev/null || :
fi
: >"$EXT_DIR/last-run.log"
exec 2>>"$EXT_DIR/last-run.log"

echo "WeRead local-proxy start" >&2
uname -srm >&2 || :
case "$TARGET_PATH" in /|/fonts) ;; *) fail "Invalid start page" ;; esac

[ -s "$EXT_DIR/weread-proxy" ] || fail "Missing weread-proxy binary"

stop_proxy() {
    WB_EXT_DIR="$EXT_DIR" WB_RUN_DIR="$RUN_DIR" WB_ALIAS_IP="$ALIAS_IP" WB_QUIET=1 \
        /bin/sh "$EXT_DIR/stop.sh" "$@"
}

abort_start() {
    stop_proxy || echo "Proxy cleanup failed" >&2
    fail "$1"
}

command -v lipc-set-prop >/dev/null 2>&1 || fail "Missing lipc-set-prop"

if [ ! -d "$RUN_DIR" ]; then
    mkdir "$RUN_DIR" || fail "Cannot create private runtime directory"
else
    # Cleanup validates the directory and removes only this plugin's files.
    stop_proxy restart || fail "Cannot prepare existing runtime directory"
    chmod 700 "$RUN_DIR" || fail "Cannot secure runtime directory"
    echo "Reusing runtime directory" >&2
fi
cp "$EXT_DIR/loopback.sh" "$EXT_DIR/stop.sh" "$EXT_DIR/weread-proxy" "$RUN_DIR/"
chmod 700 "$RUN_DIR/weread-proxy"
unset WB_PROXY_DISPLAY WB_MTK_STEPS
if [ "$TARGET_PATH" = / ] && [ -x /mnt/us/koreader/luajit ]; then
    cp "$EXT_DIR/framebuffer.lua" "$EXT_DIR/screen.lua" "$EXT_DIR/turn.lua" "$RUN_DIR/"
    export WB_PROXY_DISPLAY=1
    if [ "$(devcap-get-feature -a swipeMode 2>/dev/null || :)" = 1 ]; then
        export WB_MTK_STEPS=12
    fi
    echo "X11 helper enabled, swipeMode steps=${WB_MTK_STEPS:-0}" >&2
else
    echo "Using system layout and web page turns" >&2
fi
BIND_HOST="$(setup_bind_host)" || abort_start "Cannot configure loopback address"
echo "Bind address ${BIND_HOST}:${PORT}" >&2

FONTS_ARG=""
if [ -d "$EXT_DIR/fonts" ]; then
    FONTS_ARG="$EXT_DIR/fonts"
fi

say_eink "WeRead Proxy: Starting on ${BIND_HOST}:${PORT}..."

# Run from /tmp with a tight Go heap limit for memory-constrained Kindles.
(
    cd "$RUN_DIR"
    WB_KUAL_READY_FILE="$RUN_DIR/ready" \
    GOMEMLIMIT="${WB_GOMEMLIMIT:-24MiB}" GOGC="${WB_GOGC:-50}" \
        ./weread-proxy -listen "${BIND_HOST}:${PORT}" -fonts "$FONTS_ARG" \
        </dev/null >/dev/null 2>>"$EXT_DIR/last-run.log" &
    echo $! >"$RUN_DIR/proxy.pid"
)

PROXY_PID="$(cat "$RUN_DIR/proxy.pid")" || abort_start "Cannot read proxy PID"
[ -n "$PROXY_PID" ] || abort_start "Failed to record proxy PID"
echo "Waiting for local HTTP (pid=$PROXY_PID)" >&2

# Only the current process can signal readiness. HTTP self-checks run in Go.
TRIES=0
while :; do
    if [ -s "$RUN_DIR/failed" ]; then
        abort_start "$(cat "$RUN_DIR/failed")"
    fi
    kill -0 "$PROXY_PID" 2>/dev/null || abort_start "Proxy exited before readiness"
    if [ -s "$RUN_DIR/ready" ] && [ "$(cat "$RUN_DIR/ready")" = "$PROXY_PID" ]; then
        break
    fi
    [ "$TRIES" -lt 30 ] || abort_start "Local HTTP check timed out"
    TRIES=$((TRIES + 1))
    sleep 1
done
echo "Proxy ready (pid=$PROXY_PID, tries=$TRIES)" >&2

# Auto-stop background proxy if Kindle enters USB mass storage mode.
if command -v lipc-wait-event >/dev/null 2>&1; then
    (
        cd /tmp
        if lipc-wait-event com.lab126.powerd usbConfigured >/dev/null 2>&1; then
            echo "USB configured, stopping local proxy" >>"$EXT_DIR/last-run.log" 2>/dev/null || :
            # The watcher must not signal itself while stopping the proxy.
            rm -f "$RUN_DIR/watch.pid"
            WB_RUN_DIR="$RUN_DIR" WB_ALIAS_IP="$ALIAS_IP" WB_QUIET=1 /bin/sh "$RUN_DIR/stop.sh" || :
        fi
    ) </dev/null >/dev/null 2>&1 &
    echo $! >"$RUN_DIR/watch.pid"
fi

TARGET_URL="http://${BIND_HOST}:${PORT}${TARGET_PATH}"
echo "Launching stock browser (page=$TARGET_PATH)" >&2
if lipc-set-prop -s com.lab126.appmgrd start "app://com.lab126.browser#going?url=${TARGET_URL}" >/dev/null; then
    echo "Browser launch requested (exit=0)" >&2
else
    abort_start "Browser launch failed (exit=$?)"
fi
