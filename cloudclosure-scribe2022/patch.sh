#!/bin/sh
set -eu

# These byte sequences were derived from this exact firmware's Hermes bytecode.
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
VERSION_FILE=/etc/version.txt
BUILD='System Software Version: 002-juno_16020001_barolo_bellatrix3-409750'
LOG=/mnt/us/cloudclosure-scribe2022-5.16.2.0.1.log
ORIGINAL_SHA256=0a9922adaeeb7cbc8b5d610b6fa99f16f953509d53a92431f80e27efe2c6d0e5
PATCHED_SHA256=941a5cd6aa82852b4d918e608a5d45b2078070ce0ae7c7c34da050a9e6ac3660
OFFSET=1633577
ORIGINAL_BYTES='\0303\0036'
PATCHED_BYTES='\0264\0036'
FOOTER_OFFSET=2942725
ORIGINAL_FOOTER='\0173\0010\0004\0035\0163\0365\0321\0127\0055\0156\0261\0063\0257\0242\0235\0133\0076\0160\0026\0341'
PATCHED_FOOTER='\0155\0113\0217\0034\0034\0312\0126\0027\0050\0107\0036\0004\0154\0051\0345\0162\0034\0111\0331\0173'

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
echo "CloudClosure Scribe2022 5.16.2.0.1: ${1-}"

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
