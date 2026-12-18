#!/bin/sh
# Stop the on-device Go WeRead proxy and clean up /tmp staging files and lo alias.
set -eu

RUN_DIR="${WB_RUN_DIR:-/tmp/weread-local-proxy}"
ALIAS_IP="${WB_ALIAS_IP:-10.254.254.1}"
QUIET="${WB_QUIET:-0}"

say_eink() {
    if [ "$QUIET" != "1" ] && [ -x /usr/sbin/eips ]; then
        /usr/sbin/eips 1 1 "$1" >/dev/null 2>&1 || :
    fi
}

stop_pid_file() {
    pf="$1"
    if [ -f "$pf" ]; then
        pid="$(cat "$pf" 2>/dev/null || true)"
        case "$pid" in ''|0*|1|*[!0-9]*) pid="" ;; esac
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || :
            tries=0
            while [ "$tries" -lt 10 ] && kill -0 "$pid" 2>/dev/null; do
                tries=$((tries + 1))
                sleep 1
            done
            if kill -0 "$pid" 2>/dev/null; then
                kill -9 "$pid" 2>/dev/null || :
            fi
        fi
        rm -f "$pf"
    fi
}

# Check ownership before trusting PID files or cleaning anything under /tmp.
[ -e "$RUN_DIR" ] || exit 0
if [ -L "$RUN_DIR" ] || [ ! -d "$RUN_DIR" ] || ! ls -ldn "$RUN_DIR" |
    awk -v uid="$(id -u)" '
        $3 == uid && substr($1,6,1) != "w" && substr($1,9,1) != "w" { safe=1 }
        END { exit !safe }
    '; then
    echo "Unsafe runtime directory" >&2
    exit 1
fi

stop_pid_file "$RUN_DIR/watch.pid"
stop_pid_file "$RUN_DIR/proxy.pid"

# The Go process normally retracts its own rule. Recover after a forced stop.
for marker in "$RUN_DIR/loopback.rule" "$RUN_DIR/loopback.rule.input-reply" "$RUN_DIR/loopback.rule.output" "$RUN_DIR/loopback.rule.output-reply"; do
    [ -f "$marker" ] || continue
    WB_RUN_DIR="$RUN_DIR" /bin/sh "$(dirname "$0")/loopback.sh" remove || {
        say_eink "WeRead Proxy: loopback rule cleanup failed"
        exit 1
    }
    break
done
if [ -f "$RUN_DIR/alias" ]; then
    case "$(cat "$RUN_DIR/alias")" in
        ip) ip addr del "${ALIAS_IP}/32" dev lo 2>/dev/null || : ;;
        ifconfig) ifconfig lo:wb down 2>/dev/null || : ;;
    esac
    rm -f "$RUN_DIR/alias"
fi

# The resident helper restores on EOF. Retry after a forced stop or USB switch.
if [ -f "$RUN_DIR/pillow" ] || [ -f "$RUN_DIR/bars" ] || [ -f "$RUN_DIR/geometry" ]; then
    if ! DISPLAY=:0 WB_RUN_DIR="$RUN_DIR" LD_LIBRARY_PATH=/mnt/us/koreader/libs \
        /mnt/us/koreader/luajit "$RUN_DIR/screen.lua" proxy-restore; then
        lipc-set-prop com.lab126.pillow disableEnablePillow enable || :
        say_eink "WeRead: display restore pending"
        echo "Display restore pending" >&2
        exit 1
    fi
fi
rm -f "$RUN_DIR/framebuffer.lua" "$RUN_DIR/screen.lua" "$RUN_DIR/turn.lua"
rm -f "$RUN_DIR/weread-proxy" "$RUN_DIR/ready" "$RUN_DIR/failed" "$RUN_DIR/loopback.sh" "$RUN_DIR/stop.sh"
if [ "${1:-}" != restart ]; then
    rmdir "$RUN_DIR" 2>/dev/null || echo "Keeping nonempty runtime directory" >&2
fi

say_eink "WeRead Proxy: Stopped"
exit 0
