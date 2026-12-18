-- Use the foreground browser's actual X screen. Inspired by
-- szwgh/kindle-fullscreen-web; leave Awesome running to relayout the app.
local ffi = require("ffi")
ffi.cdef[[
typedef struct _XDisplay Display;
typedef unsigned long XID;
typedef struct {
    int x, y, width, height, border_width, depth;
    void *visual;
    XID root;
    int class_id, bit_gravity, win_gravity, backing_store;
    unsigned long backing_planes, backing_pixel;
    int save_under;
    XID colormap;
    int map_installed, map_state;
    long all_event_masks, your_event_mask, do_not_propagate_mask;
    int override_redirect;
    void *screen;
} XWindowAttributes;
Display *XOpenDisplay(const char *);
int XCloseDisplay(Display *);
XID XDefaultRootWindow(Display *);
int XQueryTree(Display *, XID, XID *, XID *, XID **, unsigned int *);
int XGetWindowAttributes(Display *, XID, XWindowAttributes *);
int XGetInputFocus(Display *, XID *, int *);
XID XInternAtom(Display *, const char *, int);
int XGetWindowProperty(Display *, XID, XID, long, long, int, XID, XID *, int *,
    unsigned long *, unsigned long *, unsigned char **);
int XFree(void *);
int XMapWindow(Display *, XID);
int XMoveResizeWindow(Display *, XID, int, int, unsigned int, unsigned int);
int XUnmapWindow(Display *, XID);
int XSync(Display *, int);
typedef struct {
    int width, height, xoffset, format;
    char *data;
    int byte_order, bitmap_unit, bitmap_bit_order, bitmap_pad, depth, bytes_per_line, bits_per_pixel;
} XImage;
XImage *XGetImage(Display *, XID, int, int, unsigned int, unsigned int, unsigned long, int);
int XDestroyImage(XImage *);
struct wb_pollfd {int fd; short events, revents;};
int poll(struct wb_pollfd *, unsigned long, int);
typedef int (*XErrorHandler)(Display *, void *);
XErrorHandler XSetErrorHandler(XErrorHandler);
int read(int, void *, unsigned int);
int write(int, const void *, unsigned int);
int usleep(unsigned int);
]]
-- X errors are asynchronous. Keep the callback out of compiled traces.
jit.off()
local function log(fmt, ...)
    io.stderr:write(string.format(fmt, ...), "\n")
    io.stderr:flush()
end
local mode = arg[1]
local proxy = mode == "proxy" or mode == "proxy-restore"
local run = proxy and assert(os.getenv("WB_RUN_DIR")) or "/tmp/weread-fullscreen"
local journal = run .. "/bars"
local pillow = run .. "/pillow"
local geometry = run .. "/geometry"
local function timestamp(label)
    local file = assert(io.open("/proc/uptime","r"))
    log("Time %.2f %s", file:read("*n"), label)
    file:close()
end
timestamp("X11 " .. mode)
local x = ffi.load("libX11.so.6")
local d = x.XOpenDisplay(nil)
assert(d ~= nil, "cannot open X display")
local errors = 0
local handler = ffi.cast("XErrorHandler", function() errors = errors + 1; return 0 end)
x.XSetErrorHandler(handler)
local root = x.XDefaultRootWindow(d)
local function attributes(win)
    local a = ffi.new("XWindowAttributes[1]")
    if x.XGetWindowAttributes(d, win, a) ~= 0 then return ffi.new("XWindowAttributes", a[0]) end
end
local screen = assert(attributes(root))
local width, height = screen.width, screen.height
log("Root %dx%d", width, height)
assert(width > 0 and height > 0, "invalid root window")

local names = {x.XInternAtom(d, "_NET_WM_NAME", 0), x.XInternAtom(d, "WM_NAME", 0)}
local function title(win, atom)
    local actual, bits = ffi.new("XID[1]"), ffi.new("int[1]")
    local n, left, buf = ffi.new("unsigned long[1]"), ffi.new("unsigned long[1]"), ffi.new("unsigned char *[1]")
    local rc = x.XGetWindowProperty(d, win, atom, 0, 256, 0, 0, actual, bits, n, left, buf)
    if buf[0] == nil then return "" end
    local s = ""
    if rc == 0 and bits[0] == 8 and left[0] == 0 then s = ffi.string(buf[0], n[0]):gsub("%z+$", "") end
    x.XFree(buf[0])
    return s
end
local function field(s, key)
    return ("_" .. s):match("_" .. key .. ":([^_]+)")
end
local function classify(win)
    local detail
    for _, atom in ipairs(names) do
        local s = title(win, atom)
        local role, id, app = field(s,"N"), field(s,"ID"), field(s,"A")
        if role == "application" and id == "com.lab126.browser" then return "browser", s end
        if role == "titleBar" and (s:find("titleBar_PAIRID",1,true) or s:find("JunoStatusBarDriver",1,true)) then
            return "title", s
        end
        if role == "searchBar" and app == "kppTopChrome" then return "search", s end
        if role == "bottomBar" and (s:find("bottomBar_KIWI",1,true) or app == "kppBottomChrome") then
            return "bottom", s
        end
        if role then detail = s end
    end
    return "other", detail or ""
end
local function children()
    local r, p = ffi.new("XID[1]"), ffi.new("XID[1]")
    local list, n = ffi.new("XID *[1]"), ffi.new("unsigned int[1]")
    assert(x.XQueryTree(d, root, r, p, list, n) ~= 0, "cannot read window tree")
    local ids = {}
    for i = 0, n[0]-1 do ids[i+1] = tonumber(list[0][i]) end
    if list[0] ~= nil then x.XFree(list[0]) end
    return ids
end
local function describe(id, kind, s, a)
    -- Never record arbitrary window titles, page URLs, or book text.
    local function token(key)
        return (field(s,key) or "-"):match("^[%w.%-]+$") or "?"
    end
    log("X %d %s %dx%d at %d,%d map=%d N=%s A=%s L=%s PC=%s", id, kind,
        a.width,a.height,a.x,a.y,a.map_state,token("N"),token("A"),token("L"),token("PC"))
end
local function scan(verbose)
    local focus = ffi.new("XID[1]")
    x.XGetInputFocus(d, focus, ffi.new("int[1]"))
    local app, bars = nil, {}
    for _,id in ipairs(children()) do
        local a = attributes(id)
        if a and a.map_state == 2 and a.width > 1 and a.height > 1 then
            local kind, s = classify(id)
            if verbose then describe(id,kind,s,a) end
            if kind == "browser" then
                app = {id=id, a=a}
            elseif kind ~= "other" and a.width == width and a.height < height/3 and
                   ((kind == "bottom" and a.y+a.height == height) or (kind ~= "bottom" and a.y >= 0 and a.y < height/4)) then
                bars[#bars+1] = {id=id, kind=kind}
            end
        end
    end
    if verbose then log("Focus %d candidates %d", tonumber(focus[0]), #bars) end
    return app, bars
end
local hidden, attempts, browser = {}, 0, nil
local function request(command)
    local rc = os.execute("unset LD_LIBRARY_PATH; exec lipc-set-prop " .. command)
    return rc == 0 or rc == true
end

-- Both the live helper and the next launcher must confirm restoration
-- before discarding the journal. Never map an XID reused by another app.
local function restore(home)
    local status, needsTitle, ok = nil, false, true
    if mode == "restore" or next(hidden) or proxy then
        local f = io.open(journal, "r")
        if proxy and not next(hidden) and not f then return true end
        if not f then log("Cannot read bar journal"); return false end
        for line in f:lines() do
            local id, expected = line:match("^(%d+) (%a+)$")
            id = tonumber(id)
            if not id or (expected ~= "title" and expected ~= "bottom" and expected ~= "search") then
                log("Invalid bar journal entry")
                ok = false
            else
                if expected == "title" then needsTitle = true end
                local a = attributes(id)
                if a and classify(id) == expected then
                    if expected == "title" then status = id end
                    if a.map_state == 0 then x.XMapWindow(d, id) end
                    x.XSync(d,0)
                    local now = attributes(id)
                    log("Restore %s %d map=%d", expected, id, now and now.map_state or -1)
                    if expected ~= "title" and now and now.map_state ~= 2 then ok = false end
                else
                    log("Bar no longer present or replaced")
                end
            end
        end
        f:close()
    end
    if home and not request("com.lab126.appmgrd start app://com.lab126.booklet.home") then return false end
    if needsTitle then
        for i=1,12 do
            local a = status and attributes(status)
            if not a or classify(status) ~= "title" then
                -- Pillow may have created a replacement while the browser closed.
                local _, bars = scan(false)
                for _,bar in ipairs(bars) do
                    if bar.kind == "title" then status = bar.id; a = attributes(status); break end
                end
            end
            if a and a.map_state == 2 and a.y == 0 and classify(status) == "title" then
                timestamp("Status bar visible")
                return ok
            end
            ffi.C.usleep(15000)
        end
        log("Status bar confirmation pending")
        return false
    end
    return ok
end

-- USB export can make the on-disk helper unavailable. Restore while resident.
local function leaveFullscreen(home)
    if proxy then
        local f = io.open(geometry, "r")
        if f then
            local id, px, py, w, h = f:read("*n","*n","*n","*n","*n")
            f:close()
            if id and h and classify(id) == "browser" then
                x.XMoveResizeWindow(d,id,px,py,w,h)
                x.XSync(d,0)
            end
            os.remove(geometry)
        end
    end
    local marker = proxy and io.open(pillow,"r")
    if marker then marker:close() end
    local enabled = (proxy and not marker) or request("com.lab126.pillow disableEnablePillow enable")
    if not restore(home) or not enabled then return false end
    os.remove(journal)
    os.remove(pillow)
    return true
end

local function layout()
    attempts = attempts + 1
    local app, bars = scan(attempts == 1 or attempts == 10)
    if not app or (proxy and app.id ~= browser) then return false end
    local changed = false
    for _,bar in ipairs(bars) do
        if not hidden[bar.id] then
            -- The controller may terminate us at any time. Commit recovery info first.
            local f = assert(io.open(journal, "a"))
            assert(f:write(bar.id, " ", bar.kind, "\n"))
            assert(f:close())
            hidden[bar.id] = true
            log("Unmap %s %d", bar.kind,bar.id)
            x.XUnmapWindow(d,bar.id)
            changed = true
        end
    end
    if changed then x.XSync(d,0); return false end
    local a = app.a
    local fit = #bars == 0 and a.x == 0 and a.y == 0 and a.width == width and a.height == height
    if fit then browser = app.id end
    if fit or attempts == 10 then log("Browser %dx%d at %d,%d bars=%d",a.width,a.height,a.x,a.y,#bars) end
    return fit
end
local function checkSwipe()
    local native = os.getenv("WB_MTK_STEPS") == "12"
    if not native and not proxy then return end
    local ok, result, legacy, fb = pcall(function()
        local f = assert(io.open("/etc/xdg/awesome/lab126_ligl.lua","r"))
        local api = f:read(256*1024)
        f:close()
        assert(api:find("createTrigger",1,true) and api:find("clearTrigger",1,true)
               and api:match("TRIGGER_TYPE_CLIENT_SIGNAL%s*=%s*2%f[%D]"), "missing timed display triggers")
        local turn = dofile("turn.lua")
        if not native then
            local module = dofile("framebuffer.lua")
            return turn(), module, module.open(width,height)
        end
        local map = assert(api:match("s_fid_map%s*=%s*{([^}]+)}"),"missing display mode map")
        local modes = {}
        for name in map:gmatch("ligl%.FLASH_MODE%.([%w_]+)") do modes[#modes+1] = name end
        assert(modes[18] == "WIPE", "missing WIPE trigger protocol")
        return turn()
    end)
    if ok then return result, legacy, fb end
    log("Display preflight failed: %s",tostring(result):sub(1,160))
    if not proxy then
        local f = assert(io.open(run .. "/no-display","w"))
        f:close()
    end
end

local restored = true
if mode == "session" or mode == "proxy" then
    local refresh, baseline, started, legacy, fb
    local focus, revert = ffi.new("XID[1]"), ffi.new("int[1]")
    local function active()
        x.XGetInputFocus(d, focus, revert)
        return tonumber(focus[0]) == browser and classify(browser) == "browser"
    end
    local engaged = false
    if proxy then
        refresh, legacy, fb = checkSwipe()
        log("Proxy display: native WIPE=%s framebuffer=%s", tostring(refresh ~= nil and not fb),fb and fb.kind or "off")
    end
    local function releaseScreen()
        if not engaged then return true end
        local ok = leaveFullscreen(false)
        if not ok then
            ffi.C.usleep(100000)
            ok = leaveFullscreen(false)
        end
        if ok then
            hidden, browser, engaged, attempts = {}, nil, false, 0
            timestamp("Proxy restored system bars")
        end
        return ok
    end
    local function enterScreen()
        local app
        -- WebKit can finish loading the shelf before the WM gives it focus.
        for i=1,9 do
            app = scan(false)
            if app then
                if engaged and browser ~= app.id and not releaseScreen() then return false end
                browser = app.id
                if active() then break end
            end
            if i == 9 then return false end
            ffi.C.usleep(40000)
        end
        if not engaged then
            local f = assert(io.open(pillow,"w"))
            f:close()
            engaged = true
            if not request("com.lab126.pillow disableEnablePillow disable") then
                os.remove(pillow)
                log("Pillow unavailable, trying X11 layout")
            end
        end
        for i=1,15 do
            if not active() then return false end
            if layout() then timestamp("Proxy fullscreen confirmed"); return true end
            if i == 7 then
                -- Some window managers leave the browser at its previous bounds.
                local a = app.a
                local f = assert(io.open(geometry,"w"))
                assert(f:write(browser," ",a.x," ",a.y," ",a.width," ",a.height,"\n"))
                assert(f:close())
                x.XMoveResizeWindow(d,browser,0,0,width,height)
                x.XSync(d,0)
            end
            ffi.C.usleep(30000)
        end
        return false
    end
    local function now()
        local f = assert(io.open("/proc/uptime","r"))
        local n = f:read("*n")
        f:close()
        return n
    end
    -- Sample narrow strips well inside the text area. Pixel data never
    -- leaves the helper, and is discarded after this one transition.
    -- Preserve the F4 sample positions on its original 1236 x 1648 panel.
    local left, span = math.floor(width*240/1236), math.min(768,math.floor(width*768/1236))
    local step = math.floor(height*320/1648)
    local function sample()
        local bands = {}
        for i=1,4 do
            local img = x.XGetImage(d,browser,left, i*step, span,16,0xffffffff,2)
            if img == nil then return nil end
            local len = img.bytes_per_line * img.height
            if img.data ~= nil and len > 0 and len <= 49152 then
                bands[i] = ffi.string(img.data,len)
            end
            x.XDestroyImage(img)
            if not bands[i] then return nil end
        end
        return bands
    end
    local pollfd = ffi.new("struct wb_pollfd[1]")
    pollfd[0].fd, pollfd[0].events = 3, 1
    local function interrupted(ms)
        return ffi.C.poll(pollfd,1,ms) ~= 0
    end
    local function elapsed()
        return math.floor((now()-started)*1000+0.5)
    end
    local function display(op)
        if not browser then return false end
        -- A pending cancel may already have interrupted the sample loop.
        if op == "c" and not baseline then return true end
        if not refresh then refresh = dofile("turn.lua")() end
        if op == "c" then baseline = nil; return refresh.release(browser) end
        if op == "f" then return active() and refresh.full(width,height) end
        local steps, delay
        if fb then
            op, steps, delay = legacy.decode(op)
            if not op or not fb.valid() then return false end
        elseif op:byte() >= 128 then return false end
        local capture = fb and fb.sample or sample
        if op == "b" or op == ">" or op == "<" then
            if not active() then return false end
            started = now()
            if not refresh.begin(browser) then return false end
            local ok, previous = pcall(capture)
            if not ok or not previous then refresh.release(browser); return false end
            baseline = previous
            if op == "b" then return true end
        end
        if not baseline then return false end
        local direction = ({ [">"]=8, ["<"]=4, n=8, p=4 })[op]
        if not direction then return false end
        -- Acknowledge first so the browser can render the new page.
        return true, function()
            local stats = {samples=0,peak=0}
            local completed, reason = pcall(refresh.waitForPage,baseline,elapsed,interrupted,active,capture,stats)
            baseline = nil
            if not completed then reason = "check-error" end
            local changed = reason == "stable"
            if fb then
                if changed then
                    local function owned()
                        return active() and refresh.holding(browser) and fb.valid()
                    end
                    local ran, status = pcall(legacy.sweep,width,op,steps,delay,elapsed,interrupted,owned,fb.submit)
                    reason = ran and status or "refresh-error"
                end
                -- Even on cancellation or driver errors, relinquish the timed
                -- pause. Never arm a firmware WIPE on this path.
                local ok, released = pcall(refresh.release,browser)
                log("Framebuffer %s steps=%d delay=%dms total=%dms reason=%s released=%s",
                    op,steps,delay,elapsed(),reason,tostring(ok and released == true))
                return
            end
            local ok, released, wipe = pcall(refresh.release,browser,changed and direction or nil)
            if not ok then
                reason, released, wipe = "release-error", false, false
            elseif not released then reason = "pause-lost"
            elseif changed and not wipe then reason = "wipe-rejected" end
            log("Turn %s %dms changed=%s wipe=%s released=%s reason=%s first=%dms peak=%d samples=%d",
                op,elapsed(),tostring(changed),tostring(wipe==true),tostring(released==true),
                reason,stats.first or -1,stats.peak,stats.samples)
        end
    end
    local b = ffi.new("unsigned char[1]")
    local function nextRequest()
        local lost
        while proxy and engaged and not interrupted(250) do
            if active() then lost = nil
            elseif not lost then lost = now()
            elseif now()-lost > 0.7 then
                log("Browser focus lost")
                releaseScreen()
                lost = nil
            end
        end
        return ffi.C.read(3,b,1) == 1
    end
    while nextRequest() do
        local ok, after = false, nil
        if proxy and b[0] == 63 then
            local success, result = pcall(enterScreen)
            ok = success and result
            if not ok then log("Proxy fullscreen unavailable"); releaseScreen() end
        elseif proxy and b[0] == 114 then
            ok = releaseScreen()
        elseif proxy and (not engaged or not refresh) then
            ok = false
        elseif b[0] == 114 or b[0] == 104 then -- RESTORE / RESTORE_HOME
            ok = leaveFullscreen(b[0] == 104)
        elseif b[0] == 63 then -- LAYOUT, see src/display.h
            ok = layout()
            if not ok and next(hidden) then
                -- The server has processed Unmap, but Awesome may still be resizing.
                ffi.C.usleep(15000)
                ok = layout()
            end
            if ok then timestamp("Browser matches X root") end
        else
            local op = string.char(b[0])
            local success, result, callback = pcall(display, op)
            if not success then log("Refresh unavailable: %s", tostring(result):sub(1,160)) end
            ok = success and result
            after = callback
            log("Display %s ok=%s",op:byte() >= 128 and "framebuffer" or op,tostring(ok))
        end
        local capability = fb and 3 or (refresh and 2 or 1)
        b[0] = ok and ((proxy and b[0] == 63) and capability or 1) or 0
        if ffi.C.write(proxy and 4 or 3,b,1) ~= 1 then break end
        if after then
            local success, err = pcall(after)
            if not success then log("Page check failed: %s", tostring(err):sub(1,160)) end
        end
    end
    if proxy then
        if baseline then pcall(refresh.release,browser) end
        if fb then fb.close() end
        restored = releaseScreen()
    end
elseif mode == "proxy-restore" then
    restored = leaveFullscreen(false)
elseif mode == "restore" then
    restored = restore(false)
elseif mode == "before" then
    checkSwipe()
    print(string.format("%dx%d", width,height))
else
    scan(true)
end
x.XSync(d,0)
if errors > 0 then log("X errors %d",errors) end
x.XCloseDisplay(d)
if not restored then os.exit(1) end
