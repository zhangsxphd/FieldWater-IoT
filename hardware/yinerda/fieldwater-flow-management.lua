function
  -- FieldWater fw-dtu-1 | D100L1-Ym2 | MQTT 1 | RS485 UART 2.
  -- Only the two fixed station-1 meter reads may reach the serial port.
  local function try(fn)
    local ok, a, b = pcall(fn)
    if ok then return a,b end
    return nil
  end
  local function store(k,v)
    return try(function() fskv.set(k,v); return fskv.get(k) == v end) == true
  end
  local function config(key)
    local result = try(function() return Procmds("config,get,"..key.."\r\n") end)
    if type(result)=="string" then return result:match("^%s*config,"..key..",ok,([^,%s]+)%s*$") end
    return nil
  end
  local function issue(key,arg)
    local result = try(function() return Procmds("config,set,"..key..(arg or "").."\r\n") end)
    return type(result)=="string" and result:match("^%s*config,"..key..",ok%s*$") ~= nil
  end
  local function sample(fn,max)
    local n=tonumber((try(fn)))
    if n and n>=0 and n<=max then return math.floor(n+0.5) end
  end
  local function adc(i)
    return sample(function() return PerGetAdcGatherValByAdcId(i) end,65535)
  end
  local read1=string.fromHex("010300000002C40B")
  local read2=string.fromHex("01030004000285CA")
  if type(read1)~="string" or #read1~=8 or type(read2)~="string" or #read2~=8 or
      type(UartSetSendCh)~="function" or type(PronetGetRecChAndDel)~="function" or
      type(PronetSetSendCh)~="function" or type(PronetStopProRecCh)~="function" then return end

  -- Intercept downlink only. Leave native RS485 to MQTT uplink and packet framing intact.
  if PronetStopProRecCh(1)==false then return end
  local bootKey, markKey="fw_flow_boot1","fw_flow_restart1"
  local previous=try(function() return fskv.get(bootKey) end)
  local boot=(tonumber(previous) or 0)+1
  local persistent=store(bootKey,tostring(boot))
  local completed=try(function() return fskv.get(markKey) end)
  if not persistent then boot=math.max(os.time(),1) end
  local seq,nextAt,imei=0,0,""
  local restarting=false
  local function report(mid,result)
    local now=os.time()
    if #imei~=15 or now<1700000000 or PronetGetNetSta(1)~=1 then return end
    seq=seq+1
    local d={version="fw-dtu-1",imei=imei,timestamp=now,boot=boot,seq=seq,reply=mid,result=result}
    d.module_mv=sample(function() return PerGetVbattV() end,6000)
    if d.module_mv==0 then d.module_mv=nil end
    d.input_mv=adc(0)
    if d.input_mv and d.input_mv>36000 then d.input_mv=nil end
    -- Unmapped ADC readings are diagnostic only until confirmed on this hardware.
    d.adc2=adc(2)
    d.adc3=adc(3)
    d.csq=sample(function() return mobile.csq() end,31)
    d.uptime_ms=tonumber((config("nticks")))
    d.restart_minutes=tonumber((config("reboottime")))
    d.reboot_capable=persistent and d.uptime_ms~=nil and not restarting
    local ver=config("firmwarever")
    if ver and #ver<=64 and ver:match("^[%w_.%-]+$") then d.firmware=ver end
    local x,y=try(function() return GetLbs() end)
    x,y=tonumber(x),tonumber(y)
    if x and y and x~=0 and y~=0 and math.abs(x)<=180 and math.abs(y)<=85 then
      d.longitude=x; d.latitude=y
    end
    if persistent and type(completed)=="string" and #completed==36 and d.uptime_ms and d.uptime_ms<120000 then
      d.completed=completed
    end
    local payload=json.encode(d)
    if type(payload)=="string" then PronetSetSendCh(1,"FW1:"..payload) end
    nextAt=now+60
  end
  local lastId
  local function command(data)
    if data==read1 or data==read2 then UartSetSendCh(2,data); return end
    if type(data)~="string" or #data>512 or data:sub(1,4)~="FW1:" or restarting then return end
    local c=json.decode(data:sub(5))
    local now=os.time()
    if type(c)~="table" or c.imei~=imei or c.boot~=boot or #imei~=15 or
      type(c.id)~="string" or #c.id~=36 or not c.id:match("^[a-f0-9%-]+$") or c.id==lastId or
      type(c.expires)~="number" or c.expires<=now or c.expires>now+60 then return end
    if c.action=="refresh" then report(c.id,"ok"); return end
    if not persistent or (c.action~="restart" and c.action~="interval") then return end
    local m=c.minutes
    if c.action=="interval" and (type(m)~="number" or m~=math.floor(m) or (m~=0 and (m<60 or m>65535))) then return end
    if c.id==completed or not tonumber((config("nticks"))) or not store(markKey,c.id) then
      report(c.id,"failed"); return
    end
    lastId=c.id
    restarting=true
    try(function() report(c.id,"accepted") end)
    sys.wait(450)
    local ok=false
    if c.action=="interval" then
      if issue("reboottime",","..string.format("%d",m)) then ok=issue("save") end
    else
      ok=issue("reboot")
    end
    if not ok then
      restarting=false
      store(markKey,"failed")
      report(c.id,"failed")
    end
  end
  while true do
    try(function()
      if #imei~=15 then imei=tostring(mobile.imei() or "") end
      local raw=PronetGetRecChAndDel(1)
      if raw then command(raw) end
      if os.time()>=nextAt and PronetGetNetSta(1)==1 then
        nextAt=os.time()+5
        report()
      end
    end)
    sys.wait(50)
  end
end
