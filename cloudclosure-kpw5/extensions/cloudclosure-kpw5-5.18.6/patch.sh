#!/bin/sh
set -eu

# These byte sequences were derived from this exact firmware's Hermes bytecode.
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
VERSION_FILE=/etc/version.txt
BUILD='System Software Version: 041-juno_1806_malbec_bellatrix-458618'
LOG=/mnt/us/cloudclosure-kpw5-5.18.6.log
ORIGINAL_SHA256=0b9fd2f0be4923304220e32bb06987d49cd0f9e1b1871ad97860b9d421066155
PATCHED_SHA256=60ea951b73e81c3519ae7dd9eaaa308137a00e3bf579a7bed3fb46df4dda228c
OFFSET=3377015
ORIGINAL_BYTES='\0025\0057'
PATCHED_BYTES='\0372\0056'
FOOTER_OFFSET=7591924
ORIGINAL_FOOTER='\0277\0047\0137\0264\0235\0366\0044\0227\0162\0151\0010\0042\0321\0176\0057\0250\0113\0062\0216\0116'
PATCHED_FOOTER='\0031\0306\0325\0250\0277\0324\0061\0264\0147\0254\0313\0173\0126\0145\0064\0225\0177\0011\0172\0342'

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
        if ! mntroot ro; then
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
echo "CloudClosure PW5 5.18.6: ${1-}"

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
ROOT_RW=1
mntroot rw || fail "could not mount root read-write"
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
mntroot ro || fail "could not restore read-only root; reconnect through SSH"
echo "Success; restart Kindle to activate the change"
eips 0 0 "CloudClosure done; restart Kindle" 2>/dev/null || true
