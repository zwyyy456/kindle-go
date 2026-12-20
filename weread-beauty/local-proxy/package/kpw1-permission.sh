#!/bin/sh
# Only the explicit KPW1 menu actions may change the browser's application
# permission. Normal proxy starts, stops and USB cleanup never change it.
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
ext=/mnt/us/extensions/weread-local-proxy
config=/var/local/mesquite/browser/config.xml
template=/opt/var/local/mesquite/browser/config.xml
stock=876a8b446ba623896705e31eca6af3ab9e87d3460a0613c85f94931bb5e6a145
granted=5a973b65cc29a0c2230bd6bf1f59de2d602f6a4c426ad188b81cdbb84b075723
case "${1:-}:${2:-}" in
    grant:|grant:/fonts) desired=$granted ;;
    restore:) desired=$stock ;;
    *) exit 2 ;;
esac
exec 2>"$ext/permission.log"
echo "KPW1 browser permission action=$1" >&2

fail() {
    echo "ERROR: $1" >&2
    /usr/sbin/eips 1 1 "WeRead Beauty Proxy: $1" 2>/dev/null || :
    exit 1
}

digest() {
    sum="$(sha256sum "$1")" || return 1
    echo "${sum%% *}"
}

browser_running() {
    # The registry launches the browser with this exact Mesquite app ID.
    pgrep -f '(^|/)mesquite -l com[.]lab126[.]browser( |$)' >/dev/null && return 0
    [ "$?" -eq 1 ] || fail "Cannot check browser process"
    return 1
}

[ "$(id -u)" = 0 ] || fail "KUAL root access required"
# This firmware's BusyBox grep omits -x. Compare the whole first line in ash.
IFS= read -r version </etc/version.txt || fail "Cannot read firmware version"
[ "$version" = 'System Software Version: 035-juno_6011_celeste_yoshime3-268989' ] ||
    fail "Unsupported firmware"
echo "KPW1 firmware verified" >&2
[ -f "$config" ] && [ ! -L "$config" ] && [ "$(cd "${config%/*}" && pwd -P)" = "${config%/*}" ] ||
    fail "Unexpected browser config path"
# The system image already contains an immutable recovery copy. Refuse to
# overwrite a user customization, including during rollback.
factory="$(digest "$template")" || fail "Cannot read browser template"
[ "$factory" = "$stock" ] || fail "Unexpected browser template"
current="$(digest "$config")" || fail "Cannot read browser config"
echo "Browser config SHA256=$current" >&2
case "$current" in
    "$stock"|"$granted") ;;
    *) fail "Browser config differs from stock" ;;
esac

if browser_running; then
    lipc-set-prop -s com.lab126.appmgrd stop app://com.lab126.browser >/dev/null ||
        fail "Cannot unload browser"
    tries=0
    while browser_running; do
        [ "$tries" -lt 6 ] || fail "Browser is still running"
        tries=$((tries + 1))
        sleep 1
    done
fi
if [ "$current" != "$desired" ]; then
    next="$(mktemp "$config.weread.XXXXXX")" || fail "Cannot stage browser config"
    trap 'rm -f "$next"' EXIT
    trap 'exit 1' HUP INT TERM
    cp -p "$config" "$next" || fail "Cannot preserve config metadata"
    if [ "$1" = grant ]; then
        while IFS= read -r line; do
            if [ "$line" = '    </kindle:permissions>' ]; then
                printf '%s\n' '        <kindle:permission name="local-port-access"/>'
            fi
            printf '%s\n' "$line"
        done <"$template" >"$next" || fail "Cannot prepare permission"
    else
        cat "$template" >"$next" || fail "Cannot prepare restore"
    fi
    [ "$(digest "$next")" = "$desired" ] || fail "Config validation failed"
    [ "$(digest "$config")" = "$current" ] || fail "Config changed during update"
    mv -f "$next" "$config" || fail "Cannot replace browser config"
    trap - EXIT HUP INT TERM
    sync
fi
[ "$(digest "$config")" = "$desired" ] || fail "Config readback failed"
echo "KPW1 browser permission action=$1 verified" >&2
if [ "$1" = grant ]; then
    exec /bin/sh "$ext/start.sh" "${2:-/}"
fi
/usr/sbin/eips 1 1 "WeRead Beauty Proxy: browser permissions restored" 2>/dev/null || :
