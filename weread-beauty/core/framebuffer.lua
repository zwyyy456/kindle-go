-- i.MX Kindles. Like KOReader's refresh_k51 / refresh_rex, submit
-- partial updates directly to the EPDC. The browser owns the pixels: never
-- overwrite them. While LIGL is paused the panel still shows the old page.
local function driver()
    -- Only read the model prefix (KOReader frontend/device/kindle/device.lua).
    local f = assert(io.open("/proc/usid", "r"))
    local prefix = f:read(6)
    f:close()
    if not prefix or #prefix ~= 6 then return end
    if prefix:match("^[B9]") then
        local code = prefix:sub(3,4)
        if (" 24 1B 1D 1F 1C 20 D4 5A D5 D6 D7 D8 F2 17 60 F4 F9 62 61 5F "):find(" "..code.." ",1,true) then
            return "k51"
        end
    elseif prefix:sub(1,1) == "G" then
        local code = " "..prefix:sub(4,6).." "
        if (" 0G1 0G2 0G4 0G5 0G6 0G7 0KB 0KC 0KD 0KE 0KF 0KG 0LK 0LL "):find(code,1,true) then return "k51" end
        if (" 0PP 0T1 0T2 0T3 0T4 0T5 0T6 0T7 0TJ 0TK 0TL 0TM 0TN 102 103 16Q 16R 16S 16T 16U 16V "):find(code,1,true) then
            return "rex"
        end
    end
end

-- Frames 0x80..0x97 encode a validated direction, step count and delay.
-- Never accept coordinates, flags or arbitrary ioctl parameters from a page.
local function decode(op)
    local n = op:byte() - 128
    if n < 0 or n >= 24 then return end
    return n < 12 and ">" or "<", ({4,6,8,12})[math.floor(n%12/3)+1], ({5,10,20})[n%3+1]
end

local function sweep(width, direction, steps, delay, elapsed, interrupted, active, submit)
    for i=1,steps do
        if interrupted(i == 1 and 0 or delay) then return "interrupted" end
        if elapsed() + (steps-i)*delay >= 1200 then return "too-late" end
        if not active() then return "focus-lost" end
        -- Align internal edges to 8 pixels, keeping the last partial block.
        local k = direction == ">" and steps-i or i-1
        local left = 8*math.floor(width*k/(steps*8))
        local right = k+1 == steps and width or 8*math.floor(width*(k+1)/(steps*8))
        if not submit(left,right-left) then return "update-failed" end
    end
    return "complete"
end

local function open(width,height,kind)
    local ffi = require("ffi")
    local C = ffi.C
    kind = kind or assert(driver(), "unsupported i.MX Kindle")
    dofile("/mnt/us/koreader/ffi/linux_fb_h.lua")
    dofile("/mnt/us/koreader/ffi/mxcfb_kindle_h.lua")
    ffi.cdef[[
        int open(const char *, int, ...);
        int close(int);
        long pread(int, void *, unsigned long, long);
        int ioctl(int, unsigned long, void *);
    ]]
    -- Zelda and Rex use different ioctl sizes despite identical region fields.
    local cmd, layout
    if kind == "zelda" then
        cmd, layout = C.MXCFB_SEND_UPDATE_ZELDA, "struct mxcfb_update_data_zelda[1]"
    elseif kind == "rex" then
        cmd, layout = C.MXCFB_SEND_UPDATE_REX, "struct mxcfb_update_data_rex[1]"
    else
        assert(kind == "k51")
        cmd, layout = C.MXCFB_SEND_UPDATE, "struct mxcfb_update_data[1]"
    end
    local data = ffi.new(layout)
    assert(ffi.sizeof(data) == bit.band(bit.rshift(cmd,16),0x3fff), "unexpected update ABI")
    local fix = ffi.new("struct fb_fix_screeninfo[1]")
    local var = ffi.new("struct fb_var_screeninfo[1]")
    local fd = C.open("/dev/fb0", bit.bor(2,0x80000)) -- O_RDWR | O_CLOEXEC
    assert(fd >= 0, "cannot open fb0")
    local function geometry()
        if C.ioctl(fd,C.FBIOGET_FSCREENINFO,fix) ~= 0 or C.ioctl(fd,C.FBIOGET_VSCREENINFO,var) ~= 0 then return end
        local v,s = var[0],fix[0]
        if s.type == C.FB_TYPE_PACKED_PIXELS and v.bits_per_pixel == 8 and v.grayscale == 1 and
           v.xres == width and v.yres == height and width >= 600 and height >= width and height <= 2000 and
           v.xoffset == 0 and v.yoffset == 0 and s.line_length >= width and s.line_length <= 4096 and
           s.line_length*height <= s.smem_len then return s.line_length end
    end
    local stride = geometry()
    if not stride then C.close(fd); error("unsupported framebuffer layout") end
    local count = stride*16
    local buffer = ffi.new("uint8_t[?]",count)
    local function sample()
        local bands = {}
        for i=1,4 do
            local offset = stride*math.floor(height*i/5)
            if C.pread(fd,buffer,count,offset) ~= count then return end
            bands[i] = ffi.string(buffer,count)
        end
        return bands
    end
    if not sample() then C.close(fd); error("cannot sample framebuffer") end
    local function submit(left,w)
        ffi.fill(data,ffi.sizeof(data))
        local u = data[0]
        u.update_region.left,u.update_region.width,u.update_region.height = left,w,height
        u.update_mode,u.waveform_mode = C.UPDATE_MODE_PARTIAL,C.WAVEFORM_MODE_DU
        u.hist_bw_waveform_mode = C.WAVEFORM_MODE_DU
        u.hist_gray_waveform_mode = kind ~= "k51" and C.WAVEFORM_MODE_GC16 or C.WAVEFORM_MODE_GC16_FAST
        u.temp = kind ~= "k51" and C.TEMP_USE_AMBIENT or C.TEMP_USE_AUTO
        u.flags = C.EPDC_FLAG_FORCE_MONOCHROME
        return C.ioctl(fd,cmd,data) == 0
    end
    return {kind=kind, sample=sample, submit=submit, valid=function() return geometry() == stride end,
            close=function() C.close(fd) end}
end
return {open=open, decode=decode, sweep=sweep}
