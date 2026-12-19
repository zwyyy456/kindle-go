-- Run from local-proxy/ with LuaJIT. No framebuffer or window system required.
local fb = dofile("../core/framebuffer.lua")
local function zero() return 0 end
local function yes() return true end
local function no() return false end

-- Protocol values sent by the Go display handler. Edge-to-edge coverage,
-- including the final unaligned strip, in both reading directions.
for _,code in ipairs({138,150}) do
    local direction,steps,delay = fb.decode(string.char(code))
    local forward = code == 138
    assert(direction == (forward and ">" or "<") and steps == 12 and delay == 10)
    for _,width in ipairs({758,1072,1264}) do
        local boundary, updates, ms = forward and width or 0, 0, 0
        local function poll(t) ms = ms+t; return false end
        local function submit(left,w)
            assert(w > 0 and left >= 0 and left+w <= width)
            assert((forward and left+w or left) == boundary)
            boundary = forward and left or left+w
            updates = updates+1
            return true
        end
        assert(fb.sweep(width,direction,steps,delay,zero,poll,yes,submit) == "complete")
        assert(boundary == (forward and 0 or width) and updates == 12 and ms == 110)
    end
end
assert(not fb.decode(">") and not fb.decode(string.char(152)))
local calls = 0
local function submit() calls=calls+1; return true end
local function interrupted() return calls == 3 end
assert(fb.sweep(758,">",12,10,zero,interrupted,yes,submit) == "interrupted" and calls == 3)
assert(fb.sweep(758,">",12,10,zero,no,no,submit) == "focus-lost" and calls == 3)
assert(fb.sweep(758,">",12,20,function() return 1000 end,no,yes,submit) == "too-late" and calls == 3)
assert(fb.sweep(758,">",12,10,zero,no,yes,no) == "update-failed")
print("PASS: i.MX strip coverage, direction, timing, cancellation and refresh failure")
