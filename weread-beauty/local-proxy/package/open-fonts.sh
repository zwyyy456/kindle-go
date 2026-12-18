#!/bin/sh
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
exec /bin/sh "$DIR/start.sh" /fonts
