// Companion for the 5.19.2 system browser. No interposed functions. The
// browser already runs its GLib event loop in the UI thread.
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

extern unsigned g_timeout_add(unsigned, int (*)(void *), void *);
extern void start_pipe(void)
    __asm__("_ZN7content17DevToolsAgentHost31StartRemoteDebuggingPipeHandlerEv");

// Xlib types for the few calls provided by the stock browser's libX11.
typedef struct _XDisplay Display;
typedef unsigned long XID;
extern Display *XOpenDisplay(const char *);
extern int XGetInputFocus(Display *, XID *, int *);
extern int XQueryTree(Display *, XID, XID *, XID *, XID **, unsigned *);
extern int XFree(void *);
extern XID XInternAtom(Display *, const char *, int);
extern int XGetWindowProperty(Display *, XID, XID, long, long, int, XID,
                              XID *, int *, unsigned long *, unsigned long *, unsigned char **);
extern int XChangeProperty(Display *, XID, XID, XID, int, int, const unsigned char *, int);
extern int XCloseDisplay(Display *);

#define TITLE(pc) "L:A_N:application_PC:" pc "_ID:com.lab126.browser_WT:true"

// 5.19.2 Awesome re-reads PC on a window title change. Never modify the
// window manager, another application's title, or the browser binary.
static int fullscreen(void *unused) {
    (void)unused;
    static Display *d;
    static XID title[2];
    if (!d) {
        d = XOpenDisplay(NULL);
        if (!d) return 0;
        title[0] = XInternAtom(d, "_NET_WM_NAME", 0);
        title[1] = XInternAtom(d, "WM_NAME", 0);
    }
    int revert;
    XID win;
    if (!XGetInputFocus(d, &win, &revert) || win <= 1) return 1;
    // The focus can be on a child of the outer X window.
    for (int depth = 0; depth < 8; depth++) {
        XID root, parent, *children = NULL;
        unsigned count;
        if (!XQueryTree(d, win, &root, &parent, &children, &count)) return 1;
        if (children) XFree(children);
        if (parent == root) break;
        if (!parent) return 1;
        win = parent;
    }
    int found = 0;
    for (int i = 0; i < 2; i++) {
        XID type;
        int bits;
        unsigned long size, left;
        unsigned char *data = NULL;
        if (!XGetWindowProperty(d, win, title[i], 0, 64, 0, 0, &type, &bits, &size, &left, &data)
            && data && !left && bits == 8 && size == sizeof(TITLE("TS")) - 1
            && !memcmp(data, TITLE("TS"), size)) {
            XChangeProperty(d, win, title[i], type, 8, 0,
                            (const unsigned char *)TITLE("N"), sizeof(TITLE("N")) - 1);
            found = 1;
        }
        if (data) XFree(data);
    }
    if (found) XCloseDisplay(d);
    return !found;
}

static int ready(void *unused) {
    (void)unused;
    start_pipe();
    g_timeout_add(250, fullscreen, NULL);
    return 0;
}

__attribute__((constructor)) static void init_session(void) {
    unsetenv("LD_PRELOAD");
    g_timeout_add(500, ready, NULL);
}
