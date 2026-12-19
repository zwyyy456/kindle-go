-- Replay the X11 and LIPC protocol without touching device processes.
-- Run from weread-beauty with Lua 5.4+.
local function check(mode, commands, rejectHome, chrome, imx, rejectDriver, sizing)
    local messages, replies, files = {}, {}, {}
    local function record(s) messages[#messages+1] = s end
    local names = {
        [1]="N:application_ID:com.lab126.browser",
        [2]="N:titleBar_PAIRID:1",
        [3]="N:bottomBar_KIWI"
    }
    local windows = {}
    for i=0,3 do
        windows[i]={width=600,height=i<2 and 800 or 50,x=0,y=i==3 and 750 or 0,map_state=2}
    end
    if chrome then
        names[1]=names[1]..chrome
        windows[1].y,windows[1].height=112,688
    end
    local oldName=names[1]
    local focus, ticks, nextOp = chrome and 9 or 1,0,1
    if sizing then
        windows[1].width,windows[1].height=1200,1600
        if sizing=="background" then focus=4 end
    end
    local function noop() end
    local ffi = {cdef=noop,cast=noop,string=function(v) return v end}
    function ffi.new(name,value)
        if value then return value end
        return {[0]={}}
    end
    local x = {
        XOpenDisplay=function() return 1 end, XDefaultRootWindow=function() return 0 end,
        XSetErrorHandler=noop,XInternAtom=function() return 1 end,XCloseDisplay=noop,XFree=noop,
        XGetInputFocus=function(_,f) f[0]=focus end,
        XQueryTree=function(_,id,_,parent,list,n)
            if id~=0 then
                parent[0]=id==9 and 1 or 0
                list[0]=nil
                n[0]=0
                return 1
            end
            list[0]={[0]=1,2,3}; n[0]=3; return 1
        end,
        XGetWindowAttributes=function(_,id,a) a[0]=windows[id]; return 1 end,
        XGetWindowProperty=function(_,id,_,_,_,_,_,_,bits,n,left,buf)
            bits[0],n[0],left[0],buf[0]=8,#names[id],0,names[id]
            return 0
        end,
        XMapWindow=function(_,id) record("map"..id); windows[id].map_state=2 end,
        XUnmapWindow=function(_,id) assert(not chrome); windows[id].map_state=0 end,
        XMoveResizeWindow=function(_,id,x,y,w,h)
            assert(id==1 and focus==1 and x==0 and y==0 and w==600 and h==800)
            assert(windows[2].map_state==0 and windows[3].map_state==0)
            assert(sizing and not table.concat(messages):find("resize"))
            record("resize")
            if sizing=="oversize" then windows[id].width,windows[id].height=w,h end
        end,
        XChangeProperty=function(_,id,atom,typ,fmt,how,s,n)
            assert(chrome and id==1 and fmt==8 and how==0 and n==#s)
            names[id]=s
            local full=s:find("_PC:N",1,true)
            if not rejectHome then windows[id].height,windows[id].y=full and 800 or 688,full and 0 or 112 end
            record(full and "fit" or "restore")
        end,
        XSync=function() record("sync") end
    }
    ffi.load=function() return x end
    ffi.C={
        poll=function() return imx and 0 or 1 end,
        read=function(_,b)
            if nextOp>#commands then return 0 end
            if sizing=="automatic" and nextOp==3 then
                windows[1].width,windows[1].height=600,800
            end
            b[0]=commands:byte(nextOp)
            nextOp=nextOp+1
            return 1
        end,
        write=function(_,b) replies[#replies+1]=b[0]; return 1 end,
        usleep=function()
            if focus~=1 then
                ticks=ticks+1
                if ticks==3 then windows[3].y=740; windows[3].height=60 end
            end
        end
    }
    local function open(path,access)
        if path=='/proc/uptime' then return {read=function() return 1 end,close=noop} end
        if path:find("lab126_ligl",1,true) then
            local api="createTrigger clearTrigger TRIGGER_TYPE_CLIENT_SIGNAL = 2 s_fid_map = {"..
                      ("ligl.FLASH_MODE.X,"):rep(17).."ligl.FLASH_MODE.WIPE}"
            return {read=function() return api end,close=noop}
        end
        if access=="r" and not files[path] then return nil end
        files[path]=files[path] or ""
        return {
            write=function(_,...) files[path]=files[path]..table.concat({...}); return true end,
            lines=function() return files[path]:gmatch("[^\n]+") end,close=function() return true end
        }
    end
    local function execute(cmd)
        assert(not chrome or not cmd:find("pillow",1,true))
        if cmd:find("booklet.home",1,true) then
            record("home")
            if rejectHome then return 1 end
            focus=4
        end
        return 0
    end
    local env=setmetatable({
        arg={mode,chrome and "mesquite"}, jit={off=noop}, require=function() return ffi end,
        io={open=open,stderr={write=noop,flush=noop}},
        os={getenv=function(k)
                if k=="WB_IMX" then return imx end
                if k=="WB_MTK_STEPS" then return not imx and "12" end
                return "/tmp/test"
            end,
            execute=execute, remove=function(path) files[path]=nil end},
        dofile=function(path)
            if path=="framebuffer.lua" then
                return {
                    open=function(w,h,kind)
                        assert(imx and kind==imx and w==600 and h==800)
                        if rejectDriver then error("unsupported framebuffer layout") end
                        return {kind=kind, valid=function() return true end,
                            sample=function() return {1,2,3,4} end,
                            close=function() record("close") end}
                    end,
                    sweep=function(_,direction,steps,delay,_,_,owned)
                        assert(steps==12 and delay==10 and owned())
                        record("sweep"..direction)
                        return "complete"
                    end
                }
            end
            assert(path=="turn.lua")
            return function() return {
                begin=function(id) assert(id==1); record("pause"); return true end,
                holding=function(id) return id==1 end,
                waitForPage=function() return "stable" end,
                release=function(id,dir) assert(id==1 and not dir); record("release"); return true end
            } end
        end
    },{__index=_G})
    assert(loadfile("core/screen.lua","t",env))()
    local events=table.concat(messages,",")
    if sizing then
        local resized=sizing=="oversize" or sizing=="rejected"
        assert((events:find("resize",1,true)~=nil)==resized,events)
        local fits=sizing=="oversize" or sizing=="automatic"
        assert(replies[1]==0 and replies[#commands-1]==(fits and 1 or 0),events)
        assert(replies[#commands]==1 and events:find("map2,map3,sync",1,true),events)
        return
    end
    if imx then
        assert(replies[1]==1,events)
        if rejectDriver then
            assert(replies[2]==0 and not events:find("pause"),events)
        else
            assert(events:find("pause,sweep>,release,pause,sweep<,release,pause,sweep>,release,pause,sweep<,release,pause,release,pause,release,close",1,true),events)
        end
        return
    end
    if chrome then
        assert(replies[1]==(rejectHome and 0 or 1),events)
        assert(names[1]==oldName and not files["/tmp/test/chrome"],events)
        assert(events:find("fit",1,true) and events:find("restore",1,true),events)
        assert(not events:find("pause") and not events:find("map"),events)
        if commands=="?h" then assert(replies[2]==1 and events:find("home"),events) end
        return
    end
    assert(events:find("map2,map3,sync",1,true),events)
    if commands=="?h" then
        assert(events:find("pause,map2,map3,sync,home,release",1,true),events)
        assert(replies[2]==(rejectHome and 0 or 1))
        if not rejectHome then assert(ticks==5,"released before bottom bar settled") end
    else
        assert(not events:find("home") and not events:find("pause"),events)
    end
end
for _,sizing in ipairs({"automatic","oversize","rejected","background"}) do
    check("session",string.rep("?",12).."r",false,nil,nil,nil,sizing)
end
print("PASS: automatic layout, one-shot resize, rejected resize and background window")
for _,imx in ipairs({"rex","zelda"}) do
    check("session","?><bnbpbcb",false,nil,imx)
    check("session","?>",false,nil,imx,true)
end
check("proxy","?h",false,"_PC:TS")
check("proxy","?r",false,"_ASB:1")
check("proxy","?",false,"_PC:T")
check("proxy","?",true,"_PC:TS")
for _,mode in ipairs({"session","proxy"}) do
    check(mode,"?h")
    check(mode,"?h",true)
    check(mode,"?r")
end
print("PASS: i.MX session turns, failed probe, batched bar restore, Home transition, rejected Home and passive exit")
