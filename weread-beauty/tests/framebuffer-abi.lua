-- Exercise the shared driver's ioctl selection without opening a device.
-- Constants and 32-bit struct sizes from KOReader ffi/mxcfb_kindle_h.lua.
local sizes = {["struct mxcfb_update_data_rex[1]"]=80, ["struct mxcfb_update_data_zelda[1]"]=88}
local function check(kind,width,height,expected)
    local function noop() end
    local C = {
        MXCFB_SEND_UPDATE_REX=1079002670, MXCFB_SEND_UPDATE_ZELDA=1079526958,
        FBIOGET_FSCREENINFO=1,FBIOGET_VSCREENINFO=2,FB_TYPE_PACKED_PIXELS=0,
        TEMP_USE_AMBIENT=4096, WAVEFORM_MODE_DU=1, WAVEFORM_MODE_GC16=2, UPDATE_MODE_PARTIAL=0,
        EPDC_FLAG_FORCE_MONOCHROME=2,open=function() return 3 end,close=noop,
        pread=function(_,_,count) return count end
    }
    local sent = false
    function C.ioctl(fd,cmd,data)
        assert(fd==3)
        if cmd==1 then
            data[0]={type=0,line_length=width,smem_len=width*height}
        elseif cmd==2 then
            data[0]={xres=width,yres=height,xoffset=0,yoffset=0,bits_per_pixel=8,grayscale=1}
        else
            local u=data[0]
            assert(cmd==expected and u.temp==4096 and u.update_mode==0 and u.waveform_mode==1)
            assert(u.update_region.left==8 and u.update_region.width==16 and u.update_region.height==height)
            assert(u.hist_gray_waveform_mode==2 and u.flags==2)
            sent=true
        end
        return 0
    end
    local ffi = {C=C,cdef=noop,fill=noop,string=function() return "band" end,
        new=function(t) return {[0]={update_region={}},size=sizes[t]} end,
        sizeof=function(data) return assert(data.size) end}
    local env = setmetatable({require=function() return ffi end,dofile=noop,
        bit={band=function(x,y) return x&y end,bor=function(x,y) return x|y end,
             rshift=function(x,y) return x>>y end}}, {__index=_G})
    local fb = assert(loadfile("core/framebuffer.lua","t",env))().open(width,height,kind)
    assert(fb.valid() and fb.submit(8,16) and sent)
    fb.close()
end
check("rex",1072,1448,1079002670)
check("zelda",1264,1680,1079526958)
print("PASS: Rex and Zelda update structures, geometry and partial refresh requests")
