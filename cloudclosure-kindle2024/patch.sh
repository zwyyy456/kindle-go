#!/bin/sh
set -eu

# These byte sequences were derived from this exact firmware's Hermes bytecode.
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
VERSION_FILE=/etc/version.txt
BUILD='System Software Version: 050-juno_2001_rossini_bellatrix-489389'
LOG=/mnt/us/cloudclosure-kindle2024-5.20.1.log
ORIGINAL_SHA256=44e55c15e260c0327e27694a8e853ab88807cc7c400f41f10e1e85fc3a2301d4
PATCHED_SHA256=ac5a7b8aaace1f74081aeab6f79c04e076f63a448b659533f99e277d9891e7f3
OFFSET_1=4262050
ORIGINAL_BYTES_1='\0247\0071'
PATCHED_BYTES_1='\0035\0071'
OFFSET_2=4290068
ORIGINAL_BYTES_2='\0214\0072'
PATCHED_BYTES_2='\0035\0071'
FOOTER_OFFSET=10034572
ORIGINAL_FOOTER='\0032\0043\0264\0002\0054\0145\0000\0131\0035\0375\0274\0140\0076\0255\0314\0174\0127\0273\0220\0230'
PATCHED_FOOTER='\0023\0146\0170\0025\0012\0331\0112\0052\0274\0063\0111\0032\0264\0066\0326\0365\0163\0315\0034\0265'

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
echo "CloudClosure Kindle2024 5.20.1: ${1-}"

case "${1-}" in
    apply)
        from=$ORIGINAL_SHA256
        to=$PATCHED_SHA256
        bytes_1=$PATCHED_BYTES_1
        bytes_2=$PATCHED_BYTES_2
        footer=$PATCHED_FOOTER
        ;;
    restore)
        from=$PATCHED_SHA256
        to=$ORIGINAL_SHA256
        bytes_1=$ORIGINAL_BYTES_1
        bytes_2=$ORIGINAL_BYTES_2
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
# The firmware mntroot wrapper always exits 0, including on remount failure.
ROOT_RW=1
/bin/mount -o remount,rw / || fail "could not mount root read-write"
STAGE=$(mktemp "${TARGET}.cloudclosure.XXXXXX") || fail "could not create staging file"
cp -p "$TARGET" "$STAGE" || fail "could not stage KPPMainApp"
printf '%b' "$bytes_1" | dd of="$STAGE" bs=1 seek="$OFFSET_1" count=2 conv=notrunc || fail "could not write legacy library closure"
printf '%b' "$bytes_2" | dd of="$STAGE" bs=1 seek="$OFFSET_2" count=2 conv=notrunc || fail "could not write new library closure"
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
