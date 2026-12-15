function
  -- FieldWater D100L2-Ym2 / MQTT 1. The water companion owns no UART.
  local rain=true
  local version=rain and "fw-rain-2" or "fw-water-1"
  local function call(fn)
    local ok,a,b=pcall(fn)
    if ok then return a,b end
    return nil
  end
  local function config(k)
    local s=call(function() return Procmds("config,get,"..k.."\r\n") end)
    if type(s)=="string" then return s:match("^%s*config,"..k..",ok,([^,%s]+)%s*$") end
    return nil
  end
  local function store(k,v)
    return call(function() fskv.set(k,v); return fskv.get(k)==v end)==true
  end
  local meter=string.fromHex("010300000001840A")
  if type(PronetStopProRecCh)~="function" or type(PronetGetRecChAndDel)~="function" or
     type(PronetSetSendCh)~="function" or type(PronetGetNetSta)~="function" then return end
  if rain and (type(UartStopProRecCh)~="function" or type(UartGetRecChAndDel)~="function" or
    type(UartSetSendCh)~="function" or type(string.toHex)~="function" or #meter~=8) then return end
  if PronetStopProRecCh(1)==false then return end
  if rain and UartStopProRecCh(1)==false then PronetStopProRecCh(0); return end
  local key=rain and "fw_rain_ack" or "fw_water_ack"
  local done=call(function() return fskv.get(key) end)
  local writable=store(key,done or "-")
  local boot,imei,seq,sample=nil,"",0,0
  local lastRead,lastTime,waitBoot,stopping=nil,0,true,false
  local nextAt=0
  local function report(raw,mid,result)
    local now=os.time()
    if now<1700000000 or #imei~=15 then
      if raw then PronetSetSendCh(1,raw) end
      return
    end
    boot=boot or now
    seq=seq+1
    local d={imei=imei,version=version,timestamp=now,boot=boot,seq=seq,reply=mid,result=result}
    local v=call(function() return tonumber(PerGetVbattV()) end)
    if v and v>=1000 and v<=6000 then d.module_mv=math.floor(v+0.5) end
    local q=call(function() return tonumber(mobile.csq()) end)
    if q and q>=0 and q<=31 then d.csq=math.floor(q) end
    local x,y=call(function() return GetLbs() end)
    x,y=tonumber(x),tonumber(y)
    if x and y and x~=0 and y~=0 and math.abs(x)<=180 and math.abs(y)<=85 then
      d.longitude=x; d.latitude=y
    end
    local ver=config("firmwarever")
    if ver and #ver<=64 and ver:match("^[%w_.%-]+$") then d.firmware=ver end
    d.uptime_ms=tonumber((config("nticks")))
    d.restart_minutes=tonumber((config("reboottime")))
    d.reboot_capable=writable and d.uptime_ms~=nil and not stopping
    local tag="FW1:"
    if raw then
      tag="FWR2:"
      sample=sample+1
      d.sample=sample
      local hex=string.toHex(raw)
      d.hex=hex:gsub("%s","")
      if #raw==7 and raw:sub(1,3)==string.char(1,3,2) then lastRead=seq; lastTime=now end
    elseif type(done)=="string" and #done==36 and d.uptime_ms and d.uptime_ms<120000 then
      d.completed=done
    end
    PronetSetSendCh(1,tag..json.encode(d))
    waitBoot=false
    nextAt=now+60
  end
  local function handle(raw)
    if stopping or type(raw)~="string" then return end
    if rain and raw==meter then lastRead=nil; UartSetSendCh(2,meter); return end
    if raw:sub(1,4)~="FW1:" or #raw>512 or not boot then return end
    local c=json.decode(raw:sub(5))
    local now=os.time()
    if type(c)~="table" or #imei~=15 or c.imei~=imei or c.boot~=boot or
       type(c.id)~="string" or #c.id~=36 or not c.id:match("^[a-f0-9%-]+$") or c.id==done or
       type(c.expires)~="number" or c.expires<=now or c.expires>now+45 then return end
    if c.action=="refresh" then report(nil,c.id,"ok"); return end
    if not writable or not tonumber((config("nticks"))) then return end
    if rain then
      if c.action~="restart" or not lastRead or c.snapshot~=lastRead or lastRead~=seq or
         now<lastTime or now-lastTime>12 then report(nil,c.id,"failed"); return end
    elseif c.action=="interval" then
      local m=c.minutes
      if type(m)~="number" or m~=math.floor(m) or (m~=0 and (m<60 or m>65535)) then return end
    elseif c.action~="restart" then return end
    if not store(key,c.id) then report(nil,c.id,"failed"); return end
    lastRead=nil
    stopping=now+20
    call(function() report(nil,c.id,"accepted") end)
    sys.wait(600)
    local ok=call(function()
      if c.action=="interval" then
        local r=Procmds("config,set,reboottime,"..string.format("%d",c.minutes).."\r\n")
        if not r:match("^%s*config,reboottime,ok%s*$") then return false end
        return Procmds("config,set,save\r\n"):match("^%s*config,save,ok%s*$")
      end
      return Procmds("config,set,reboot\r\n"):match("^%s*config,reboot,ok%s*$")
    end)
    if not ok then
      stopping=false
      store(key,"-")
      report(nil,c.id,"failed")
    end
  end
  while true do
    call(function()
      if #imei~=15 then imei=tostring(mobile.imei() or "") end
      if stopping and os.time()>=stopping then
        stopping=false
        store(key,"-")
      end
      handle(PronetGetRecChAndDel(1))
      if rain then
        local raw=UartGetRecChAndDel(2)
        if type(raw)=="string" and #raw>0 then
          if not pcall(report,raw) then PronetSetSendCh(1,raw) end
        end
      end
      if (waitBoot or not rain) and os.time()>=nextAt and PronetGetNetSta(1)==1 then
        nextAt=os.time()+5
        report()
      end
    end)
    sys.wait(50)
  end
end
