#!/bin/sh
set -eu

# These byte sequences were derived from this exact firmware's Hermes bytecode.
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
VERSION_FILE=/etc/version.txt
BUILD='System Software Version: 025-juno_1801_sangria_bellatrix4-441755'
LOG=/mnt/us/cloudclosure-kpw6-5.18.1.log
ORIGINAL_SHA256=19398b1e4e23e1e25fee573fcda473cda9093e7b6c54088122a9a7a103de5a9f
PATCHED_SHA256=4a427877b8a72f6d0f13542433e41d4914aa7c7f54e0b796460e83472ce304ce
OFFSET=2199933
ORIGINAL_BYTES='\0331\0041'
PATCHED_BYTES='\0303\0041'
FOOTER_OFFSET=4741250
ORIGINAL_FOOTER='\0073\0276\0170\0356\0255\0012\0242\0251\0072\0330\0152\0305\0144\0146\0173\0274\0252\0205\0125\0330'
PATCHED_FOOTER='\0146\0110\0216\0337\0114\0163\0155\0260\0161\0071\0231\0310\0113\0130\0003\0341\0313\0341\0115\0003'

STAGE=
ROOT_RW=0
fail() {
    echo "ERROR: $*" >&2
    eips 0 0 "CloudClosure failed; see log" 2>/dev/null || true
    exit 1
}
cleanup() {
    result=$?
    trap - 0
    if [ -n "$STAGE" ]; then
        rm -f "$STAGE" || result=1
    fi
    if [ "$ROOT_RW" = 1 ]; then
        if ! /bin/mount -o remount,ro /; then
            echo "ERROR: could not restore read-only root; reconnect through SSH" >&2
            result=1
        fi
    fi
    exit "$result"
}
file_sha256() {
    sum=$(sha256sum "$1") || return 1
    printf '%s\n' "${sum%% *}"
}
trap cleanup 0
trap 'exit 1' HUP INT TERM
exec >> "$LOG" 2>&1
date
echo "CloudClosure PW6 5.18.1: ${1-}"

case "${1-}" in
    apply)
        from=$ORIGINAL_SHA256
        to=$PATCHED_SHA256
        bytes=$PATCHED_BYTES
        footer=$PATCHED_FOOTER
        ;;
    restore)
        from=$PATCHED_SHA256
        to=$ORIGINAL_SHA256
        bytes=$ORIGINAL_BYTES
        footer=$ORIGINAL_FOOTER
        ;;
    *) fail "usage: patch.sh apply|restore" ;;
esac

grep -qxF "$BUILD" "$VERSION_FILE" || fail "unsupported firmware build"
[ -f "$TARGET" ] || fail "KPPMainApp file missing"
current=$(file_sha256 "$TARGET") || fail "could not read KPPMainApp"
if [ "$current" = "$to" ]; then
    echo "Already in requested state"
    eips 0 0 "CloudClosure already in requested state" 2>/dev/null || true
    exit 0
fi
[ "$current" = "$from" ] || fail "KPPMainApp differs from the supported file; restore other patches first"

# Prepare and verify a complete file before replacing the live application.
# This firmware mntroot wrapper returns 0 even when the remount fails.
ROOT_RW=1
/bin/mount -o remount,rw / || fail "could not mount root read-write"
STAGE=$(mktemp "${TARGET}.cloudclosure.XXXXXX") || fail "could not create staging file"
cp -p "$TARGET" "$STAGE" || fail "could not stage KPPMainApp"
printf '%b' "$bytes" | dd of="$STAGE" bs=1 seek="$OFFSET" count=2 conv=notrunc || fail "could not write closure reference"
# Hermes stores SHA-1 of all preceding bytes in its 20-byte file footer.
printf '%b' "$footer" | dd of="$STAGE" bs=1 seek="$FOOTER_OFFSET" count=20 conv=notrunc || fail "could not write Hermes footer"
staged=$(file_sha256 "$STAGE") || fail "could not verify staging file"
[ "$staged" = "$to" ] || fail "staged file verification failed"
sync || fail "could not flush staging file"
mv -f "$STAGE" "$TARGET" || fail "could not replace KPPMainApp"
STAGE=
sync || fail "could not flush installed file"
ROOT_RW=0
/bin/mount -o remount,ro / || fail "could not restore read-only root; reconnect through SSH"
echo "Success; restart Kindle to activate the change"
eips 0 0 "CloudClosure done; restart Kindle" 2>/dev/null || true
