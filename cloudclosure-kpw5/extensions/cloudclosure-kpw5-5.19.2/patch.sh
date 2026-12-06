#!/bin/sh
set -eu

# These byte sequences were derived from this exact firmware's Hermes bytecode.
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
VERSION_FILE=/etc/version.txt
BUILD='System Software Version: 040-juno_1902_malbec_bellatrix-467076'
LOG=/mnt/us/cloudclosure-kpw5-5.19.2.log
ORIGINAL_SHA256=789c66aaeb37550042ca59e055a6d3ef2e849a49a31b017afcaaf9d93d8d8c48
PATCHED_SHA256=a7a395851a6affebfc2872c01817786aee8994f4b32cc6d386d7001e2d215c8f
OFFSET=3744804
ORIGINAL_BYTES='\0042\0063'
PATCHED_BYTES='\0007\0063'
FOOTER_OFFSET=8693393
ORIGINAL_FOOTER='\0316\0345\0152\0172\0156\0231\0076\0333\0106\0135\0111\0002\0235\0057\0362\0203\0034\0307\0150\0143'
PATCHED_FOOTER='\0322\0207\0372\0276\0241\0236\0155\0372\0127\0205\0165\0246\0334\0013\0125\0071\0130\0120\0124\0110'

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
echo "CloudClosure PW5 5.19.2: ${1-}"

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
