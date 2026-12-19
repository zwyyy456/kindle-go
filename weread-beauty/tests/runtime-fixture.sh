#!/bin/sh
# Stage the production probe with paths to a test firmware, without adding
# device-side overrides for any trusted system path.
set -eu
d=$1
dest=$2
mkdir -p "$d/bin" "$d/chroot/usr/bin/chromium" "$d/usr/bin/chromium"
ln -s "$d/bin" "$d/chroot/usr/bin/chromium/bin"
ln -s "$d/direct" "$d/usr/bin/chromium/bin"
printf '\0_ZN7content17DevToolsAgentHost31StartRemoteDebuggingPipeHandlerEv\0' >"$d/bin/libchromium.so"
cp ../core/browser.awk "$dest/"
sed -e "s|/etc/version.txt|$d/version.txt|g" -e "s|/etc/passwd|$d/passwd|g" \
    -e "s|\$wb_dir/|$d\$wb_dir/|g" \
    -e "s|/usr/bin/browser|$d/browser|g" -e "s|/usr/bin/mesquite|$d/bin/mesquite|g" \
    -e "s|/usr/lib/|$d/bin/|g" -e "s|/mnt/us/koreader/luajit|$d/bin/luajit|g" \
    ../core/kindle-runtime.sh >"$dest/kindle-runtime.sh"
echo 'nobody:x:99:99::/:/bin/false' >"$d/passwd"
for lib in libgthread-2.0.so.0 libgtk-x11-2.0.so.0 libwebkitgtk-1.0.so.0; do
    echo fixture >"$d/bin/$lib"
done
printf '%s\n' '#!/bin/sh' 'exit 1' >"$d/bin/luajit"
chmod +x "$d/bin/luajit"
