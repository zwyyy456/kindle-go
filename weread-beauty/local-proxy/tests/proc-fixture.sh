# macOS lacks /proc, and the WebKit launcher test substitutes sleep for
# the ARM binary. Give only our test children the expected process identity.
cp ../core/kindle-exit.sh "$ext/exit.sh"
sed "s|/proc/|$d/proc/|g" package/stop.sh >"$ext/stop.sh"
cat >"$d/identity" <<'SH'
dir="$WB_EXT_DIR/../proc/$2"
mkdir -p "$dir"
if [ "$1" = proxy ]; then
    ln -sf "$WB_RUN_DIR/weread-proxy" "$dir/exe"
else
    ln -sf /bin/sh "$dir/exe"
    printf '/bin/sh\000%s/stop.sh\000watch\000%s\000' "$WB_RUN_DIR" "$3" >"$dir/cmdline"
fi
SH
sed -e '/echo \$! >.*proxy.pid/a\
    sh "$WB_EXT_DIR/../identity" proxy "$!"
' -e '/echo \$! >.*watch.pid/a\
    sh "$WB_EXT_DIR/../identity" watch "$!" "$PROXY_PID"
' "$ext/start.sh" >"$ext/patched"
mv "$ext/patched" "$ext/start.sh"
