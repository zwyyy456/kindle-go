// The only page connection is a pair of private, NUL-delimited DevTools pipes
// to the system browser we launch. Never attach to an existing session.
#include "cJSON.h"
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define SITE "https://weread.qq.com/wrwebsimplenjlogic/"
#define BROWSER "/usr/bin/chromium/bin/kindle_browser"
#define FIELD cJSON_GetObjectItemCaseSensitive
#define LIMIT (512 * 1024)

static int input, output, seq, targets, attach, install, navigate;
static char session[80], main_frame[80];
static int context;
static int64_t deadline, last_refresh;
static volatile sig_atomic_t stopped;
static bool failed, on_site, reading;

static int64_t now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static void stop(int sig) { (void)sig; stopped = 1; }

static pid_t launch(char **argv) {
    int a[2], b[2];
    if (pipe(a) || pipe(b)) return -1;
    pid_t child = fork();
    if (!child) {
        int r = fcntl(a[0], F_DUPFD, 5), w = fcntl(b[1], F_DUPFD, 5);
        close(a[0]); close(a[1]); close(b[0]); close(b[1]);
        if (r < 0 || w < 0 || dup2(r, 3) < 0 || dup2(w, 4) < 0) _exit(126);
        close(r); close(w);
        // Browser diagnostics can contain private URLs. The USB log only
        // receives controller status, never browser stderr or page data.
        if (!freopen("/dev/null", "w", stderr)) _exit(126);
        // Only this child receives the add-on. Keep the stock chroot and
        // the browser's own switch to the framework user.
        if (chroot("/chroot") || chdir("/") ||
            setenv("LD_PRELOAD", "/mnt/us/weread-standalone/session.so", 1)) _exit(126);
        execv(argv[0], argv);
        _exit(127);
    }
    close(a[0]); close(b[1]);
    input = b[0]; output = a[1];
    return child;
}

static const char *str(cJSON *obj, const char *key) {
    const char *s = cJSON_GetStringValue(FIELD(obj, key));
    return s ? s : "";
}

static int number(cJSON *obj, const char *key) {
    cJSON *value = FIELD(obj, key);
    return cJSON_IsNumber(value) ? value->valueint : 0;
}

static cJSON *param(const char *name, const char *value) {
    cJSON *obj = cJSON_CreateObject();
    cJSON_AddStringToObject(obj, name, value);
    return obj;
}

static int send_command(const char *method, cJSON *params) {
    cJSON *msg = cJSON_CreateObject();
    cJSON_AddNumberToObject(msg, "id", ++seq);
    cJSON_AddStringToObject(msg, "method", method);
    if (session[0]) cJSON_AddStringToObject(msg, "sessionId", session);
    if (params) cJSON_AddItemToObject(msg, "params", params);
    char *json = cJSON_PrintUnformatted(msg);
    cJSON_Delete(msg);
    if (!json) { stopped = failed = true; return -1; }
    size_t left = strlen(json) + 1;
    const char *at = json;
    int64_t end = now_ms() + 4000;
    while (left) {
        struct pollfd fd = {output, POLLOUT, 0};
        if (now_ms() >= end || poll(&fd, 1, 1000) <= 0) break;
        ssize_t n = write(output, at, left > 4096 ? 4096 : left);
        if (n <= 0) break;
        left -= n;
        at += n;
    }
    free(json);
    if (left) stopped = failed = true;
    return seq;
}

static bool setup(const char *id) {
    if (!*id || strlen(id) >= sizeof session) return false;
    strcpy(session, id);
    FILE *f = fopen("page.js", "rb");
    if (!f) return false;
    char *js = malloc(256 * 1024 + 1);
    if (!js) { fclose(f); return false; }
    size_t size = fread(js, 1, 256 * 1024, f);
    bool ok = size && feof(f) && !ferror(f) && !memchr(js, 0, size);
    fclose(f);
    if (ok) {
        js[size] = 0;
        send_command("Page.enable", NULL);
        send_command("Runtime.enable", NULL);
        send_command("Runtime.addBinding", param("name", "wbDisplay"));
        install = send_command("Page.addScriptToEvaluateOnNewDocument", param("source", js));
    }
    free(js);
    return ok;
}

static void refresh(const char *action) {
    int64_t now = now_ms();
    if (now - last_refresh < 250) return;
    last_refresh = now;
    pid_t p = fork();
    if (!p) {
        close(input); close(output);
        unsetenv("LD_LIBRARY_PATH");
        if (!freopen("/dev/null", "w", stderr)) _exit(126);
        execl("/bin/sh", "sh", "./display.sh", action, (char *)NULL);
        _exit(127);
    }
    int status;
    if (p < 0 || waitpid(p, &status, 0) != p || status)
        fprintf(stderr, "System refresh unavailable\n");
}

static bool handle(cJSON *msg) {
    cJSON *result = FIELD(msg, "result"), *params = FIELD(msg, "params");
    const char *method = str(msg, "method");
    int id = number(msg, "id");
    if (FIELD(msg, "error")) {
        fprintf(stderr, "Browser command %d failed\n", id);
        return false;
    }
    if (id && id == targets) {
        cJSON *item;
        cJSON_ArrayForEach(item, FIELD(result, "targetInfos")) {
            if (strcmp(str(item, "type"), "page")) continue;
            cJSON *args = param("targetId", str(item, "targetId"));
            cJSON_AddBoolToObject(args, "flatten", true);
            attach = send_command("Target.attachToTarget", args);
            return true;
        }
        usleep(100000);
        targets = send_command("Target.getTargets", NULL);
        return true;
    }
    if (id && id == attach) return setup(str(result, "sessionId"));
    if (!*session || strcmp(str(msg, "sessionId"), session)) return true;
    if (id && id == install) {
        navigate = send_command("Page.navigate", param("url", SITE "shelf"));
        deadline = now_ms() + 45000;
    }
    if (id && id == navigate && *str(result, "errorText")) return false;
    if (!strcmp(method, "Inspector.targetCrashed")) return false;
    if (!strcmp(method, "Inspector.detached")) stopped = 1;
    if (navigate && !strcmp(method, "Page.frameNavigated")) {
        cJSON *frame = FIELD(params, "frame");
        if (!FIELD(frame, "parentId")) {
            const char *url = str(frame, "url"), *frame_id = str(frame, "id");
            if (strncmp(url, SITE, sizeof SITE - 1) || !*frame_id ||
                strlen(frame_id) >= sizeof main_frame) return false;
            strcpy(main_frame, frame_id);
            context = 0;
            const char *path = url + sizeof SITE - 1;
            reading = !strncmp(path, "reader", 6) && (!path[6] || strchr("/?#", path[6]));
            on_site = true;
            deadline = now_ms() + 45000;
        }
    }
    if (!strcmp(method, "Runtime.executionContextsCleared")) context = 0;
    if (on_site && !strcmp(method, "Runtime.executionContextCreated")) {
        cJSON *ctx = FIELD(params, "context"), *aux = FIELD(ctx, "auxData");
        if (cJSON_IsTrue(FIELD(aux, "isDefault")) && !strcmp(str(aux, "frameId"), main_frame))
            context = number(ctx, "id");
    }
    if (context && !strcmp(method, "Runtime.bindingCalled") &&
        number(params, "executionContextId") == context && !strcmp(str(params, "name"), "wbDisplay")) {
        const char *action = str(params, "payload");
        if (!strcmp(action, "exit")) stopped = 1;
        else if (!strcmp(action, "ready")) {
            deadline = 0;
            fprintf(stderr, "%s ready\n", reading ? "Reader" : "Shelf or login");
        } else if (reading && !deadline) {
            if (!strcmp(action, "next")) refresh("next");
            else if (!strcmp(action, "prev")) refresh("prev");
            else if (!strcmp(action, "full")) refresh("full");
        }
    }
    return true;
}

static bool run(void) {
    char *buf = malloc(LIMIT);
    if (!buf) return false;
    size_t used = 0;
    targets = send_command("Target.getTargets", NULL);
    fprintf(stderr, "Waiting for system browser\n");
    deadline = now_ms() + 16000;
    while (!stopped) {
        if (deadline && now_ms() >= deadline) {
            fprintf(stderr, "%s timeout\n", navigate ? "WeRead page" : "System browser pipe");
            break;
        }
        struct pollfd fd = {input, POLLIN, 0};
        int rc = poll(&fd, 1, 500);
        if (rc < 0 && errno == EINTR) continue;
        if (rc < 0 || used == LIMIT) break;
        if (!rc) continue;
        ssize_t n = read(input, buf + used, LIMIT - used);
        if (n <= 0) break;
        size_t start = 0, end = used + n;
        char *term;
        while ((term = memchr(buf + used, 0, end - used))) {
            cJSON *msg = cJSON_ParseWithLengthOpts(buf + start, term - buf - start + 1, NULL, 1);
            bool ok = msg && handle(msg);
            cJSON_Delete(msg);
            if (!ok) { free(buf); return false; }
            start = used = term - buf + 1;
        }
        if (start) memmove(buf, buf + start, end - start);
        used = end - start;
    }
    free(buf);
    return stopped && !failed;
}

int main(int argc, char **argv) {
    if (argc < 2 || strcmp(argv[1], BROWSER)) return 2;
    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, stop); signal(SIGTERM, stop); signal(SIGHUP, stop);
    pid_t child = launch(argv + 1);
    if (child <= 0) return 1;
    bool ok = run();
    if (*session && !failed) {
        *session = 0;
        send_command("Browser.close", NULL);
    }
    close(input); close(output);
    for (int i = 0; i <= 60; i++) {
        pid_t rc = waitpid(child, NULL, WNOHANG);
        if (rc == child || (rc < 0 && errno == ECHILD)) break;
        if (i == 30) kill(child, SIGTERM);
        if (i == 60) { kill(child, SIGKILL); waitpid(child, NULL, 0); break; }
        usleep(50000);
    }
    fprintf(stderr, "%s\n", ok ? "Session closed" : "System browser session ended before exit");
    return ok ? 0 : 1;
}
