-- One GTK host for all supported Kindle WebKit builds, independent of Mesquite.
local ffi = require("ffi")
jit.off()
ffi.cdef[[
int setgroups(size_t, const unsigned int *);
int setgid(unsigned int);
int setuid(unsigned int);
unsigned int getuid(void);
int chdir(const char *);
int read(int, void *, size_t);
int write(int, const void *, size_t);
int dup2(int, int);
struct pollfd { int fd; short events, revents; };
int poll(struct pollfd *, unsigned long, int);
void g_thread_init(void *);
int gtk_init_check(int *, char ***);
int gdk_screen_width(void);
int gdk_screen_height(void);
void *gtk_window_new(int);
void gtk_window_set_title(void *, const char *);
void gtk_window_set_decorated(void *, int);
void gtk_window_set_default_size(void *, int, int);
void gtk_container_add(void *, void *);
void gtk_widget_show_all(void *);
void gtk_widget_grab_focus(void *);
void gtk_widget_get_allocation(void *, int *);
void gtk_main(void);
void gtk_main_quit(void);
unsigned int g_timeout_add(unsigned int, int (*)(void *), void *);
unsigned long g_signal_connect_data(void *, const char *, void *, void *, void *, int);
void g_object_set(void *, const char *, ...);
void g_object_unref(void *);
void *webkit_web_view_new(void);
void *webkit_web_view_get_settings(void *);
void webkit_web_view_set_fixed_layout(void *, int);
void webkit_web_view_set_fixed_layout_width(void *, int);
void webkit_web_view_set_fixed_layout_height(void *, int);
int webkit_web_view_get_fixed_layout(void *);
int webkit_web_view_get_fixed_layout_width(void *);
int webkit_web_view_get_fixed_layout_height(void *);
void webkit_web_view_load_uri(void *, const char *);
const char *webkit_network_request_get_uri(void *);
void webkit_network_request_set_uri(void *, const char *);
void webkit_web_policy_decision_ignore(void *);
void *webkit_get_default_session(void);
unsigned long soup_cookie_jar_get_type(void);
void *soup_cookie_jar_new(void);
void *soup_session_get_feature(void *, unsigned long);
void soup_session_add_feature(void *, void *);
]]
local C = ffi.C
local origin, agent = arg[1], arg[2]
local token = ffi.new("char[1]")
if C.read(3, token, 1) ~= 1 or token[0] ~= 76 then return end -- 'L' after HTTP probe
assert(C.chdir(os.getenv("HOME")) == 0, "private profile")
assert(C.setgroups(0, nil) == 0 and C.setgid(99) == 0 and C.setuid(99) == 0 and C.getuid() == 99,
       "cannot drop privileges")
io.stderr:write("WebKit: loading firmware libraries as nobody\n")
local threads = ffi.load("libgthread-2.0.so.0", true)
threads.g_thread_init(nil)
local gtk = ffi.load("libgtk-x11-2.0.so.0", true)
assert(gtk.gtk_init_check(nil, nil) ~= 0, "GTK display unavailable")
local web = ffi.load("libwebkitgtk-1.0.so.0", true)
-- Resolve policy functions before creating a window. Missing symbols must
-- fail startup, never raise inside a navigation callback.
local getURI = assert(web.webkit_network_request_get_uri)
local setURI = assert(web.webkit_network_request_set_uri)
local ignorePolicy = assert(web.webkit_web_policy_decision_ignore)
local width, height = C.gdk_screen_width(), C.gdk_screen_height()
assert(width > 0 and height > 0, "invalid screen size")
local window = assert(gtk.gtk_window_new(0))
gtk.gtk_window_set_title(window, "L:A_N:application_ID:weread.webkit_PC:N")
gtk.gtk_window_set_decorated(window, 0)
gtk.gtk_window_set_default_size(window, width, height)
local view = assert(web.webkit_web_view_new())
web.webkit_web_view_set_fixed_layout(view, 1)
local function setViewport(w, h)
    width, height = w, h
    web.webkit_web_view_set_fixed_layout_width(view, w)
    web.webkit_web_view_set_fixed_layout_height(view, h)
end
setViewport(width, height)

local settings = web.webkit_web_view_get_settings(view)
local off = ffi.new("int", 0)
C.g_object_set(settings, "enable-plugins", off, "enable-java-applet", off,
    "enable-default-context-menu", off, "enable-page-cache", off,
    "enable-universal-access-from-file-uris", off, "enable-file-access-from-file-uris", off,
    "user-agent", agent, nil)
local session = web.webkit_get_default_session()
if C.soup_session_get_feature(session, C.soup_cookie_jar_get_type()) == nil then
    local jar = C.soup_cookie_jar_new()
    C.soup_session_add_feature(session, jar)
    C.g_object_unref(jar)
end

-- Keep the WebView on the one local origin, including redirects and subresources.
local function connect(widget, name, signature, fn)
    local callback = ffi.cast(signature, fn)
    assert(C.g_signal_connect_data(widget, name, ffi.cast("void *", callback), nil, nil, 0) ~= 0, name)
end
local function uri(request)
    local value = getURI(request)
    return value ~= nil and ffi.string(value) or ""
end
local function allowed(url)
    return url:sub(1, #origin) == origin or url == "about:blank"
end
local policy = "int (*)(void *, void *, void *, void *, void *, void *)"
connect(view, "navigation-policy-decision-requested", policy, function(_, _, request, _, decision)
    if allowed(uri(request)) then return 0 end
    ignorePolicy(decision)
    return 1
end)
connect(view, "new-window-policy-decision-requested", policy, function(_, _, _, _, decision)
    ignorePolicy(decision)
    return 1
end)
connect(view, "resource-request-starting", "void (*)(void *, void *, void *, void *, void *, void *)",
    function(_, _, _, request)
        local url = uri(request)
        if not allowed(url) and url:sub(1, 11) ~= "data:image/" then
            setURI(request, "about:blank")
        end
    end)
-- A rotation can resize the screen and the child in separate GTK passes.
-- Ignore partial allocations (e.g. keyboard) and never reload a book here.
connect(view, "size-allocate", "void (*)(void *, int *, void *)", function(_, rect)
    local w, h = rect[2], rect[3]
    if (w ~= width or h ~= height) and w > 0 and h > 0
        and w == C.gdk_screen_width() and h == C.gdk_screen_height() then
        setViewport(w, h)
    end
end)
connect(window, "destroy", "void (*)(void *, void *)", function() C.gtk_main_quit() end)
gtk.gtk_container_add(window, view)
gtk.gtk_widget_show_all(window)
gtk.gtk_widget_grab_focus(view)

-- Wait for Awesome to allocate the actual window before the first navigation.
local outer, inner = ffi.new("int[4]"), ffi.new("int[4]")
local pipe = ffi.new("struct pollfd[1]")
pipe[0].fd, pipe[0].events = 3, 1
local tries, loaded = 0, false
local function tick()
    if C.poll(pipe, 1, 0) > 0 then C.gtk_main_quit(); return 0 end
    if loaded then return 1 end
    tries = tries + 1
    C.gtk_widget_get_allocation(window, outer)
    C.gtk_widget_get_allocation(view, inner)
    local w, h = C.webkit_web_view_get_fixed_layout_width(view), C.webkit_web_view_get_fixed_layout_height(view)
    local full = outer[2] == width and outer[3] == height and inner[2] == width and inner[3] == height
        and C.webkit_web_view_get_fixed_layout(view) ~= 0 and w == width and h == height
    if not full and tries < 20 then return 1 end
    io.stderr:write(string.format("WebKit: screen=%dx%d window=%dx%d widget=%dx%d fixed=%dx%d\n",
        width, height, outer[2], outer[3], inner[2], inner[3], w, h))
    io.stderr:flush()
    -- stdout is /dev/null. WebKit diagnostics after loading may contain private URLs.
    if not full or C.dup2(1, 2) < 0 or C.write(4, "\1", 1) ~= 1 then C.gtk_main_quit(); return 0 end
    loaded = true
    C.webkit_web_view_load_uri(view, origin)
    return 1
end
C.g_timeout_add(250, tick, nil)
gtk.gtk_main()
