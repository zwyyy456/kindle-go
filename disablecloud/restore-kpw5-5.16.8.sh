#!/bin/sh

LOG=/mnt/us/cloudclosure-kpw5-5.16.8.log
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
OFFSET=1765016

{
  date
  echo "CloudClosure PW5 5.16.8 restore"
  echo "Target: $TARGET"
  echo "Offset: $OFFSET"

  if [ ! -f "$TARGET" ]; then
    echo "ERROR: target file not found"
    eips 0 0 "CloudClosure: target missing" 2>/dev/null || true
    exit 1
  fi

  current="$(dd if="$TARGET" bs=1 skip="$OFFSET" count=1 2>/dev/null | hexdump -v -e '1/1 "%02x"')"
  echo "Current byte: $current"

  if [ "$current" = "a9" ]; then
    echo "Already restored"
    eips 0 0 "CloudClosure: already restored" 2>/dev/null || true
    exit 0
  fi

  if [ "$current" != "98" ]; then
    echo "ERROR: byte mismatch; expected 98 or a9, got $current"
    eips 0 0 "CloudClosure: byte mismatch" 2>/dev/null || true
    exit 1
  fi

  mntroot rw
  printf '\251' | dd of="$TARGET" bs=1 seek="$OFFSET" count=1 conv=notrunc
  sync
  mntroot ro

  restored="$(dd if="$TARGET" bs=1 skip="$OFFSET" count=1 2>/dev/null | hexdump -v -e '1/1 "%02x"')"
  echo "Restored byte: $restored"

  if [ "$restored" != "a9" ]; then
    echo "ERROR: restore verification failed"
    eips 0 0 "CloudClosure: verify failed" 2>/dev/null || true
    exit 1
  fi

  echo "Restore applied; rebooting"
  eips 0 0 "CloudClosure: restored, rebooting" 2>/dev/null || true
  sync
  reboot
} >> "$LOG" 2>&1
