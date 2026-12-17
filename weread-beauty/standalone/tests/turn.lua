local calls, paused = {},0
local h = {}
function h:get_int_property(s,p)
    assert(s == "com.lab126.winmgr" and p == "liglPause")
    return paused
end
function h:set_string_property(s,p,v)
    assert(s == "com.lab126.winmgr")
    if p == "createTrigger" then paused = 1 end
    if p == "clearTrigger" then paused = 0 end
    calls[#calls+1] = v
end
package.preload.libopenlipclua = function() return {open_no_name = function() return h end} end
local r = dofile("fullscreen/turn.lua")()
assert(r.begin(29) and not r.begin(29) and calls[1]=="29:2:0:1300:20:0:0:0:0:0")
assert(not r.release(30,4) and paused==1)
assert(r.release(29,8) and calls[2]=="29:2:18:240:20:0:0:0:0:8" and calls[3]=="1:29:0")
assert(r.begin(29) and r.release(29,4) and calls[5]=="29:2:18:240:20:0:0:0:0:4")
assert(r.begin(29) and r.release(29) and calls[8]=="1:29:0")
assert(r.full(1236,1648) and calls[9]=="0:0:1236:1648:7:0")
assert(r.full(1072,1448) and calls[10]=="0:0:1072:1448:7:0")
assert(r.begin(29))
local send = h.set_string_property
function h:set_string_property(s,p,v)
    if p == "createTrigger" then return false end
    return send(self,s,p,v)
end
local released, wipe = r.release(29,8)
assert(released and not wipe and paused == 0)
print("LIPC command checks OK")

local old, page = {1,2,3,4}, {1,5,3,6}
local function check(expected, pixels, interrupt, focus)
    local ms, stats = 0, {peak=0,samples=0}
    local function elapsed() return ms end
    local function poll(delay)
        assert(delay >= 0 and delay <= 40)
        ms = ms + delay
        return interrupt and interrupt(ms,delay)
    end
    local function sample()
        local bands, cost = pixels(ms)
        ms = ms + (cost or 0)
        return bands
    end
    local reason = r.waitForPage(old,elapsed,poll,focus or function() return true end,sample,stats)
    assert(reason == expected,reason)
    return ms,stats
end
for _,at in ipairs({610,730,790,810,840,1050}) do
    local ms,stats = check("stable",function(t) return t >= at and page or old end)
    assert(stats.first >= at and stats.peak == 2 and ms == stats.first+20 and ms <= at+60)
end
local ms,stats = check("unchanged",function() return old end)
assert(ms == 1100 and not stats.first and stats.peak == 0)
check("single-band",function() return {1,2,3,6} end)
check("unstable",function(t) return {t,t,3,4} end)
check("sample-failed",function() return nil end)
check("focus-lost",function() error("sample after losing focus") end,nil,function() return false end)
check("interrupted",function() return old end,function(t) return t >= 320 end)
check("interrupted",function() return page end,function(_,delay) return delay == 0 end)
check("too-late",function(t) return page,t > 40 and 1150 or 0 end)
print("Turn timing, stability and interruption checks OK")
