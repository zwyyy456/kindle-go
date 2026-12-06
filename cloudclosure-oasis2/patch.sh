#!/bin/sh
set -eu

# These byte sequences were derived from this exact firmware's Hermes bytecode.
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
VERSION_FILE=/etc/version.txt
BUILD='System Software Version: 002-juno_16020101_cognac_zelda-409745'
LOG=/mnt/us/cloudclosure-oasis2-5.16.2.1.1.log
ORIGINAL_SHA256=999d9234f5557820ce13526fa7732e2bebe273a84f5a375c97f9a1936d4cafa2
PATCHED_SHA256=5c094f10420b7d4047a99f8968b649c5d0a8c54f524a304971012c8354e0c0f5
OFFSET=1634795
ORIGINAL_BYTES='\0306\0036'
PATCHED_BYTES='\0267\0036'
FOOTER_OFFSET=2943065
ORIGINAL_FOOTER='\0321\0326\0165\0265\0264\0353\0132\0273\0007\0270\0106\0316\0052\0074\0056\0170\0241\0132\0250\0354'
PATCHED_FOOTER='\0176\0265\0002\0232\0202\0322\0045\0272\0226\0265\0140\0331\0227\0366\0067\0235\0224\0113\0043\0310'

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
echo "CloudClosure Oasis2 5.16.2.1.1: ${1-}"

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
