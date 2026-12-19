// The only page connection is a pair of private, NUL-delimited DevTools pipes
// to the system browser we launch. Never attach to an existing session.
#include "cJSON.h"
#include "display.h"
#include <sys/socket.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/prctl.h>
#include <grp.h>
#include <pwd.h>
#endif

#define SITE "https://weread.qq.com/wrwebsimplenjlogic/"
#define SHELF SITE "shelf"
#include "browser.h"
#define FIELD cJSON_GetObjectItemCaseSensitive
#define LIMIT (512 * 1024)

static int input, output, seq, targets, attach, install, navigate;
static int beauty, beauty_context;
static unsigned screen_width, screen_height;
static bool fitted, initial_shelf, corrected, correcting;
static int create_page;
static pid_t window_pid;
static int control = -1;
static bool pipe_ready;
static int64_t first_reply;
static char session[80], page_target[80], main_frame[80];
static int context;
static int64_t deadline, last_refresh;
static int64_t retry_at;
static bool retried, waiting_navigation;
static char shelf_loader[80];
static volatile sig_atomic_t stopped;
static bool failed, on_site, reading;
static bool mtk;
static const char *imx;
static const char *display_binding = "wbDisplay";
static bool window_enabled;
static bool ready, exit_home;
#define RUN "/tmp/weread-fullscreen"
static unsigned turn;
static bool may_be_sampling;
static int ack;
static int64_t turn_deadline;

static int64_t now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

// Same clock as /proc/uptime in the KUAL launcher and X11 helper.
static void stamp(const char *label) {
    struct timespec t;
#ifdef CLOCK_BOOTTIME
    if (clock_gettime(CLOCK_BOOTTIME, &t) != 0) return;
#else
    if (clock_gettime(CLOCK_MONOTONIC, &t) != 0) return;
#endif
    fprintf(stderr, "Time %lld.%03ld %s\n", (long long)t.tv_sec, t.tv_nsec / 1000000L, label);
}

// A page binding is untrusted. Accept one bounded number per known milestone
// per document. Do not write arbitrary strings, URLs or book data to USB.
static unsigned reported_metrics;
static void page_metric(const char *payload) {
    static const char *const labels[] = {
        "requestStart", "responseStart", "responseEnd", "domContentLoaded",
        "load", "firstPaint", "firstContentfulPaint", "coverVisible", "textVisible",
        "dnsDuration", "connectDuration", "domInteractive"
    };
    for (unsigned i = 0; i < sizeof labels / sizeof labels[0]; i++) {
        size_t n = strlen(labels[i]);
        if (strncmp(payload, labels[i], n) || payload[n] != ':') continue;
        const char *digits = payload + n + 1;
        if (!*digits || strlen(digits) > 6 || strspn(digits, "0123456789") != strlen(digits)) return;
        if (reported_metrics & (1u << i)) return;
        reported_metrics |= 1u << i;
        fprintf(stderr, "Web %s %s +%lums\n", reading ? "reader" : "shelf/login",
                labels[i], strtoul(digits, NULL, 10));
        return;
    }
}

static void stop(int sig) { (void)sig; stopped = 1; }

// The direct launcher normally re-execs itself as framework via su. Change
// identity only in the browser child so the controller keeps its X11 helper
// and private pipe descriptors. Use the firmware's group database.
static bool enter_framework(void) {
#ifdef __linux__
    struct passwd *pw = getpwnam("framework");
    if (!pw || !pw->pw_uid || !pw->pw_gid || pw->pw_dir[0] != '/') return false;
    if (initgroups(pw->pw_name, pw->pw_gid) || setgid(pw->pw_gid) || setuid(pw->pw_uid) ||
        geteuid() != pw->pw_uid || getegid() != pw->pw_gid) return false;
    if (chdir(pw->pw_dir) || setenv("HOME", pw->pw_dir, 1) ||
        setenv("USER", pw->pw_name, 1) || setenv("LOGNAME", pw->pw_name, 1) ||
        setenv("SHELL", pw->pw_shell, 1)) return false;
    unsetenv("LD_PRELOAD");
    return true;
#else
    return false;
#endif
}

static pid_t launch(char **argv, bool framework, bool native_pipe) {
    int a[2], b[2];
    if (pipe(a) || pipe(b)) return -1;
    pid_t owner = getpid();
    pid_t child = fork();
    if (!child) {
        if (framework && !enter_framework()) {
            fprintf(stderr, "Cannot enter framework account\n");
            _exit(126);
        }
#ifdef __linux__
        // Changing UID/GID clears PDEATHSIG. Arm it after the final change.
        signal(SIGTERM, SIG_DFL);
        if (prctl(PR_SET_PDEATHSIG, SIGTERM, 0, 0, 0) || getppid() != owner) _exit(126);
#else
        (void)owner;
#endif
        int r = fcntl(a[0], F_DUPFD, 5), w = fcntl(b[1], F_DUPFD, 5);
        close(a[0]); close(a[1]); close(b[0]); close(b[1]);
        if (r < 0 || w < 0 || dup2(r, 3) < 0 || dup2(w, 4) < 0) _exit(126);
        close(r); close(w);
        // Open /dev/null before changing the filesystem root. Never log URLs.
        if (!freopen("/dev/null", "w", stderr)) _exit(126);
        if (!framework) {
            if (chroot("/chroot") || chdir("/")) _exit(126);
        }
        if (!native_pipe) {
            if (access(BRIDGE, R_OK)) _exit(126);
            if (setenv("LD_PRELOAD", BRIDGE, 1)) _exit(126);
        }
        const char *config = getenv("WB_FONT_CONFIG");
        if (config && !access(config, R_OK)) setenv("FONTCONFIG_FILE", config, 1);
        unsetenv("WB_FONT_FAMILIES");
        unsetenv("WB_FONT_CONFIG");
        execv(argv[0], argv);
        _exit(127);
    }
    close(a[0]); close(b[1]);
    input = b[0]; output = a[1];
    return child;
}

// Only activate the browser we just launched. A native pipe can answer
// before the load barrier. appmgrd start could spawn another instance.
static bool load_browser(void) {
    char instance[80];
    snprintf(instance, sizeof instance, "weread-%ld:app://com.lab126.browser", (long)getpid());
    int64_t end = now_ms() + 6000;
    while (!stopped && now_ms() < end) {
        struct pollfd fd = {input, POLLIN, 0};
        if (poll(&fd, 1, 40) < 0 || (fd.revents & (POLLERR | POLLHUP))) return false;
        if (fd.revents & POLLIN) return true; // already activated
        pid_t p = fork();
        if (!p) {
            close(input); close(output);
            unsetenv("LD_LIBRARY_PATH");
            if (!freopen("/dev/null", "w", stderr)) _exit(126);
            execlp("lipc-set-prop", "lipc-set-prop", "-s", "com.lab126.browser",
                   "load", instance, (char *)NULL);
            _exit(127);
        }
        if (p < 0) return false;
        int status;
        pid_t rc;
        while ((rc = waitpid(p, &status, WNOHANG)) == 0) {
            if (stopped || now_ms() >= end) {
                kill(p, SIGKILL);
                while (waitpid(p, NULL, 0) < 0 && errno == EINTR) {}
                return false;
            }
            usleep(10000);
        }
        if (rc < 0 || !WIFEXITED(status) || WEXITSTATUS(status) == 126 || WEXITSTATUS(status) == 127) return false;
        if (!WEXITSTATUS(status)) {
            stamp("Browser load accepted");
            return true;
        }
        // Both entry paths can reach us before the LIPC service registers.
    }
    return false;
}

// Window placement is best effort. Never let X11 stall the browser pipe.
static void start_window(void) {
    int sockets[2];
    if (socketpair(AF_UNIX, SOCK_STREAM, 0, sockets)) return;
    window_pid = fork();
    if (!window_pid) {
        close(input); close(output);
        close(sockets[0]);
        if (dup2(sockets[1], 3) < 0) _exit(126);
        if (sockets[1] != 3) close(sockets[1]);
        unsetenv("LD_LIBRARY_PATH");
        if (mtk) setenv("WB_MTK_STEPS", "12", 1);
        if (imx) setenv("WB_IMX", imx, 1);
        execl("./window", "window", (char *)NULL);
        _exit(127);
    }
    close(sockets[1]);
    if (window_pid > 0) control = sockets[0];
    else close(sockets[0]);
    if (window_pid < 0) fprintf(stderr, "Fullscreen helper failed to start\n");
}

static void reap_window(bool closing) {
    if (window_pid <= 0) return;
    if (closing) kill(window_pid, SIGKILL);
    int status;
    pid_t rc;
    do { rc = waitpid(window_pid, &status, closing ? 0 : WNOHANG); } while (rc < 0 && errno == EINTR);
    if (!rc) return;
    window_pid = 0;
    if (control >= 0) close(control);
    control = -1;
    if (closing) return;
    if (rc < 0) fprintf(stderr, "Window wait failed (%d)\n", errno);
    else if (WIFSIGNALED(status)) fprintf(stderr, "Window signal %d\n", WTERMSIG(status));
    else fprintf(stderr, "Fullscreen helper exit %d\n", WEXITSTATUS(status));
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

static bool load_script(const char *path, bool typesetting) {
    FILE *f = fopen(path, "rb");
    if (!f) return false;
    // Only send the bounded list to the book context, encoded as data.
    const char *families = typesetting ? getenv("WB_FONT_FAMILIES") : NULL;
    char *quoted = NULL;
    if (families && *families && strlen(families) <= 64 * 160) {
        cJSON *names = cJSON_CreateString(families);
        if (names) quoted = cJSON_PrintUnformatted(names);
        cJSON_Delete(names);
    }
    size_t extra = quoted ? strlen(quoted) + 48 : 0;
    char *js = malloc(extra + 256 * 1024 + 1);
    size_t prefix = 0;
    if (js && quoted) prefix = snprintf(js, extra, "window.__WB_FONT_FAMILIES__=%s;\n", quoted);
    free(quoted);
    if (!js) { fclose(f); return false; }
    size_t size = fread(js + prefix, 1, 256 * 1024, f);
    bool ok = size && feof(f) && !ferror(f) && !memchr(js + prefix, 0, size);
    fclose(f);
    if (ok) {
        js[prefix + size] = 0;
        if (typesetting) {
            cJSON *args = param("expression", js);
            cJSON_AddNumberToObject(args, "contextId", context);
            beauty_context = context;
            beauty = send_command("Runtime.evaluate", args);
            stamp("Typesetting script sent");
        } else {
            install = send_command("Page.addScriptToEvaluateOnNewDocument", param("source", js));
        }
    }
    free(js);
    return ok;
}

static bool setup(const char *id) {
    if (!*id || strlen(id) >= sizeof session) return false;
    strcpy(session, id);
    send_command("Page.enable", NULL);
    send_command("Runtime.enable", NULL);
    send_command("Runtime.addBinding", param("name", display_binding));
    if (mtk || imx) send_command("Runtime.addBinding", param("name", "wbTurn"));
    return load_script("page.js", false);
}

static bool display(unsigned char action) {
    if (control < 0) return false;
    struct pollfd fd = {control, POLLIN, 0};
    unsigned char ok;
    int timeout = action == LAYOUT ? 1500 :
                  action == RESTORE_HOME ? 1500 : action == RESTORE ? 750 : 250;
    if (write(control, &action, 1) == 1 && poll(&fd, 1, timeout) > 0 &&
        read(control, &ok, 1) == 1) {
        // The helper acknowledges a direction before checking the new pixels.
        // Any subsequent command interrupts that check, including RESTORE.
        may_be_sampling = ok == 1 && (action == TOUCH_NEXT || action == TOUCH_PREV ||
                                      action == NEXT || action == PREV);
        return ok == 1;
    }
    // Discard a stalled connection. A late reply cannot arm another turn.
    fprintf(stderr, "Display helper timeout or disconnect\n");
    reap_window(false);
    reap_window(true);
    return false;
}

static void finish_turn(unsigned char action) {
    static bool reported;
    if (!turn) return;
    turn = 0;
    if (now_ms() >= turn_deadline) action = CANCEL;
    bool ok = display(action);
    if (!ok) fprintf(stderr, "Display signal unavailable\n");
    if (ok && !reported && action != CANCEL) {
        fprintf(stderr, "%s swipe accepted (after page change)\n", imx ? imx : "MTK");
        reported = true;
    }
}

static void cancel_document_turn(void) {
    if (turn) finish_turn(CANCEL);
    else if (may_be_sampling) display(CANCEL);
}

// Only the current main frame can finish its own outstanding turn. The
// page supplies a short numeric correlation ID, never an LIPC command.
static void turn_message(const char *payload) {
    if (!strcmp(payload, "touch-next") || !strcmp(payload, "touch-prev")) {
        static bool reported;
        int64_t now = now_ms();
        if (turn || ack || now - last_refresh < 250) return;
        last_refresh = now;
        if (!display(!strcmp(payload, "touch-next") ? TOUCH_NEXT : TOUCH_PREV)) {
            fprintf(stderr, "Touch swipe unavailable\n");
        } else if (!reported) {
            fprintf(stderr, "%s swipe accepted (touch release)\n", imx ? imx : "MTK");
            reported = true;
        }
        return;
    }
    const char *digits = strchr(payload, ':');
    if (!digits) return;
    digits++;
    if (!*digits || strlen(digits) > 8 ||
        strspn(digits, "0123456789") != strlen(digits)) return;
    unsigned token = (unsigned)strtoul(digits, NULL, 10);
    if (!token) return;
    if (!strncmp(payload, "begin:", 6)) {
        int64_t now = now_ms();
        if (turn || ack) return;
        bool armed = false;
        if (now - last_refresh >= 250) {
            last_refresh = now;
            armed = display(BEGIN);
            if (!armed) fprintf(stderr, "Swipe skipped: display busy or unavailable\n");
        }
        if (armed) {
            turn = token;
            turn_deadline = now + 550;
        }
        char expression[96];
        snprintf(expression, sizeof expression, "window.__WB_PAPERWHITE__.armed(%u,%s)",
                 token, armed ? "true" : "false");
        cJSON *args = param("expression", expression);
        cJSON_AddNumberToObject(args, "contextId", context);
        ack = send_command("Runtime.evaluate", args);
    } else if (token == turn) {
        if (!strncmp(payload, "next:", 5)) finish_turn(NEXT);
        else if (!strncmp(payload, "prev:", 5)) finish_turn(PREV);
        else if (!strncmp(payload, "cancel:", 7)) finish_turn(CANCEL);
    }
}

static void open_shelf(void) {
    stamp(retried ? "Retrying WeRead navigation" : "Opening WeRead");
    waiting_navigation = true;
    shelf_loader[0] = 0;
    navigate = send_command("Page.navigate", param("url", SHELF));
}

static void start_shelf(void) {
    // Navigation runs in Chromium while the separate X client resizes the
    // browser. No intercepted traffic and no wait for a network response.
    open_shelf();
    if (control >= 0) {
        stamp("Fullscreen layout requested");
        int64_t until = now_ms() + 2000;
        while (control >= 0 && !stopped && now_ms() < until) {
            if (display(LAYOUT)) { fitted = true; break; }
            if (control < 0) break;
            usleep(30000);
            reap_window(false);
        }
        stamp(fitted ? "Fullscreen layout confirmed" : "Fullscreen layout unconfirmed");
    }
    deadline = now_ms() + 45000;
}

static bool handle(cJSON *msg) {
    cJSON *result = FIELD(msg, "result"), *params = FIELD(msg, "params");
    const char *method = str(msg, "method");
    int id = number(msg, "id");
    static bool loaded;
    if (!pipe_ready && !loaded && !strcmp(method, "WeRead.loaded")) {
        loaded = true;
        stamp("Browser companion loaded");
        if (!load_browser()) {
            fprintf(stderr, "Browser load unavailable\n");
            return false;
        }
        deadline = now_ms() + 12000;
        return true;
    }
    if (!pipe_ready && !strcmp(method, "WeRead.uiReady")) {
        stamp("Browser UI loop ready");
        return true;
    }
    if (id && id == ack) {
        ack = 0;
        if (FIELD(msg, "error") || FIELD(result, "exceptionDetails")) finish_turn(CANCEL);
        return true;
    }
    if (id && id == create_page) {
        // Some embedders do not support creating a tab. Continue discovery
        // for a page created by the firmware itself in that case.
        fprintf(stderr, "Initial blank page %s\n", FIELD(msg, "error") ? "unavailable" : "requested");
        targets = send_command("Target.getTargets", NULL);
        return true;
    }
    if (id && id == beauty && !strcmp(str(msg, "sessionId"), session)) {
        beauty = 0;
        if (FIELD(msg, "error") || FIELD(result, "exceptionDetails"))
            fprintf(stderr, "Typesetting context ended or script failed\n");
        else stamp("Typesetting script evaluated");
        return true;
    }
    if (FIELD(msg, "error")) {
        fprintf(stderr, "Browser command %d failed\n", id);
        return false;
    }
    if (id && id == targets) {
        if (!pipe_ready) {
            pipe_ready = true;
            first_reply = now_ms();
            deadline = first_reply + 16000;
            stamp("System browser pipe connected");
        }
        cJSON *item;
        cJSON_ArrayForEach(item, FIELD(result, "targetInfos")) {
            if (strcmp(str(item, "type"), "page")) continue;
            const char *id = str(item, "targetId");
            if (!*id || strlen(id) >= sizeof page_target) return false;
            strcpy(page_target, id);
            cJSON *args = param("targetId", page_target);
            cJSON_AddBoolToObject(args, "flatten", true);
            attach = send_command("Target.attachToTarget", args);
            fprintf(stderr, "Attaching to browser page\n");
            return true;
        }
        // A directly started browser can be alive without an initial tab.
        // Give the stock UI a chance to open one before requesting a blank page.
        if (!create_page && now_ms() - first_reply >= 1500) {
            fprintf(stderr, "Browser has no page, requesting about:blank\n");
            create_page = send_command("Target.createTarget", param("url", "about:blank"));
            return true;
        }
        usleep(100000);
        targets = send_command("Target.getTargets", NULL);
        return true;
    }
    if (id && id == attach) {
        stamp("System browser connected");
        if (window_enabled) start_window();
        if (!setup(str(result, "sessionId"))) return false;
        // Keep registration ahead of navigation on the same private pipe.
        // Waiting for its reply here also waits for the stock start page.
        if (!stopped) start_shelf();
        return true;
    }
    if (!*session || strcmp(str(msg, "sessionId"), session)) return true;
    if (id && id == install) {
        stamp("Reader script installed");
        return true;
    }
    if (id && id == navigate) {
        waiting_navigation = false;
        const char *loader = str(result, "loaderId");
        if (strlen(loader) >= sizeof shelf_loader) return false;
        strcpy(shelf_loader, loader);
        stamp("Shelf navigation reply");
    }
    if (id && id == navigate && *str(result, "errorText")) {
        const char *error = str(result, "errorText");
        // An overlapping navigation may replace the shelf request before
        // the login page commits. Never re-open a committed page.
        if (!strcmp(error, "net::ERR_ABORTED")) {
            if (on_site) return true;
            if (!retried) {
                retry_at = now_ms() + 2000;
                fprintf(stderr, "Initial navigation interrupted\n");
                return true;
            }
        }
        if (!strncmp(error, "net::ERR_", 9) && strlen(error) < 80 &&
            strspn(error + 9, "ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789") == strlen(error + 9))
            fprintf(stderr, "Navigation failed: %s\n", error);
        else fprintf(stderr, "Navigation failed\n");
        return false;
    }
    if (!strcmp(method, "Inspector.targetCrashed")) {
        fprintf(stderr, "Browser page crashed\n");
        return false;
    }
    if (!strcmp(method, "Inspector.detached")) stopped = 1;
    if (navigate && !strcmp(method, "Page.frameNavigated")) {
        cJSON *frame = FIELD(params, "frame");
        if (!FIELD(frame, "parentId")) {
            cancel_document_turn();
            const char *url = str(frame, "url"), *frame_id = str(frame, "id");
            if (strncmp(url, SITE, sizeof SITE - 1)) {
                // Layout can block the pipe while the stock startup document
                // commits. Until the shelf commits, ignore those queued events.
                // Never grant them a context or follow an off-site redirect.
                const char *loader = str(frame, "loaderId");
                if (!on_site && (waiting_navigation || retry_at ||
                    (*shelf_loader && *loader && strcmp(loader, shelf_loader)))) {
                    stamp(!strcmp(url, "about:blank") ? "Startup blank document ignored" :
                          !strncmp(url, "chrome-error:", 13) ? "Startup error document ignored" :
                          "Unrelated startup document ignored");
                    return true;
                }
                fprintf(stderr, "Page outside WeRead ink site\n");
                return false;
            }
            if (!*frame_id || strlen(frame_id) >= sizeof main_frame) return false;
            strcpy(main_frame, frame_id);
            context = 0;
            const char *path = url + sizeof SITE - 1;
            reading = !strncmp(path, "reader", 6) && (!path[6] || strchr("/?#", path[6]));
            reported_metrics = 0;
            initial_shelf = !ready && !strcmp(url, SHELF);
            correcting = false;
            beauty_context = 0;
            stamp(reading ? "Reader document committed" : "Shelf/login document committed");
            on_site = true;
            retry_at = 0;
            deadline = now_ms() + 45000;
        }
    }
    if (!strcmp(method, "Runtime.executionContextsCleared")) {
        cancel_document_turn();
        context = 0;
    }
    if (on_site && !strcmp(method, "Runtime.executionContextCreated")) {
        cJSON *ctx = FIELD(params, "context"), *aux = FIELD(ctx, "auxData");
        if (cJSON_IsTrue(FIELD(aux, "isDefault")) && !strcmp(str(aux, "frameId"), main_frame))
            context = number(ctx, "id");
    }
    if (context && !strcmp(method, "Runtime.bindingCalled") &&
        number(params, "executionContextId") == context) {
        const char *action = str(params, "payload");
        if ((mtk || imx) && reading && !deadline && !strcmp(str(params, "name"), "wbTurn")) {
            turn_message(action);
            return true;
        }
        if (strcmp(str(params, "name"), display_binding)) return true;
        if (correcting) return true;
        if (reading && !strcmp(action, "load-beauty") && context != beauty_context) {
            if (!load_script("beauty.js", true)) fprintf(stderr, "Typesetting script unavailable\n");
        } else if (!strncmp(action, "perf:", 5)) {
            page_metric(action + 5);
        } else if (!strncmp(action, "viewport:", 9) || !strncmp(action, "initial:", 8)) {
            bool initial = action[0] == 'i';
            unsigned w, h;
            char extra;
            if (sscanf(action + (initial ? 8 : 9), "%4ux%4u%c", &w, &h, &extra) == 2 && w && h) {
                fprintf(stderr, "%s viewport %ux%u CSS px\n", initial ? "Initial" : "Page", w, h);
                // Before viewport metadata the browser may report physical
                // pixels. Compare ratios, never raw CSS and panel sizes.
                if (initial_shelf && !ready && !corrected && fitted && screen_width &&
                    screen_height && (long long)h * screen_width * 100 <
                                     (long long)w * screen_height * 97) {
                    corrected = correcting = true;
                    stamp("Short first shelf viewport, reloading once after fullscreen");
                    send_command("Page.reload", NULL);
                }
            }
        } else if (!strcmp(action, "exit")) {
            stamp("Exit requested from page");
            exit_home = true;
            stopped = 1;
        }
        else if (reading && !strcmp(action, "reader-script")) {
            fprintf(stderr, "Reader script started\n");
        } else if (reading && !strcmp(action, "layout-error")) {
            fprintf(stderr, "Layout button unavailable\n");
        } else if (!strcmp(action, "ready")) {
            if (!ready) {
                ready = true;
#ifdef __linux__
                int fd = open(RUN "/ready", O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
                if (fd >= 0) close(fd);
                else fprintf(stderr, "Ready marker unavailable\n");
#endif
            }
            stamp(reading ? "Reader controls ready" : "Shelf/login script ready");
            deadline = 0;
            if (reading) fprintf(stderr, "Layout button mounted\n");
            fprintf(stderr, "%s ready\n", reading ? "Reader" : "Shelf or login");
        } else if (reading && !deadline && !strcmp(action, "full")) {
            finish_turn(CANCEL);
            if (now_ms() - last_refresh >= 250) {
                last_refresh = now_ms();
                if (!display(FULL)) fprintf(stderr, "Full refresh unavailable\n");
            }
        }
    }
    return true;
}

static bool run(bool native_pipe) {
    // The native pipe has no companion to emit WeRead.loaded.
    if (native_pipe && !load_browser()) {
        fprintf(stderr, "Native browser load unavailable\n");
        return false;
    }
    char *buf = malloc(LIMIT);
    if (!buf) return false;
    size_t used = 0;
    targets = send_command("Target.getTargets", NULL);
    fprintf(stderr, "Waiting for system browser\n");
    deadline = now_ms() + 12000;
    while (!stopped) {
        reap_window(false);
#ifdef __linux__
        if (!access(RUN "/reopen", F_OK)) {
            stamp("KUAL requested reader shutdown");
            stopped = 1;
            break;
        }
#endif
        if (turn && now_ms() >= turn_deadline) finish_turn(CANCEL);
        if (retry_at && now_ms() >= retry_at) {
            retry_at = 0;
            retried = true;
            open_shelf();
        }
        if (deadline && now_ms() >= deadline) {
            const char *stage = !pipe_ready ? "System browser pipe" : !attach ? "Browser page discovery" :
                                !*session ? "Browser page attachment" : !navigate ? "Reader script" : "WeRead page";
            fprintf(stderr, "%s timeout\n", stage);
            int pending;
            if (!pipe_ready && ioctl(output, FIONREAD, &pending) == 0)
                fprintf(stderr, "Initial request %s\n", pending ? "still queued" : "consumed");
            break;
        }
        struct pollfd fd = {input, POLLIN, 0};
        int rc = poll(&fd, 1, turn ? 25 : 500);
        if (rc < 0 && errno == EINTR) continue;
        if (rc < 0 || used == LIMIT) break;
        if (!rc) continue;
        ssize_t n = read(input, buf + used, LIMIT - used);
        if (n <= 0) { fprintf(stderr, "System browser pipe closed\n"); break; }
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
    const char *mode = getenv("WB_CHROMIUM_MODE"), *channel = getenv("WB_CHROMIUM_PIPE");
    if (!mode || !channel) return 2;
    bool framework = !strcmp(mode, "framework"), native_pipe = !strcmp(channel, "native");
    if ((!framework && strcmp(mode, "chroot")) || (!native_pipe && strcmp(channel, "bridge"))) return 2;
    if (argc < 2 || (strcmp(argv[1], BROWSER) && !(framework && !strcmp(argv[1], FLAT_BROWSER)))) return 2;
    unsetenv("WB_CHROMIUM_MODE");
    unsetenv("WB_CHROMIUM_PIPE");
    unsetenv("WB_CHROMIUM_PATH");
    for (int i = 2; i < argc; i++) {
        unsigned w, h;
        char extra;
        if (sscanf(argv[i], "--content-shell-host-window-size=%4ux%4u%c", &w, &h, &extra) == 2) {
            screen_width = w;
            screen_height = h;
        }
    }
    window_enabled = !getenv("WB_NO_WINDOW");
    unsetenv("WB_NO_WINDOW");
    const char *steps = getenv("WB_MTK_STEPS");
    mtk = window_enabled && steps && !strcmp(steps, "12");
    unsetenv("WB_MTK_STEPS");
    const char *board = getenv("WB_IMX");
    if (window_enabled && !mtk && board) {
        if (!strcmp(board, "rex")) imx = "rex";
        if (!strcmp(board, "zelda")) imx = "zelda";
    }
    unsetenv("WB_IMX");
    if (getenv("WB_KO3")) display_binding = "wbOasisDisplay";
    unsetenv("WB_KO3");
    fprintf(stderr, "Display binding=%s animation=%s\n", display_binding, mtk ? "WIPE" : imx ? imx : "off");
    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, stop); signal(SIGTERM, stop); signal(SIGHUP, stop);
#ifdef __linux__
    pid_t launcher = getppid();
    if (launcher == 1 || prctl(PR_SET_PDEATHSIG, SIGTERM, 0, 0, 0) || getppid() != launcher) return 1;
#endif
    int64_t started = now_ms();
    pid_t child = launch(argv + 1, framework, native_pipe);
    if (child <= 0) return 1;
    fprintf(stderr, "Plugin browser started pid=%ld\n", (long)child);
    bool ok = run(native_pipe);
    finish_turn(CANCEL);
    // USB export can detach /mnt/us during the browser's close grace
    // period. Let the resident X client undo fullscreen while still alive.
    if (control >= 0) {
        stamp("Restoring Kindle UI before browser close");
        stamp(display(exit_home ? RESTORE_HOME : RESTORE) ?
              "Kindle UI restored" : "Launcher recovery required");
    }
    reap_window(true);
    bool closing_page = pipe_ready && !failed && *session && *page_target;
    // Both close methods belong to the browser connection. Use only
    // the target we attached to, even after a navigation or reload.
    *session = 0;
    if (closing_page) {
        stamp("Requesting Target.closeTarget");
        send_command("Target.closeTarget", param("targetId", page_target));
    }
    // Leave the reply pipe open while Chromium shuts down and flushes its
    // profile. Only signal our unreaped child if it misses the deadline.
    int flags = fcntl(input, F_GETFL);
    bool drain = flags >= 0 && !fcntl(input, F_SETFL, flags | O_NONBLOCK);
    bool reaped = false;
    for (int i = 0; i <= 60; i++) {
        char pending[4096];
        if (drain) for (int n = 0; n < 16 && read(input, pending, sizeof pending) > 0; n++) {}
        int status;
        if (i == 60) {
            stamp("Browser exit timeout, sending KILL");
            kill(child, SIGKILL);
        }
        pid_t rc;
        do { rc = waitpid(child, &status, i == 60 ? 0 : WNOHANG); } while (rc < 0 && errno == EINTR);
        if (rc < 0) break;
        if (rc == child) {
            reaped = true;
            if (WIFSIGNALED(status) || WIFEXITED(status))
                fprintf(stderr, "Browser %s %d at %lldms%s\n",
                        WIFSIGNALED(status) ? "signal" : "exit",
                        WIFSIGNALED(status) ? WTERMSIG(status) : WEXITSTATUS(status),
                        (long long)(now_ms() - started), i > 30 ? " (controller cleanup)" : "");
            break;
        }
        // Some shells leave the browser alive after the last page closes.
        // Share the existing grace period before TERM with the fallback.
        if (i == (closing_page ? 15 : 0) && pipe_ready && !failed) {
            stamp("Requesting Browser.close");
            send_command("Browser.close", NULL);
        }
        if (i == 30) {
            stamp("Browser still running, sending TERM");
            kill(child, SIGTERM);
        }
        usleep(50000);
    }
    close(input); close(output);
    if (!reaped) { fprintf(stderr, "Browser reap failed\n"); ok = false; }
    else stamp("Browser reaped");
    fprintf(stderr, "%s\n", ok ? "Session closed" : "System browser session ended before exit");
    return ok ? 0 : 1;
}
