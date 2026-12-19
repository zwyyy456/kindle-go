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

# A PID file can outlive its process. The two participants have separate
# identities. Never signal a reused PID, even on the timeout path.
owns_pid() {
    [ "$(cat "$pf" 2>/dev/null)" = "$pid" ] || return 1
    case "$pf" in
        "$RUN_DIR/proxy.pid")
            [ "/proc/$pid/exe" -ef "$RUN_DIR/weread-proxy" ] ;;
        "$RUN_DIR/watch.pid")
            [ "/proc/$pid/exe" -ef /bin/sh ] || return 1
            owner=$(cat "$RUN_DIR/proxy.pid" 2>/dev/null) || return 1
            args=$(tr '\000' ' ' 2>/dev/null <"/proc/$pid/cmdline") || return 1
            [ "$args" = "/bin/sh $RUN_DIR/stop.sh watch $owner " ] ;;
        *) return 1 ;;
    esac
}

stop_pid_file() {
    pf="$1"
    if [ -L "$pf" ]; then exit 1; fi
    if [ -f "$pf" ]; then
        pid="$(cat "$pf" 2>/dev/null || true)"
        case "$pid" in ''|0*|1|*[!0-9]*) pid="" ;; esac
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && owns_pid; then
            kill "$pid" 2>/dev/null || :
            tries=0
            while [ "$tries" -lt 10 ] && kill -0 "$pid" 2>/dev/null && owns_pid; do
                tries=$((tries + 1))
                sleep 1
            done
            if kill -0 "$pid" 2>/dev/null && owns_pid; then
                kill -9 "$pid" 2>/dev/null || :
                sleep 1
                if kill -0 "$pid" 2>/dev/null && owns_pid; then
                    echo "Session process did not exit" >&2
                    exit 1
                fi
            fi
        fi
        if [ -n "$pid" ] && [ -f "$pf" ] && [ "$(cat "$pf" 2>/dev/null)" != "$pid" ]; then
            echo "Session changed during shutdown" >&2
            exit 1
        fi
        rm -f "$pf"
    fi
}

# Check ownership before trusting PID files or cleaning anything under /tmp.
if [ ! -e "$RUN_DIR" ] && [ ! -L "$RUN_DIR" ]; then
    [ "${1:-}" != menu ] || exit 3
    exit 0
fi
if [ -L "$RUN_DIR" ] || [ ! -d "$RUN_DIR" ] || ! ls -ldn "$RUN_DIR" |
    awk -v uid="$(id -u)" '
        $3 == uid && substr($1,6,1) != "w" && substr($1,9,1) != "w" { safe=1 }
        END { exit !safe }
    '; then
    echo "Unsafe runtime directory" >&2
    exit 1
fi

# Run the passive watcher from RAM so it survives USB export. Use a
# dedicated invocation whose command line can be verified by stop_pid_file.
if [ "${1:-}" = watch ]; then
    cd /tmp
    lipc-wait-event com.lab126.powerd goingToScreenSaver,readyToSuspend,usbConfigured >/dev/null 2>&1 &
    listener=$!
    trap 'kill "$listener" 2>/dev/null || :; exit 0' TERM HUP INT
    wait "$listener" || exit 0
    [ "$(cat "$RUN_DIR/proxy.pid" 2>/dev/null)" = "$2" ] || exit 0
    echo "USB or suspend, stopping local proxy" >>"$WB_EXT_DIR/last-run.log" 2>/dev/null || :
    rm -f "$RUN_DIR/watch.pid"
    exec /bin/sh "$RUN_DIR/stop.sh"
fi

if [ "${1:-}" = home ]; then
    # Called by the exiting proxy. Never signal it or a newer session.
    [ -n "${2:-}" ] && [ "$(cat "$RUN_DIR/proxy.pid")" = "$2" ] || exit 1
    stop_pid_file "$RUN_DIR/watch.pid"
    rm -f "$RUN_DIR/proxy.pid"
else
    stop_pid_file "$RUN_DIR/watch.pid"
    stop_pid_file "$RUN_DIR/proxy.pid"
fi

# The Go process normally retracts its own rule. Recover after a forced stop.
for marker in "$RUN_DIR/loopback.rule" "$RUN_DIR/loopback.rule.input-reply" "$RUN_DIR/loopback.rule.output" "$RUN_DIR/loopback.rule.output-reply"; do
    [ -f "$marker" ] || continue
    WB_RUN_DIR="$RUN_DIR" /bin/sh "$(dirname "$0")/loopback.sh" remove || {
        say_eink "WeRead Beauty: loopback rule cleanup failed"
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
if [ -f "$RUN_DIR/pillow" ] || [ -f "$RUN_DIR/bars" ] || [ -f "$RUN_DIR/geometry" ] || [ -f "$RUN_DIR/chrome" ]; then
    if ! DISPLAY=:0 WB_RUN_DIR="$RUN_DIR" LD_LIBRARY_PATH=/mnt/us/koreader/libs \
        /mnt/us/koreader/luajit "$RUN_DIR/screen.lua" proxy-restore; then
        if [ -f "$RUN_DIR/pillow" ]; then lipc-set-prop com.lab126.pillow disableEnablePillow enable || :; fi
        say_eink "WeRead Beauty: display restore pending"
        echo "Display restore pending" >&2
        exit 1
    fi
fi
rm -f "$RUN_DIR/framebuffer.lua" "$RUN_DIR/screen.lua" "$RUN_DIR/turn.lua"
rm -f "$RUN_DIR/weread-proxy" "$RUN_DIR/ready" "$RUN_DIR/failed" "$RUN_DIR/loopback.sh" "$RUN_DIR/stop.sh"
if [ "${1:-}" != restart ]; then
    rmdir "$RUN_DIR" 2>/dev/null || echo "Keeping nonempty runtime directory" >&2
fi

say_eink "WeRead Beauty: Stopped"
exit 0
