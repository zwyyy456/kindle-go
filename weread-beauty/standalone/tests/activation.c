// Model both firmware load barriers. Only the chroot build links pipe.c.
#include <assert.h>
#include <unistd.h>

static int (*idle)(void *);
static char **browser;

unsigned g_idle_add(int (*callback)(void *), void *data) {
    assert(!data && !idle);
    idle = callback;
    return 1;
}

void start_pipe(void)
    __asm__("_ZN7content17DevToolsAgentHost31StartRemoteDebuggingPipeHandlerEv");
void start_pipe(void) {
    execv(browser[0], browser);
    _exit(127);
}

int main(int argc, char **argv) {
    assert(argc >= 3);
    browser = argv + 1;
    for (int i = 0; i < 300 && access("activated", F_OK); ++i) usleep(10000);
    assert(!access("activated", F_OK));
    if (idle) idle(NULL);
    else start_pipe();
    return 1;
}
