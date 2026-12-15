function
  -- FieldWater rain v1 / D100L2-Ym2 / RS485 UART 2 to MQTT 1.
  -- Keep native read-only downlink. No commands, writes or extra heartbeats.
  if type(UartStopProRecCh)~="function" or type(UartGetRecChAndDel)~="function" or
     type(PronetSetSendCh)~="function" or type(string.toHex)~="function" then return end
  if UartStopProRecCh(1)==false then return end
  local boot,seq=nil,0
  local function wrap(raw)
    local now=os.time()
    local id=tostring(mobile.imei() or "")
    if now<1700000000 or #id~=15 then return raw end
    if not boot then boot=now end
    seq=seq+1
    local hex=string.toHex(raw)
    hex=hex:gsub("%s","")
    if #hex~=#raw*2 then return raw end
    local d={imei=id,boot=boot,seq=seq,timestamp=now,hex=hex}
    local ok,v=pcall(function() return tonumber(PerGetVbattV()) end)
    if ok and v and v>=1000 and v<=6000 then d.module_mv=math.floor(v+0.5) end
    return "FWR1:"..json.encode(d)
  end
  while true do
    pcall(function()
      local raw=UartGetRecChAndDel(2)
      if type(raw)=="string" and #raw>0 then
        local ok,data=pcall(wrap,raw)
        PronetSetSendCh(1,ok and data or raw)
      end
    end)
    sys.wait(50)
  end
end
