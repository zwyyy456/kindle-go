#!/bin/sh
# KUAL only. USB, sleep and in-reader exits keep their existing silent paths.
set -eu
umask 077
cd "$(dirname "$0")"
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
status=0
case "${1:-}" in
    chromium) (cd fullscreen && ./lifecycle stop) 2>exit.log || status=$? ;;
    webkit) WB_QUIET=1 /bin/sh ./stop.sh menu 2>exit.log || status=$? ;;
    *) exit 2 ;;
esac
case "$status" in
    0) message="WeRead Beauty stopped" ;;
    3) message="WeRead Beauty is not running"; status=0 ;;
    *) message="Exit failed - check exit.log" ;;
esac
echo "$message" >>exit.log
if [ -x /usr/sbin/eips ]; then
    /usr/sbin/eips 1 1 "$(printf '%-30s' "$message")" >/dev/null 2>&1 || :
fi
exit "$status"
