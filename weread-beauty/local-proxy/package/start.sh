#!/bin/sh
# Run the local proxy and one independent WebKit window.
set -eu
umask 077

# KPW1 5.6.1.1 ships BusyBox ash with 'type' but no 'command' builtin.
# KUAL may also start without the system administration directories.
export PATH="${PATH:+$PATH:}/usr/bin:/bin:/usr/sbin:/sbin"

EXT_DIR="${WB_EXT_DIR:-/mnt/us/extensions/weread-kpw1-webkit}"
RUN_DIR="${WB_RUN_DIR:-/tmp/weread-local-proxy}"
ALIAS_IP="${WB_ALIAS_IP:-10.254.254.1}"
PORT="${WB_PORT:-8797}"
PRODUCT="WeRead Beauty WebKit"

say_eink() {
    if [ -x /usr/sbin/eips ]; then
        /usr/sbin/eips 1 1 "$1" >/dev/null 2>&1 || :
    fi
}

fail() {
    echo "ERROR: $1" >&2
    say_eink "${PRODUCT}: $1"
    exit 1
}

setup_bind_host() {
    if [ -n "${WB_BIND_HOST:-}" ]; then
        echo "$WB_BIND_HOST"
        return 0
    fi
    # Never bind the proxy to wlan0. Only remove an alias this session owns.
    if type ip >/dev/null 2>&1; then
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
    if type ifconfig >/dev/null 2>&1 && ! ifconfig lo:wb >/dev/null 2>&1; then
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

echo "$PRODUCT start" >&2
uname -srm >&2 || :
case "${1:-webkit}" in webkit) ;; *) fail "Expected webkit" ;; esac

[ -s "$EXT_DIR/weread-proxy" ] || fail "Missing weread-proxy binary"

stop_proxy() {
    WB_EXT_DIR="$EXT_DIR" WB_RUN_DIR="$RUN_DIR" WB_ALIAS_IP="$ALIAS_IP" WB_QUIET=1 \
        /bin/sh "$EXT_DIR/stop.sh" "$@"
}

abort_start() {
    stop_proxy || echo "Proxy cleanup failed" >&2
    fail "$1"
}

[ -s "$EXT_DIR/kindle-runtime.sh" ] && [ -s "$EXT_DIR/webkit.lua" ] || fail "Incomplete install"
. "$EXT_DIR/kindle-runtime.sh"
wb_probe_runtime "$EXT_DIR"
model=$WB_MODEL
echo "WebKit W13 model=$model" >&2
if [ -n "$WB_WEBKIT_ISSUE" ]; then
    echo "ERROR: $WB_WEBKIT_ISSUE" >&2
    if [ -z "$WB_CHROMIUM_ISSUE" ]; then
        say_eink "WebKit unavailable - try Chromium"
    else
        say_eink "WebKit - check last-run.log"
    fi
    exit 1
fi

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
cp "$EXT_DIR/webkit.lua" "$RUN_DIR/screen.lua"
export WB_PROXY_DISPLAY=webkit WB_WEBKIT_MODEL="$model"
# The independent GTK host has no Mesquite connectivity manager. Ask
# Kindle to connect to a saved network only if wireless is already on.
radio="$(lipc-get-prop -i com.lab126.cmd wirelessEnable 2>/dev/null || :)"
active="$(lipc-get-prop -s com.lab126.cmd activeInterface 2>/dev/null || :)"
case "$radio" in 0|1) ;; *) radio=unknown ;; esac
case "$active" in wifi|wan|none) ;; *) active=unknown ;; esac
echo "WebKit network: wireless=$radio interface=$active" >&2
if [ "$radio" = 1 ] && [ "$active" != wifi ] && [ "$active" != wan ]; then
    if lipc-set-prop -s com.lab126.cmd ensureConnection "" >/dev/null 2>&1; then
        echo "WebKit network: requested connection" >&2
    else
        echo "WebKit network: connection request failed" >&2
    fi
fi
BIND_HOST="$(setup_bind_host)" || abort_start "Cannot configure loopback address"
echo "Bind address ${BIND_HOST}:${PORT}" >&2

unset WB_FONT_FAMILIES WB_FONT_CONFIG FONTCONFIG_FILE
if [ -r "$EXT_DIR/kindle-fonts.sh" ]; then
    . "$EXT_DIR/kindle-fonts.sh"
    scan_start=
    if [ "$model" = KPW1 ] && [ -r /proc/uptime ]; then
        read -r scan_start idle </proc/uptime || scan_start=
    fi
    wb_prepare_fonts "$EXT_DIR" "$EXT_DIR"
    if [ -n "$scan_start" ]; then
        awk -v start="$scan_start" '{printf "WebKit font scan: elapsed_ms=%.0f\n", ($1-start)*1000}' /proc/uptime >&2 || :
    fi
fi
FONTS_ARG=""
if [ -d "$EXT_DIR/fonts" ]; then
    FONTS_ARG="$EXT_DIR/fonts"
fi

say_eink "${PRODUCT}: Starting on ${BIND_HOST}:${PORT}..."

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

# Suspend and USB are passive exits. Never switch the foreground to Home.
if type lipc-wait-event >/dev/null 2>&1; then
    WB_RUN_DIR="$RUN_DIR" WB_ALIAS_IP="$ALIAS_IP" WB_EXT_DIR="$EXT_DIR" WB_QUIET=1 \
        /bin/sh "$RUN_DIR/stop.sh" watch "$PROXY_PID" </dev/null >/dev/null 2>&1 &
    echo $! >"$RUN_DIR/watch.pid"
fi

echo "WebKit window ready" >&2
