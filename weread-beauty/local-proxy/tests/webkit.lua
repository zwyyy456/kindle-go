-- Run the packaged GTK entry point with deterministic screen, pipe and
-- allocation events. The firmware ABI still needs a physical Kindle.
local host = arg[0]:gsub("tests/webkit.lua$", "package/webkit.lua")
local function exercise(width, height, gap, missing)
    local C, handlers, window, view = {}, {}, {}, {}
    local tick, quit, fixed, w, h, loaded, ack, uid
    local origin = "http://10.254.254.1:8797/"
    local function ok() return 0 end
    local function yes() return 1 end
    C.read = function(fd, buf)
        assert(fd == 3)
        buf[0] = 76
        return 1
    end
    C.chdir, C.setgroups, C.setgid = ok, ok, ok
    C.setuid = function(n) uid = n; return 0 end
    C.getuid = function() return uid end
    C.g_thread_init, C.gtk_init_check = ok, yes
    C.gdk_screen_width = function() return width end
    C.gdk_screen_height = function() return height end
    C.gtk_window_new = function() assert(not missing, "created window"); return window end
    C.webkit_network_request_get_uri, C.webkit_network_request_set_uri, C.webkit_web_policy_decision_ignore = ok, ok, ok
    if missing then C[missing] = nil end
    C.gtk_window_set_title = function(_, title) assert(title:find("_PC:N")) end
    C.gtk_window_set_decorated = ok
    C.gtk_window_set_default_size = function(_, x, y) assert(x == width and y == height) end
    C.webkit_web_view_new = function() return view end
    C.webkit_web_view_set_fixed_layout = function(_, flag) fixed = flag end
    C.webkit_web_view_set_fixed_layout_width = function(_, x) w = x end
    C.webkit_web_view_set_fixed_layout_height = function(_, y) h = y end
    C.webkit_web_view_get_fixed_layout = function() return fixed end
    C.webkit_web_view_get_fixed_layout_width = function() return w end
    C.webkit_web_view_get_fixed_layout_height = function() return h end
    C.webkit_web_view_get_settings, C.g_object_set = yes, ok
    C.webkit_get_default_session, C.soup_session_get_feature, C.soup_cookie_jar_get_type = yes, yes, yes
    C.g_signal_connect_data = function(_, name, fn) handlers[name] = fn; return 1 end
    C.gtk_container_add, C.gtk_widget_show_all, C.gtk_widget_grab_focus = ok, ok, ok
    C.gtk_widget_get_allocation = function(obj, rect)
        rect[2], rect[3] = width, height - (obj == view and gap or 0)
    end
    C.poll, C.dup2 = ok, ok
    C.write = function(fd, s)
        assert(fd == 4 and s == "\1" and not ack)
        ack = true
        return 1
    end
    C.webkit_web_view_load_uri = function(_, url)
        assert(ack and url == origin and not loaded)
        loaded = true
    end
    C.g_timeout_add = function(_, fn) tick = fn; return 1 end
    C.gtk_main_quit = function() quit = true end
    C.gtk_main = function()
        if gap > 0 then
            for _ = 1, 20 do tick() end
            assert(quit and not ack and not loaded)
            return
        end
        assert(tick() == 1 and loaded and fixed == 1 and w == width and h == height)
        local allocate = handlers["size-allocate"]
        allocate(view, {[2]=width, [3]=height - 100})
        assert(h == height)
        width, height = height, width
        allocate(view, {[2]=width, [3]=height})
        assert(tick() == 1 and w == width and h == height)
        C.poll = yes
        assert(tick() == 0 and quit)
    end
    local ffi = {
        C=C, cdef=ok, cast=function(_, fn) return fn end,
        new=function(t) return t == "struct pollfd[1]" and {[0]={}} or {} end,
        load=function() assert(uid == 99); return C end
    }
    local env = setmetatable({arg={origin,"Kindle"}, jit={off=ok}, require=function(name)
        assert(name == "ffi")
        return ffi
    end}, {__index=_G})
    local run = assert(loadfile(host, "t", env))
    if missing then
        local success, err = pcall(run)
        assert(not success and err:find("assertion failed") and not ack and not loaded)
    else
        run()
    end
end
exercise(758, 1024, 0, "webkit_network_request_set_uri")
exercise(758, 1024, 0)
exercise(1072, 1448, 0)
exercise(1264, 1680, 0)
exercise(758, 1024, 127)
exercise(1072, 1448, 180)
print("PASS: WebKit allocation, fixed viewport, rotation, partial height rejection and EOF")
