#!/bin/sh

LOG=/mnt/us/cloudclosure-scribe-5.17.3.log
TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc
OFFSET=1911351

{
  date
  echo "CloudClosure Scribe 2024 5.17.3 restore"

  if [ ! -f "$TARGET" ]; then
    echo "ERROR: target file not found: $TARGET"
    eips 0 0 "CloudClosure: target missing" 2>/dev/null || true
    exit 1
  fi

  current="$(dd if="$TARGET" bs=1 skip="$OFFSET" count=1 2>/dev/null | hexdump -v -e '1/1 "%02x"')"
  echo "Current byte at $OFFSET: $current"

  if [ "$current" = "8a" ]; then
    echo "Already restored"
    eips 0 0 "CloudClosure: already restored" 2>/dev/null || true
    exit 0
  fi

  if [ "$current" != "7b" ]; then
    echo "ERROR: firmware mismatch; expected 7b, got $current"
    eips 0 0 "CloudClosure: firmware mismatch" 2>/dev/null || true
    exit 1
  fi

  mntroot rw
  printf '\212' | dd of="$TARGET" bs=1 seek="$OFFSET" count=1 conv=notrunc
  sync
  mntroot ro

  restored="$(dd if="$TARGET" bs=1 skip="$OFFSET" count=1 2>/dev/null | hexdump -v -e '1/1 "%02x"')"
  echo "Restored byte: $restored"

  if [ "$restored" != "8a" ]; then
    echo "ERROR: restore verification failed"
    eips 0 0 "CloudClosure: verify failed" 2>/dev/null || true
    exit 1
  fi

  echo "Restore applied; rebooting"
  eips 0 0 "CloudClosure: restored, rebooting" 2>/dev/null || true
  sync
  reboot
} >> "$LOG" 2>&1
