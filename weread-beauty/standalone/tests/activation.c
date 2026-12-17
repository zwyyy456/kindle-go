// Model the firmware's load barrier. Only the desktop test browser accepts
// the command-line switch, in place of the Kindle's shared library API.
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
    assert(argc >= 3 && idle);
    browser = argv + 1;
    for (int i = 0; i < 300 && access("activated", F_OK); ++i) usleep(10000);
    assert(!access("activated", F_OK));
    idle(NULL);
    return 1;
}
