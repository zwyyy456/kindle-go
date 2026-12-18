#!/bin/sh
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
INPUT="${1:-$DIR/poster.html}"
OUTPUT="${2:-$DIR/poster.png}"
WIDTH="${3:-1200}"
HEIGHT="${4:-1600}"
SCALE="${5:-1}"

swift "$DIR/export.swift" "$INPUT" "$OUTPUT" "$WIDTH" "$HEIGHT" "$SCALE"
