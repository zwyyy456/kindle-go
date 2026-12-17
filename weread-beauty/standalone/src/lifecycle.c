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

#define BROWSER "/usr/bin/chromium/bin/kindle_browser"
#define STOCK "/chroot" BROWSER
#define LOCK "/tmp/weread-fullscreen.lock"
#define RUN "/tmp/weread-fullscreen"

static int claim(void) {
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
        // A second KUAL invocation after readiness asks the living reader
        // to finish normally. Never interrupt a double tap during startup.
        if (!i && !access(RUN "/ready", F_OK)) {
            int request = open(RUN "/reopen", O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
            if (request >= 0) close(request);
        }
        usleep(100000);
    }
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
    if (!executable(p->pid, STOCK) || !identity(p)) return NONE;
    if (companion(p->pid)) return OWNED;
    FILE *f = proc(p->pid, "cmdline");
    if (!f) return UNKNOWN;
    char args[8192];
    size_t size = fread(args, 1, sizeof args, f);
    fclose(f);
    if (!size || size == sizeof args || args[size-1]) return UNKNOWN;
    bool toolbar = false, offset = false;
    for (const char *s = args; s < args+size; s += strlen(s)+1) {
        if (!strcmp(s, "--content-shell-hide-toolbar")) toolbar = true;
        int y;
        char extra;
        if (sscanf(s, "--content-shell-host-window-cord=0,%d%c", &y, &extra) == 1 && y > 0)
            offset = true;
    }
    return toolbar && offset ? NATIVE : UNKNOWN;
}

static int probe(void) {
    DIR *d = opendir("/proc");
    if (!d) return 1;
    struct dirent *ent;
    struct process match = {0};
    enum kind kind = NONE;
    while ((ent = readdir(d))) {
        char *end;
        long n = strtol(ent->d_name, &end, 10);
        if (*end || n <= 1 || n == getpid()) continue;
        struct process p = {.pid = (int)n};
        enum kind k = classify(&p);
        if (k == NONE) continue;
        if (k == READER && kind != NONE) continue;
        if (k != READER && kind != NONE && kind != READER) { kind = UNKNOWN; break; }
        match = p;
        kind = k;
    }
    closedir(d);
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

int main(int argc, char **argv) {
    if (argc == 1) return claim();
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
