-- Same one-byte requests as src/display.h. The browser XID comes from
-- the verified fullscreen session, never from page JavaScript.
local wm = "com.lab126.winmgr"
-- The F5.5 traces cluster on both sides of the old 800 ms cutoff.
-- Leave time for the final LIPC calls before the firmware's auto-release.
local holdMs = 1300
local waitMs = holdMs - 200

local function waitForPage(baseline, elapsed, interrupted, active, sample, stats)
    local previous
    while true do
        local left = waitMs - elapsed()
        if left <= 0 then break end
        -- Save X11 round trips while the old page is still visible. After
        -- the first change take the confirmation sample more promptly.
        local delay = stats.first and 20 or 40
        if interrupted(math.min(delay, left)) then return "interrupted" end
        if not active() then return "focus-lost" end
        local current = sample()
        if not current then return "sample-failed" end
        local changed, stable = 0, previous ~= nil
        for i=1,4 do
            if current[i] ~= baseline[i] then changed = changed + 1 end
            if previous and current[i] ~= previous[i] then stable = false end
        end
        stats.samples = stats.samples + 1
        stats.peak = math.max(stats.peak, changed)
        local ms = elapsed()
        if changed > 0 and not stats.first then stats.first = ms end
        if changed >= 2 and stable then
            if interrupted(0) then return "interrupted" end
            if not active() then return "focus-lost" end
            if elapsed() >= holdMs - 100 then return "too-late" end
            return "stable"
        end
        previous = current
    end
    if stats.peak == 0 then return "unchanged" end
    if stats.peak == 1 then return "single-band" end
    return "unstable"
end

local function connect()
    package.cpath = "/mnt/us/koreader/common/?.so"
    local h = assert(require("libopenlipclua").open_no_name())
    local function paused() return h:get_int_property(wm, "liglPause") end
    local function send(prop, value)
        local result, err = h:set_string_property(wm, prop, value)
        assert(result ~= false and not err, "property rejected")
    end
    local function trigger(id, fid, timeout, flags)
        send("createTrigger", string.format("%d:2:%d:%d:20:0:0:0:0:%d", id, fid, timeout, flags))
    end
    assert(type(paused()) == "number", "cannot read liglPause")
    local held
    local function release(id, direction)
        if held ~= id then return false end
        held = nil
        if paused() ~= 1 then return false end
        local wipe = false
        if direction then wipe = pcall(trigger, id, 18, 240, direction) end
        send("clearTrigger", string.format("1:%d:0", id))
        return true, wipe
    end
    local function begin(id)
        if paused() ~= 0 then return false end
        trigger(id, 0, holdMs, 0)
        if paused() ~= 1 then return false end
        held = id
        return true
    end
    local function full(width,height)
        if paused() ~= 0 then return false end
        send("liglFlash", string.format("0:0:%d:%d:7:0",width,height))
        return true
    end
    return {begin=begin,release=release,full=full,waitForPage=waitForPage,
            holding=function(id) return held == id and paused() == 1 end}
end
return connect
