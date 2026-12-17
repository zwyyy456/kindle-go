// The verified 5.19.2 shell exports the Chromium pipe handler in its shared
// library but does not call it. Run it once on the browser's GLib UI loop.
#include <stdlib.h>
#include <unistd.h>

extern unsigned g_idle_add(int (*)(void *), void *);
extern void start_pipe(void)
    __asm__("_ZN7content17DevToolsAgentHost31StartRemoteDebuggingPipeHandlerEv");

// These two startup records precede Chromium's first write to its private
// NUL-delimited output pipe. Never copy browser stderr into the USB log.
static int ready(void *unused) {
    (void)unused;
    const char msg[] = "{\"method\":\"WeRead.uiReady\"}";
    if (write(4, msg, sizeof msg) == sizeof msg) start_pipe();
    return 0;
}

__attribute__((constructor)) static void init_session(void) {
    unsetenv("LD_PRELOAD");
    const char msg[] = "{\"method\":\"WeRead.loaded\"}";
    if (g_idle_add(ready, NULL)) (void)write(4, msg, sizeof msg);
}
