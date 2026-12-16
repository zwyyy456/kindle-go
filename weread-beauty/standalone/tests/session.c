// Simulate the firmware's GLib timer and focused X11 window.
#include <assert.h>
#include "../src/session.c"

static int (*timer)(void *);
static int starts, writes;
static const char *active;

unsigned g_timeout_add(unsigned ms, int (*fn)(void *), void *unused) {
    assert(!unused && (ms == 500 || ms == 250));
    timer = fn;
    return 1;
}
void start_pipe(void) { starts++; }
Display *XOpenDisplay(const char *name) { assert(!name); return (Display *)&starts; }
int XCloseDisplay(Display *d) { assert(d); return 0; }
XID XInternAtom(Display *d, const char *name, int only) {
    assert(d && !only);
    return !strcmp(name, "WM_NAME") ? 1 : 2;
}
int XGetInputFocus(Display *d, XID *win, int *revert) {
    assert(d && revert);
    *win = 3;
    return 1;
}
int XQueryTree(Display *d, XID win, XID *root, XID *parent, XID **children, unsigned *count) {
    assert(d && children && count);
    *root = 1;
    *parent = win - 1;
    return 1;
}
int XFree(void *p) { assert(p); return 0; }
int XGetWindowProperty(Display *d, XID win, XID atom, long offset, long limit, int del, XID type,
                       XID *actual, int *bits, unsigned long *n, unsigned long *left, unsigned char **data) {
    assert(d && win == 2 && atom && !offset && limit > 0 && !del && !type);
    *actual = 42; *bits = 8; *n = strlen(active); *left = 0;
    *data = (unsigned char *)active;
    return 0;
}
int XChangeProperty(Display *d, XID win, XID atom, XID type, int bits, int mode,
                    const unsigned char *data, int n) {
    assert(d && win == 2 && atom && type == 42 && bits == 8 && mode == 0);
    assert(n == sizeof(TITLE("N")) - 1 && !memcmp(data, TITLE("N"), n));
    writes++;
    return 0;
}
int main(void) {
    assert(timer && !timer(NULL) && starts == 1);
    active = "L:A_N:application_PC:TS_ID:com.lab126.reader_WT:true";
    assert(timer(NULL) && writes == 0);
    active = TITLE("TS");
    assert(!timer(NULL) && writes == 2);
}
