#!/bin/sh
# Run the same on-device commands against a temporary FAT-like tree.
set -eu
cd "$(dirname "$0")/.."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
d=$(cd "$d" && pwd -P)
export TEST_ROOT="$d"
mkdir -p "$d/fonts" "$d/extensions" "$d/tmp"
touch "$d/sys.conf"
sed -e "s|/mnt/us/fonts|$d/fonts|g" -e "s|/usr/bin/fc-list|$d/fc-list|g" -e "s|/etc/fonts/fonts.conf|$d/sys.conf|g" core/kindle-fonts.sh >"$d/scan.sh"
cp core/kindle-fonts.conf "$d/"
cp local-proxy/package/menu.json "$d/menu.json"
sed -e "s|/tmp/weread-|$d/tmp/weread-|g" -e "s|/usr/sbin/eips|$d/eips|g" font-cache/start.sh >"$d/font-menu.sh"
sed "s|/mnt/us|$d|g" font-cache/main.go >"$d/main.go"
sed -e "s|/usr/bin/fc-list|$d/fc-list|g" -e "s|/usr/bin/fc-cache|$d/fc-cache|g" font-cache/indexes.go >"$d/indexes.go"
sed "s|/usr/sbin/eips|$d/eips|g" font-cache/actions.go >"$d/actions.go"
printf '{"Replace":{"%s/font-cache/main.go":"%s/main.go","%s/font-cache/indexes.go":"%s/indexes.go","%s/font-cache/actions.go":"%s/actions.go"}}' "$PWD" "$d" "$PWD" "$d" "$PWD" "$d" >"$d/overlay.json"
go build -overlay="$d/overlay.json" -o "$d/font-cache" ./font-cache
cat >"$d/fc-list" <<'LIST'
#!/bin/sh
store="$TEST_ROOT/extensions/weread-beauty-cache-v2"
case "$FONTCONFIG_FILE" in
    "$TEST_ROOT/kindle-fonts.conf"|"$store/fonts.conf") ;;
    *) exit 1 ;;
esac
grep -Fq "<dir>$TEST_ROOT/fonts</dir>" "$store/fonts.conf" || exit 1
touch "$store/index/user.cache-3"
test "$1" = -f && test "$2" = '%{file}\t%{family[0]}\n' || exit 1
cd "$TEST_ROOT"
for f in fonts/*.ttf fonts/*.otf; do
    [ -f "$f" ] || continue
    case "$f" in
        *Regular.ttf|*Bold.ttf) family='霞鹜文楷' ;;
        *Other.otf) family='A & B' ;;
        *) family=$(basename "$f" .ttf) ;;
    esac
    printf '%s\t%s\n' "$TEST_ROOT/$f" "$family"
done
LIST
cat >"$d/fc-cache" <<'CACHE'
#!/bin/sh
test "$FONTCONFIG_FILE" = "$TEST_ROOT/extensions/weread-beauty-cache-v2/fonts.conf" || exit 1
test "$#" = 2 && test "$1" = -f && test "$2" = "$TEST_ROOT/fonts" || exit 1
echo refresh >> "$TEST_ROOT/calls"
test ! -f "$TEST_ROOT/fail"
CACHE
chmod +x "$d/fc-list" "$d/fc-cache"
. "$d/scan.sh"
wb_prepare_fonts "$d" "$d"
test -z "$WB_FONT_FAMILIES"
# Keep the extension's own table outside the simulated user font directory.
mkdir "$d/app" "$d/app/fonts"
cp fonts/ink/fzys-v1.table "$d/app/fonts/"
cp "$d/font-cache" "$d/font-menu.sh" "$d/app/"
cat >"$d/eips" <<'EIPS'
#!/bin/sh
if [ "$1" != 1 ] || [ "$2" != 1 ] || [ "${#3}" != 30 ]; then
    echo "invalid line" >> "$TEST_ROOT/display"
fi
printf '%s\n' "$3" | sed 's/ *$//' >> "$TEST_ROOT/display"
EIPS
chmod +x "$d/eips"
sh "$d/app/font-menu.sh" all
printf '%s\n' "Scanning fonts - no USB" "Indexing fonts - no USB" "Done - no new fonts" > "$d/expected"
cmp "$d/display" "$d/expected"
mkdir "$d/tmp/weread-font-cache"
cp "$d/app/font-menu.log" "$d/busy-log"
if sh "$d/app/font-menu.sh" all; then exit 1; fi
cmp "$d/busy-log" "$d/app/font-menu.log"
rmdir "$d/tmp/weread-font-cache"
touch "$d/fonts/Regular.ttf" "$d/fonts/Bold.ttf" "$d/fonts/Other.otf"
wb_prepare_fonts "$d" "$d"
test "$WB_FONT_FAMILIES" = "$(printf 'A & B\n霞鹜文楷')"
test "$WB_FONT_CONFIG" = "$d/kindle-fonts.conf"
wb_prepare_fonts "$d" "$d"
test "$(wc -l < "$d/calls")" -eq 1
touch "$d/fail"
echo changed > "$d/fonts/Regular.ttf"
wb_prepare_fonts "$d" "$d"
test -z "$WB_FONT_FAMILIES"
mv "$d/fail" "$d/ok"
wb_prepare_fonts "$d" "$d"
test "$WB_FONT_FAMILIES" = "$(printf 'A & B\n霞鹜文楷')"
test "$(wc -l < "$d/calls")" -eq 3
i=3
while [ "$i" -lt 128 ]; do
    : >"$d/fonts/$i.ttf"
    i=$((i+1))
done
wb_prepare_fonts "$d" "$d"
test "$(printf '%s\n' "$WB_FONT_FAMILIES" | wc -l)" -eq 64
touch "$d/fonts/extra.otf"
wb_prepare_fonts "$d" "$d"
test -z "$WB_FONT_FAMILIES"
test -z "${WB_FONT_CONFIG:-}"
mv "$d/fonts/extra.otf" "$d/"
mkdir "$d/fonts/nested"
: > "$d/display"
if sh "$d/app/font-menu.sh" all; then exit 1; fi
printf '%s\n' "Scanning fonts - no USB" "Failed - check font-menu.log" > "$d/expected"
cmp "$d/display" "$d/expected"
wb_prepare_fonts "$d" "$d"
test -z "$WB_FONT_FAMILIES"
mv "$d/fonts/nested" "$d/"
ln -s "$d/sys.conf" "$d/fonts/link.otf"
wb_prepare_fonts "$d" "$d"
test -z "$WB_FONT_FAMILIES"
test -z "${WB_FONT_CONFIG:-}"
test ! -d "$d/tmp/weread-font-cache"
cmp local-proxy/package/menu.json "$d/menu.json"
test ! -e "$d/menu-base.json"
if sh "$d/font-menu.sh" scan; then exit 1; fi
if sh "$d/font-menu.sh" WBInk123; then exit 1; fi
echo "PASS: bounded reader catalog, internal names, weights, and directory guards"
