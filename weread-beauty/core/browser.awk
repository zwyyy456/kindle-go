# Extract only the stock browser's literal Chromium switches.
# Print one argument per line. Do not run shell code from the launcher.
function unsupported() { bad = 1; exit 1 }
function unquote(value) {
    if (value ~ /^"[^"]*"$/) value = substr(value, 2, length(value)-2)
    if (value ~ /["`$\\]/) unsupported()
    return value
}
!inside {
    if ($1 != "exec") next
    if (NF == 5 && $2 == "su" && $3 == "-" && $4 == "framework" && $5 == "/usr/bin/browser") {
        framework = 1
        next
    }
    if (($2 == "chroot" || $2 == "/usr/sbin/chroot") && $3 == "/chroot" &&
        $4 == "/usr/bin/chromium/bin/kindle_browser") {
        mode = "chroot"
        skip = 4
    } else if (framework && ($2 == "/usr/bin/chromium/bin/kindle_browser" ||
                             $2 == "/usr/bin/chromium/kindle_browser")) {
        mode = "framework"
        skip = 2
    } else next
    launcher = mode " " $skip
    if (expected && launcher != expected) unsupported()
    inside = 1
    for (k = 1; k <= skip; k++) sub(/^[[:space:]]*[^[:space:]]+/, "")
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
        # The controller owns the private channel. Never inherit a debugging
        # endpoint or copy single-process options to the sandboxed browser.
        if (arg ~ /^--remote-debugging-/ || arg ~ /^--type(=|$)/) unsupported()
        if (mode == "framework" && arg ~ /^--(no-sandbox|no-zygote|single-process)(=|$)/) unsupported()
        if (!probe) print arg
    }
    if (!more) { done = 1; exit }
}
END {
    if (bad || !done || !toolbar) exit 1
    if (probe) print launcher
}
