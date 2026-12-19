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
int XChangeProperty(Display *, XID, XID, XID, int, int, const char *, int);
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
local chrome = run .. "/chrome"
local mesquite = mode == "proxy" and arg[2] == "mesquite"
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
    return s, actual[0]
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
    return app, bars, tonumber(focus[0])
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
    local barsToMap = {}
    if mode == "restore" or next(hidden) or (proxy and not home) then
        local f = io.open(journal, "r")
        if proxy and not next(hidden) and not f and not home then return true end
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
                    if a.map_state == 0 then barsToMap[#barsToMap+1] = {id=id, kind=expected} end
                else
                    log("Bar no longer present or replaced")
                end
            end
        end
        f:close()
        -- Queue all maps before the first round trip. Syncing each bar
        -- separately exposes intermediate browser and Home layouts.
        for _,bar in ipairs(barsToMap) do x.XMapWindow(d,bar.id) end
        if #barsToMap > 0 then x.XSync(d,0) end
        for _,bar in ipairs(barsToMap) do
            local a = attributes(bar.id)
            log("Restore %s %d map=%d",bar.kind,bar.id,a and a.map_state or -1)
            if bar.kind ~= "title" and a and a.map_state ~= 2 then ok = false end
        end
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
-- On 5.6.1.1 Awesome sizes the browser from its persistent chrome (PC)
-- field. Unmapping Pillow windows does not change this reserved space.
-- Keep only the original PC fields, never titles, URLs or page content.
local function browserName(s)
    return field(s,"N") == "application" and field(s,"ID") == "com.lab126.browser"
end
local function setChrome(id, atom, typ, s)
    x.XChangeProperty(d,id,atom,typ,8,0,s,#s)
end
local function fitMesquite(id)
    local edits = {}
    for i,atom in ipairs(names) do
        local s,typ = title(id,atom)
        if browserName(s) then
            local pc = field(s,"PC")
            if pc and pc ~= "T" and pc ~= "TS" and pc ~= "N" then return false end
            if pc ~= "N" then
                local nextName = pc and s:gsub("_PC:"..pc,"_PC:N",1) or s.."_PC:N"
                edits[#edits+1] = {index=i, typ=typ, name=nextName, pc=pc or "-"}
            end
        end
    end
    if #edits > 0 then
        local f = assert(io.open(chrome,"w"))
        for _,e in ipairs(edits) do assert(f:write(id," ",e.index," ",e.pc,"\n")) end
        assert(f:close())
        for _,e in ipairs(edits) do setChrome(id,names[e.index],e.typ,e.name) end
        x.XSync(d,0)
    end
    for i=1,15 do
        local a = attributes(id)
        if not a or a.map_state ~= 2 or classify(id) ~= "browser" then return false end
        if a.x == 0 and a.y == 0 and a.width == width and a.height == height then
            timestamp("Proxy fullscreen confirmed")
            return true
        end
        ffi.C.usleep(30000)
    end
    scan(true)
    return false
end
local function restoreChrome()
    local f = io.open(chrome,"r")
    if not f then return true end
    local ok = true
    for line in f:lines() do
        local id,idx,pc = line:match("^(%d+) ([12]) ([TS%-]+)$")
        if not id or (pc ~= "-" and pc ~= "TS" and pc ~= "T") then ok=false; break end
        id = tonumber(id)
        local atom = names[tonumber(idx)]
        local s,typ = title(id,atom)
        if browserName(s) and field(s,"PC") == "N" then
            setChrome(id,atom,typ,(s:gsub("_PC:N",pc == "-" and "" or "_PC:"..pc,1)))
            x.XSync(d,0)
            local current = title(id,atom)
            if browserName(current) and field(current,"PC") == "N" then ok=false end
        end
    end
    f:close()
    if ok then os.remove(chrome) end
    return ok
end
local function leaveFullscreen(home)
    if proxy then
        if not restoreChrome() then return false end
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

local function fitRoot(id)
    x.XMoveResizeWindow(d,id,0,0,width,height)
    x.XSync(d,0)
end

-- Give Awesome the first opportunity to fit the window. Some Chromium
-- builds apply the device scale twice and keep the oversized bounds.
local candidate, mismatches, resizeSent = nil, 0, false
local function layout()
    attempts = attempts + 1
    local app, bars, focus = scan(attempts == 1 or attempts == 10)
    if not app or #bars > 0 or focus ~= app.id or candidate ~= app.id then
        candidate, mismatches = app and app.id, 0
    end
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
    if fit then
        browser = app.id
    elseif not proxy and not resizeSent and #bars == 0 and focus == app.id then
        mismatches = mismatches + 1
        if mismatches == 10 then
            resizeSent = true
            log("Request fullscreen resize %dx%d at %d,%d to %dx%d",a.width,a.height,a.x,a.y,width,height)
            fitRoot(app.id)
            -- A window manager can reject the request. Only the next
            -- scan of actual bounds may acknowledge fullscreen.
            return false
        end
    end
    if fit or attempts == 10 then log("Browser %dx%d at %d,%d bars=%d",a.width,a.height,a.x,a.y,#bars) end
    return fit
end
local imx = not proxy and os.getenv("WB_IMX")
if imx ~= "rex" and imx ~= "zelda" then imx = nil end
local function checkSwipe()
    local native = os.getenv("WB_MTK_STEPS") == "12"
    if not native and not proxy and not imx then return end
    local ok, result, legacy, fb = pcall(function()
        local f = assert(io.open("/etc/xdg/awesome/lab126_ligl.lua","r"))
        local api = f:read(256*1024)
        f:close()
        assert(api:find("createTrigger",1,true) and api:find("clearTrigger",1,true)
               and api:match("TRIGGER_TYPE_CLIENT_SIGNAL%s*=%s*2%f[%D]"), "missing timed display triggers")
        local turn = dofile("turn.lua")
        if not native then
            local module = dofile("framebuffer.lua")
            return turn(), module, module.open(width,height,imx)
        end
        local map = assert(api:match("s_fid_map%s*=%s*{([^}]+)}"),"missing display mode map")
        local modes = {}
        for name in map:gmatch("ligl%.FLASH_MODE%.([%w_]+)") do modes[#modes+1] = name end
        assert(modes[18] == "WIPE", "missing WIPE trigger protocol")
        return turn()
    end)
    if ok then return result, legacy, fb end
    log("Display preflight failed: %s",tostring(result):sub(1,160))
    if mode == "before" then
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
        local id = tonumber(focus[0])
        -- Mesquite gives keyboard focus to a child of the application.
        -- Require an actual parent chain, never infer it from adjacent XIDs.
        if mesquite and id ~= browser then
            local r,p = ffi.new("XID[1]"),ffi.new("XID[1]")
            local list,n = ffi.new("XID *[1]"),ffi.new("unsigned int[1]")
            for i=1,8 do
                if not id or id <= 1 or id == root then break end
                if x.XQueryTree(d,id,r,p,list,n) == 0 then return false end
                if list[0] ~= nil then x.XFree(list[0]) end
                id = tonumber(p[0])
                if id == browser then break end
            end
        end
        return id == browser and classify(browser) == "browser"
    end
    local engaged = false
    if proxy or imx then
        if not mesquite then refresh, legacy, fb = checkSwipe() end
        log("%s display: native WIPE=%s framebuffer=%s",mode,tostring(refresh ~= nil and not fb),fb and fb.kind or "off")
    end
    local function restoreHome()
        -- Hold the old page only during an explicit return to Home. The
        -- firmware timeout still releases it if the session is interrupted.
        local id = browser
        if not proxy and not refresh and os.getenv("WB_MTK_STEPS") == "12" then
            local ok, handle = pcall(function() return dofile("turn.lua")() end)
            if ok then refresh = handle end
        end
        local held = false
        if id and refresh and active() then
            local ok, paused = pcall(refresh.begin,id)
            held = ok and paused
        end
        local ok, restoredUI = pcall(function()
            if not leaveFullscreen(true) then return false end
            -- Status bar visibility alone can precede the Home switch.
            -- Wait briefly for focus transfer and stable bottom-bar bounds.
            local previous, count = nil, 0
            for i=1,16 do
                ffi.C.usleep(20000)
                if not id or not active() then
                    local _, bars = scan(false)
                    local bounds = ""
                    for _,bar in ipairs(bars) do
                        if bar.kind == "bottom" then
                            local a = attributes(bar.id)
                            if a then bounds = table.concat({bar.id,a.x,a.y,a.width,a.height},":") end
                        end
                    end
                    count = bounds == previous and count+1 or 1
                    previous = bounds
                    if count >= 3 and bounds ~= "" then break end
                end
            end
            return true
        end)
        if held then pcall(refresh.release,id) end
        log("Home transition held=%s restored=%s",tostring(held),tostring(ok and restoredUI))
        return ok and restoredUI
    end
    local function releaseScreen(home)
        if not engaged then
            if not home then return true end
            local app = scan(false)
            if not app then return false end
            browser = app.id
            local foreground = active()
            browser = nil
            return foreground and request("com.lab126.appmgrd start app://com.lab126.booklet.home")
        end
        if home and not active() then return false end
        local ok
        if home then ok = restoreHome() else ok = leaveFullscreen(false) end
        if not ok and not home then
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
            if i == 9 then scan(true); return false end
            ffi.C.usleep(40000)
        end
        if mesquite then
            if not engaged then scan(true) end
            engaged = true
            return fitMesquite(browser) and active()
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
                fitRoot(browser)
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
        if imx and not fb and op ~= "f" then return false end
        if not refresh then refresh = dofile("turn.lua")() end
        if op == "c" then baseline = nil; return refresh.release(browser) end
        if op == "f" then return active() and refresh.full(width,height) end
        local steps, delay
        if fb and proxy then
            op, steps, delay = legacy.decode(op)
            if not op or not fb.valid() then return false end
        elseif fb then
            -- Chromium uses the same begin/commit protocol as native WIPE.
            steps, delay = 12, 10
            if not baseline and not fb.valid() then return false end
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
                    local edge = direction == 8 and ">" or "<"
                    local ran, status = pcall(legacy.sweep,width,edge,steps,delay,elapsed,interrupted,owned,fb.submit)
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
        if baseline and not string.char(b[0]):match("^[npc]$") then -- abandoned BEGIN
            pcall(refresh.release,browser)
            baseline = nil
        end
        if proxy and b[0] == 63 then
            local success, result = pcall(enterScreen)
            ok = success and result
            if not ok then log("Proxy fullscreen unavailable"); releaseScreen() end
        elseif proxy and b[0] == 114 then
            ok = releaseScreen()
        elseif proxy and b[0] == 104 then
            ok = releaseScreen(true)
        elseif proxy and (not engaged or not refresh) then
            ok = false
        elseif b[0] == 114 or b[0] == 104 then -- RESTORE / RESTORE_HOME
            if b[0] == 104 then ok = restoreHome() else ok = leaveFullscreen(false) end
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
    if baseline then pcall(refresh.release,browser) end
    if fb then fb.close() end
    if proxy then restored = releaseScreen() end
elseif mode == "proxy-restore" then
    restored = leaveFullscreen(false)
elseif mode == "restore" then
    restored = restore(false)
elseif mode == "before" then
    local _, _, probe = checkSwipe()
    if probe then probe.close() end
    print(string.format("%dx%d", width,height))
else
    scan(true)
end
x.XSync(d,0)
if errors > 0 then log("X errors %d",errors) end
x.XCloseDisplay(d)
if not restored then os.exit(1) end
