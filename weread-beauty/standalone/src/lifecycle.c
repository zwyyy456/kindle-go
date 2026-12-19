// Coordinate KUAL launches. No process is identified by name alone.
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#include "browser.h"
#define LOCK "/tmp/weread-fullscreen.lock"
#define RUN "/tmp/weread-fullscreen"

// Stop has no startup side effects. Request the same orderly shutdown as
// re-entry, then wait for the launcher's cleanup before inspecting leftovers.
static int stop_owned(bool active);
static bool safe_session(void) {
    struct stat st;
    if (lstat(RUN, &st)) return errno == ENOENT;
    return S_ISDIR(st.st_mode) && st.st_uid == geteuid() && !(st.st_mode & 0022);
}

static int claim(bool stopping) {
    bool active = false;
    // The shell owns fd 9 until restoration is complete. Never unlink the
    // lock inode: a second launcher might already have opened it.
    int fd = open(LOCK, O_RDWR | O_CREAT | O_NOFOLLOW, 0600);
    if (fd < 0 || dup2(fd, 9) < 0) return 1;
    if (fd != 9) close(fd);
    for (int i = 0; flock(9, LOCK_EX | LOCK_NB); i++) {
        if (errno != EWOULDBLOCK || i >= 50) {
            fprintf(stderr, "Another launcher still owns the session\n");
            return 1;
        }
        if (!i) fprintf(stderr, "Waiting for previous launcher\n");
        // Explicit stop also works before readiness. A second launch must
        // never interrupt a double tap during startup.
        active = true;
        if (!safe_session()) return 1;
        if (stopping || (!i && !access(RUN "/ready", F_OK))) {
            int request = open(RUN "/reopen", O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
            if (request >= 0) close(request);
        }
        usleep(100000);
    }
    if (!safe_session()) return 1;
    if (stopping) return stop_owned(active);
    execl("/bin/sh", "sh", "./start.sh", "locked", (char *)NULL);
    return 1;
}

struct process {
    int pid, parent;
    unsigned long long born;
};

static FILE *proc(int pid, const char *name) {
    char path[80];
    snprintf(path, sizeof path, "/proc/%d/%s", pid, name);
    return fopen(path, "r");
}

static bool identity(struct process *p) {
    FILE *f = proc(p->pid, "stat");
    if (!f) return false;
    char line[1024];
    char *s = fgets(line, sizeof line, f) ? strrchr(line, ')') : NULL;
    fclose(f);
    if (!s || s[1] != ' ' || !s[2] || s[2] == 'Z') return false;
    char *end;
    s += 3;
    for (int field = 4; field <= 22; field++) {
        unsigned long long n = strtoull(s, &end, 10);
        if (end == s) return false;
        if (field == 4) p->parent = (int)n;
        if (field == 22) p->born = n;
        s = end;
    }
    return true;
}

static bool executable(int pid, const char *file) {
    char path[80];
    struct stat actual, want;
    snprintf(path, sizeof path, "/proc/%d/exe", pid);
    return !stat(path, &actual) && !stat(file, &want) &&
           actual.st_dev == want.st_dev && actual.st_ino == want.st_ino;
}

static bool controller(int pid) {
    return pid > 1 && (executable(pid, "./reader") || executable(pid, "./reader.F5") ||
                       executable(pid, "../reader"));
}

// F4/F5 already loaded our private bridge. A mount can be detached or
// renamed during USB export, so match its path component in proc maps.
static bool companion(int pid) {
    FILE *f = proc(pid, "maps");
    if (!f) return false;
    char line[1024];
    bool found = false;
    while (fgets(line, sizeof line, f)) {
        const char *s = strstr(line, "/weread-standalone/pipe.so");
        if (!s) continue;
        s += strlen("/weread-standalone/pipe.so");
        if (!strcmp(s, "\n") || !strcmp(s, " (deleted)\n")) { found = true; break; }
    }
    fclose(f);
    return found;
}

enum kind { NONE, OWNED, NATIVE, UNKNOWN, READER };
static enum kind classify(struct process *p) {
    if (controller(p->pid)) return identity(p) ? READER : NONE;
    if (!executable(p->pid, STOCK) && !executable(p->pid, BROWSER) &&
        !executable(p->pid, FLAT_BROWSER)) return NONE;
    if (!identity(p)) return NONE;
    FILE *f = proc(p->pid, "cmdline");
    if (!f) return UNKNOWN;
    char args[8192];
    size_t size = fread(args, 1, sizeof args, f);
    fclose(f);
    if (!size || size == sizeof args || args[size-1]) return UNKNOWN;
    bool toolbar = false, offset = false, pipe_arg = false;
    for (const char *s = args; s < args+size; s += strlen(s)+1) {
        // A sandboxed browser also launches renderers and zygotes from
        // this executable. Only the top-level process owns the profile.
        if (!strncmp(s, "--type=", 7)) return NONE;
        if (!strcmp(s, "--remote-debugging-pipe")) pipe_arg = true;
        if (!strcmp(s, "--content-shell-hide-toolbar")) toolbar = true;
        int y;
        char extra;
        if (sscanf(s, "--content-shell-host-window-cord=0,%d%c", &y, &extra) == 1 && y > 0)
            offset = true;
    }
    // A forked worker can inherit a mapping. Only inspect the bridge
    // after excluding every --type= child of the multiprocess browser.
    if (companion(p->pid)) return OWNED;
    // A pipe flag alone is never proof of ownership. The direct browser
    // dies with its controller, so no detached process needs to be adopted.
    if (pipe_arg) return controller(p->parent) ? OWNED : UNKNOWN;
    return toolbar && offset ? NATIVE : UNKNOWN;
}

static int find_process(bool owned_only, struct process *match) {
    DIR *d = opendir("/proc");
    if (!d) return -1;
    struct dirent *ent;
    enum kind kind = NONE;
    while ((ent = readdir(d))) {
        char *end;
        long n = strtol(ent->d_name, &end, 10);
        if (*end || n <= 1 || n == getpid()) continue;
        struct process p = {.pid = (int)n};
        enum kind k = classify(&p);
        if (k == NONE || (owned_only && k != READER && k != OWNED)) continue;
        if (k == READER && kind != NONE) continue;
        if (k != READER && kind != NONE && kind != READER) { kind = UNKNOWN; break; }
        *match = p;
        kind = k;
    }
    closedir(d);
    return kind;
}

static int probe(void) {
    struct process match = {0};
    int kind = find_process(false, &match);
    if (kind < 0) return 1;
    const char *names[] = {"clear", "plugin", "system", "unknown", "controller"};
    printf("%s %d %llu\n", names[kind], match.pid, match.born);
    return 0;
}

static bool same(struct process p, enum kind kind) {
    unsigned long long born = p.born;
    return classify(&p) == kind && p.born == born;
}

static bool gone(struct process p, int ticks) {
    unsigned long long born = p.born;
    for (int i = 0; i < ticks; i++) {
        if (!identity(&p) || p.born != born) return true;
        usleep(50000);
    }
    return !identity(&p) || p.born != born;
}

static int recover(struct process p) {
    unsigned long long born = p.born;
    enum kind k = classify(&p);
    if (p.born != born || (k != OWNED && k != READER)) return 1;
    // Give the old controller the first chance to close its private pipe
    // and reap the browser. Never signal an ordinary system browser.
    if (k == OWNED && controller(p.parent)) {
        struct process owner = {.pid=p.parent};
        if (identity(&owner) && same(p, OWNED) && same(owner, READER)) {
            fprintf(stderr, "Requesting previous controller exit\n");
            kill(owner.pid, SIGTERM);
            if (gone(p, 75)) return 0;
        }
    }
    if (!same(p, k)) return 1;
    fprintf(stderr, "Stopping orphaned plugin %s\n", k == OWNED ? "browser" : "controller");
    if (kill(p.pid, SIGTERM) && errno != ESRCH) return 1;
    if (gone(p, k == READER ? 75 : 30)) return 0;
    if (k != OWNED || !same(p, OWNED)) return 1;
    fprintf(stderr, "Orphaned plugin browser unresponsive\n");
    if (kill(p.pid, SIGKILL) && errno != ESRCH) return 1;
    return gone(p, 20) ? 0 : 1;
}

static int stop_owned(bool active) {
    // Never enter prepare_browser: only the launch path may request that
    // appmgrd unload a background system browser.
    for (int attempt = 0; attempt < 4; attempt++) {
        struct process p = {0};
        int kind = find_process(true, &p);
        if (kind == NONE) {
            if (access(RUN, F_OK)) return errno == ENOENT ? (active ? 0 : 3) : 1;
            execl("/bin/sh", "sh", "./start.sh", "locked", "restore", (char *)NULL);
            return 1;
        }
        if ((kind != OWNED && kind != READER) || recover(p)) return 1;
        active = true;
    }
    return 1;
}

int main(int argc, char **argv) {
    if (argc == 1) return claim(false);
    if (argc == 2 && !strcmp(argv[1], "stop")) return claim(true);
    if (argc == 2 && !strcmp(argv[1], "probe")) return probe();
    struct process p = {0};
    char extra;
    if (argc != 4 || sscanf(argv[2], "%d%c", &p.pid, &extra) != 1 || p.pid <= 1 ||
        sscanf(argv[3], "%llu%c", &p.born, &extra) != 1) return 2;
    if (!strcmp(argv[1], "recover")) return recover(p);
    if (!strcmp(argv[1], "wait")) return gone(p, 230) ? 0 : 1;
    if (!strcmp(argv[1], "native")) return same(p, NATIVE) ? 0 : 1;
    return 2;
}
