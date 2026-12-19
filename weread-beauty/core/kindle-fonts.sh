#!/bin/sh
# Both launchers run the same bounded catalog before starting the reader.
wb_prepare_fonts() {
    unset WB_FONT_FAMILIES WB_FONT_CONFIG
    [ -r "$1/kindle-fonts.conf" ] && [ -r "$2/font-menu.sh" ] &&
        [ -r /etc/fonts/fonts.conf ] && [ -x /usr/bin/fc-list ] || return 0
    WB_FONT_CONFIG="$1/kindle-fonts.conf"
    if [ ! -d /mnt/us/fonts ]; then
        WB_FONT_CONFIG="$1/kindle-builtin.conf"
    fi
    WB_FONT_FAMILIES=$(FONTCONFIG_FILE="$WB_FONT_CONFIG" /bin/sh "$2/font-menu.sh" catalog) || WB_FONT_FAMILIES=
    if [ -n "$WB_FONT_FAMILIES" ]; then
        export WB_FONT_CONFIG WB_FONT_FAMILIES
        echo "Local fonts: $(printf '%s\n' "$WB_FONT_FAMILIES" | wc -l) families" >&2
    else
        unset WB_FONT_CONFIG
        echo "Local fonts: no available families" >&2
    fi
}
