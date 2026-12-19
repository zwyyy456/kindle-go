#pragma once

// Only these stock executable paths are accepted by the controller and
// process ownership checks. The launcher never supplies arbitrary commands.
#define BROWSER "/usr/bin/chromium/bin/kindle_browser"
#define FLAT_BROWSER "/usr/bin/chromium/kindle_browser"
#define STOCK "/chroot" BROWSER
#define BRIDGE "/mnt/us/extensions/weread-standalone/pipe.so"
