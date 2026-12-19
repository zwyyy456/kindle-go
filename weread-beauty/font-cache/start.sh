#!/bin/sh
# KUAL runs actions in the reader's extension directory. Never interpret
# a user-supplied filename as a shell command.
set -eu
umask 022
cd "$(dirname "$0")"
op=${1:-}
say() {
    echo "$1" >&2
    if [ -x /usr/sbin/eips ]; then /usr/sbin/eips 1 1 "$(printf '%-30s' "$1")" || :; fi
}
case "$op" in
    catalog|all) ;;
    *) exit 1 ;;
esac
run=/tmp/weread-font-cache
mkdir -m 700 "$run" || { echo "Font manager busy" >&2; exit 1; }
trap 'rm -f "$run/font-cache"; rmdir "$run"' EXIT
if [ "$op" = all ]; then
    exec >font-menu.log 2>&1
    if [ -d /tmp/weread-local-proxy ] || [ -d /tmp/weread-fullscreen ]; then
        say "Close WeRead Beauty first"
        exit 1
    fi
    say "Scanning fonts - no USB"
    trap 'say "Failed - check font-menu.log"; exit 1' HUP INT TERM
fi
export GOMAXPROCS=1 GOMEMLIMIT=8MiB
if ! cp font-cache "$run/font-cache" ||
   ! chmod 700 "$run/font-cache" ||
   ! "$run/font-cache" -device "$op"; then
    if [ "$op" = all ]; then say "Failed - check font-menu.log"; fi
    exit 1
fi
