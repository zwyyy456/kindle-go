# Extract only the stock chroot browser's literal Chromium switches.
# Print one argument per line. Do not run shell code from the launcher.
function unsupported() { bad = 1; exit 1 }
function unquote(value) {
    if (value ~ /^"[^"]*"$/) value = substr(value, 2, length(value)-2)
    if (value ~ /["`$\\]/) unsupported()
    return value
}
!inside {
    if ($1 != "exec" || ($2 != "chroot" && $2 != "/usr/sbin/chroot") ||
        $3 != "/chroot" || $4 != "/usr/bin/chromium/bin/kindle_browser") next
    inside = 1
    for (k = 1; k <= 4; k++) sub(/^[[:space:]]*[^[:space:]]+/, "")
}
{
    more = sub(/\\[[:space:]]*$/, "")
    sub(/^[[:space:]]+/, "")
    while (length($0)) {
        if (!match($0, /^--[A-Za-z0-9_-]+(=("[^"]*"|[^[:space:]"]+))?([[:space:]]+|$)/)) unsupported()
        arg = substr($0, 1, RLENGTH)
        $0 = substr($0, RLENGTH+1)
        sub(/[[:space:]]+$/, "", arg)
        eq = index(arg, "=")
        if (eq) arg = substr(arg, 1, eq) unquote(substr(arg, eq+1))
        if (fullscreen && arg ~ /^--content-shell-host-window-(cord|size)=/) continue
        if (arg == "--content-shell-hide-toolbar") toolbar = 1
        print arg
    }
    if (!more) { done = 1; exit }
}
END { if (bad || !done || !toolbar) exit 1 }
