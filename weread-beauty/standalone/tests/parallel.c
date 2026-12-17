// Verify the controller's ordering on its two private pipes. Geometry and
// actual repainting are checked separately on the device.
#define main reader_main
#include "reader.c"
#undef main
#include <assert.h>

static void message(const char *json) {
    cJSON *m = cJSON_Parse(json);
    assert(m && handle(m));
    cJSON_Delete(m);
}

static cJSON *command(int fd, const char *expected) {
    char buf[2048];
    size_t n = 0;
    do {
        assert(n < sizeof buf && read(fd, &buf[n], 1) == 1);
    } while (buf[n++]);
    cJSON *m = cJSON_Parse(buf);
    assert(m && !strcmp(str(m, "method"), expected));
    return m;
}

static void empty(int fd) {
    struct pollfd p = {fd, POLLIN, 0};
    assert(poll(&p, 1, 0) == 0);
}

#define BIND(payload_) "{\"sessionId\":\"s\",\"method\":\"Runtime.bindingCalled\",\"params\":{\"name\":\"wbDisplay\",\"executionContextId\":7,\"payload\":\"" payload_ "\"}}"
int main(void) {
    int channel[2], layout[2];
    assert(!pipe(channel) && !socketpair(AF_UNIX, SOCK_STREAM, 0, layout));
    control = layout[0];
    output = channel[1];
    pid_t child = fork();
    assert(child >= 0);
    if (!child) {
        cJSON_Delete(command(channel[0], "Page.enable"));
        cJSON_Delete(command(channel[0], "Runtime.enable"));
        cJSON_Delete(command(channel[0], "Runtime.addBinding"));
        cJSON_Delete(command(channel[0], "Page.addScriptToEvaluateOnNewDocument"));
        unsigned char byte = 0;
        assert(read(layout[1], &byte, 1) == 1 && byte == LAYOUT);
        // The shelf request must have been sent before waiting on X11.
        struct pollfd p = {channel[0], POLLIN, 0};
        assert(poll(&p, 1, 0) == 1);
        cJSON *nav = command(channel[0], "Page.navigate");
        assert(!strcmp(str(FIELD(nav, "params"), "url"), SHELF));
        cJSON_Delete(nav);
        byte = 1;
        assert(write(layout[1], &byte, 1) == 1);
        _exit(0);
    }
    attach = 99;
    message("{\"id\":99,\"result\":{\"sessionId\":\"s\"}}");
    assert(navigate && fitted && !failed);
    char installed[120];
    snprintf(installed, sizeof installed, "{\"sessionId\":\"s\",\"id\":%d,\"result\":{}}", install);
    message(installed);
    int status;
    assert(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status)==0);
    assert(navigate && fitted && !failed);
    context = 7;
    screen_width = 1236;
    screen_height = 1648;
    initial_shelf = true;
    message(BIND("initial:1236x1648"));
    message(BIND("viewport:618x824"));
    message(BIND("load-beauty"));
    empty(channel[0]);
    message(BIND("initial:1236x1432"));
    cJSON_Delete(command(channel[0], "Page.reload"));
    message(BIND("ready"));
    assert(!ready);
    correcting = false;
    message(BIND("viewport:618x716"));
    empty(channel[0]);
    reading = true;
    initial_shelf = false;
    message(BIND("load-beauty"));
    cJSON *m = command(channel[0], "Runtime.evaluate");
    assert(number(FIELD(m, "params"), "contextId") == 7);
    cJSON_Delete(m);
    message(BIND("load-beauty"));
    empty(channel[0]);
    // An acknowledged direction may still be checking the previous document.
    // Subframes leave it alone. Main-frame invalidation cancels it only once.
    for (int i=0; i<2; i++) {
        unsigned char action = i ? PREV : TOUCH_NEXT;
        unsigned char op;
        assert(write(layout[1], "\1\1", 2) == 2);
        assert(display(action));
        assert(read(layout[1], &op, 1) == 1 && op == action);
        message("{\"sessionId\":\"s\",\"method\":\"Page.frameNavigated\",\"params\":{\"frame\":{\"parentId\":\"main\"}}}");
        empty(layout[1]);
        if (i) message("{\"sessionId\":\"s\",\"method\":\"Runtime.executionContextsCleared\"}");
        message("{\"sessionId\":\"s\",\"method\":\"Page.frameNavigated\",\"params\":{\"frame\":{\"id\":\"main\",\"url\":\"" SITE "reader\"}}}");
        assert(read(layout[1], &op, 1) == 1 && op == CANCEL);
        empty(layout[1]);
        empty(layout[0]);
    }
    return 0;
}
