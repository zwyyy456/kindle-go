#!/bin/sh
# Both launchers source this file. KPW1's ash supports type, not command -v.
# A board selects hardware quirks only. Never pass firmware text to the page.
wb_detect_model() {
    wb_version=
    if [ -r /etc/version.txt ]; then
        IFS= read -r wb_version </etc/version.txt || :
    fi
    case "$wb_version" in
        *_celeste_yoshime3-*) WB_MODEL=KPW1 ;;
        *_pinot_wario-*) WB_MODEL=KPW2 ;;
        *_muscat_wario-*) WB_MODEL=KPW3 ;;
        *_moonshine_rex-*) WB_MODEL=KPW4 ;;
        *_malbec_bellatrix-*) WB_MODEL=KPW5 ;;
        *_sangria_bellatrix4-*) WB_MODEL=KPW6 ;;
        *_icewine_wario-*) WB_MODEL=KV ;;
        *_cognac_zelda-*) WB_MODEL=KO2 ;;
        *_stinger_zelda-*) WB_MODEL=KO3 ;;
        *) WB_MODEL=Generic ;;
    esac
}

# Parse the stock invocation as data. A Mesquite executable can remain on
# Chromium firmware, and the presence of a WebKit library says nothing about
# the active browser. Use the same parser for preflight and actual launch.
wb_browser_args() {
    awk -v fullscreen="$2" -v expected="$WB_CHROMIUM_MODE $WB_CHROMIUM_PATH" -f "$1/browser.awk" /usr/bin/browser
}

# The shell imports the handler only if it can start the pipe itself.
# In the inspected ARM images the dynamic strings end before 140 KiB.
# Bound the read so a missing symbol never scans all of libchromium.
wb_pipe_symbol() {
    dd if="$1" bs=65536 count=4 2>/dev/null | LC_ALL=C tr '\000' '\n' |
        LC_ALL=C grep -Fxq '_ZN7content17DevToolsAgentHost31StartRemoteDebuggingPipeHandlerEv'
}

wb_probe_chromium() {
    WB_CHROMIUM_MODE=${1%% *}
    WB_CHROMIUM_PATH=${1#* }
    wb_dir=${WB_CHROMIUM_PATH%/*}
    case "$WB_CHROMIUM_MODE" in
        chroot) wb_dir=/chroot$wb_dir ;;
        framework)
            if ! awk -F: '$1=="framework" && $3~/^[1-9][0-9]*$/ && $4~/^[1-9][0-9]*$/ && $6~/^\// {ok=1} END {exit !ok}' /etc/passwd; then
                WB_CHROMIUM_ISSUE='Missing non-root framework account'
                return
            fi ;;
        *) WB_CHROMIUM_ISSUE='Incompatible browser launcher'; return ;;
    esac
    if [ ! -x "$wb_dir/kindle_browser" ] || [ ! -r "$wb_dir/kindle_browser" ] || [ ! -s "$wb_dir/kindle_browser" ]; then
        WB_CHROMIUM_ISSUE='Stock browser unavailable'
    elif [ ! -r "$wb_dir/libchromium.so" ] || [ ! -s "$wb_dir/libchromium.so" ]; then
        WB_CHROMIUM_ISSUE='Browser library unavailable'
    elif ! wb_pipe_symbol "$wb_dir/libchromium.so"; then
        WB_CHROMIUM_ISSUE='Missing Chromium pipe handler'
    elif wb_pipe_symbol "$wb_dir/kindle_browser"; then
        WB_CHROMIUM_PIPE=native
    else
        WB_CHROMIUM_PIPE=bridge
    fi
}

wb_probe_runtime() {
    wb_detect_model
    WB_BROWSER=unknown
    WB_CHROMIUM_ISSUE=
    WB_CHROMIUM_MODE=
    WB_CHROMIUM_PATH=
    WB_CHROMIUM_PIPE=
    if [ -r /usr/bin/browser ] &&
        wb_launcher=$(awk -v probe=1 -f "$1/browser.awk" /usr/bin/browser); then
        WB_BROWSER=Chromium
        wb_probe_chromium "$wb_launcher"
    elif [ ! -s /usr/bin/browser ] && [ -x /usr/bin/mesquite ]; then
        WB_BROWSER=Mesquite
        WB_CHROMIUM_ISSUE='Mesquite system browser'
    else
        WB_CHROMIUM_ISSUE='Incompatible browser launcher'
    fi

    # The independent window can also work on a Chromium firmware.
    WB_WEBKIT_ISSUE=
    for wb_lib in libgthread-2.0.so.0 libgtk-x11-2.0.so.0 libwebkitgtk-1.0.so.0; do
        if [ ! -r "/usr/lib/$wb_lib" ] || [ ! -s "/usr/lib/$wb_lib" ]; then
            WB_WEBKIT_ISSUE="Missing firmware library $wb_lib"
            break
        fi
    done
    if [ -z "$WB_WEBKIT_ISSUE" ]; then
        if ! awk -F: '$1=="nobody" && $3=="99" && $4=="99" {ok=1} END {exit !ok}' /etc/passwd; then
            WB_WEBKIT_ISSUE='Unsupported WebKit account'
        elif [ ! -f /mnt/us/koreader/luajit ] || [ ! -x /mnt/us/koreader/luajit ]; then
            WB_WEBKIT_ISSUE='Missing KOReader LuaJIT'
        elif ! type lipc-wait-event >/dev/null 2>&1; then
            WB_WEBKIT_ISSUE='Missing USB exit listener'
        fi
    fi
    echo "Runtime model=$WB_MODEL browser=$WB_BROWSER chromium=${WB_CHROMIUM_ISSUE:-available} webkit=${WB_WEBKIT_ISSUE:-available} mode=${WB_CHROMIUM_MODE:-none} pipe=${WB_CHROMIUM_PIPE:-none}" >&2
}
