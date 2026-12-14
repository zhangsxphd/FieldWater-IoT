function
  -- Offline candidate for an isolated, single-meter DTU. Inert until configured.
  -- Confirm firmware task API, UART mapping, external supply, meter protocol,
  -- address 1 and m³/h + m³. Do not enable in an existing shared group.
  local expectedImei = ""
  local instrument = ""
  local uartId = nil
  local version = "flow-01"
  if #expectedImei ~= 15 or not expectedImei:match("^%d+$")
      or not instrument:match("^[%w][%w_.%-]*$") or #instrument > 100
      or type(uartId) ~= "number" or uartId < 1 or uartId % 1 ~= 0 then return end
  sys.wait(5000)
  if tostring(mobile.imei()) ~= expectedImei then return end
  -- Global firmware switches. No network input, relays, power or register writes.
  if PronetStopProRecCh(1) == false or UartStopProRecCh(1) == false then return end

  local function read(request)
    -- Stop on unexpected traffic instead of attributing a stale reply to a new read.
    if UartGetRecChAndDel(uartId) ~= nil then return {error="unexpected_traffic"} end
    if UartSetSendCh(uartId, string.fromHex(request)) == false then
      return {request=request, error="send_failed"}
    end
    local response = ""
    for i = 1, 30 do
      sys.wait(50)
      local part = UartGetRecChAndDel(uartId)
      if part then
        response = response .. string.toHex(part):gsub("%s+", "")
        if #response > 256 then break end
      end
    end
    return {request=request, response=response}
  end

  local seq = 0
  local function cycle()
    if PronetGetNetSta(1) ~= 1 then return end
    local epoch = os.time()
    if type(epoch) ~= "number" or epoch < 1767225600 then return end
    seq = seq + 1
    local first = read("010300000002C40B")
    local second = {error="first_read_incomplete"}
    if first.response and #first.response == 18 then
      second = read("01030004000285CA")
    end
    local report = {
      protocol_version="1.0", task_version="fieldwater-flow-rtu-v1",
      source="device", test_mode=false, gateway_id=expectedImei,
      sensor_type="electromagnetic_flow", sensor_id=instrument, profile_version=version,
      message_id=instrument .. "-" .. tostring(epoch) .. "-" .. tostring(seq), sequence=seq,
      payload={reads={first,second}}
    }
    -- The clock and time zone on this firmware are not yet validated.
    -- Leave device_timestamp absent. The message ID is not a measurement time.
    local data = json.encode(report)
    if data and PronetGetNetSta(1) == 1 then PronetSetSendCh(1, data) end
  end
  while true do
    local ok = pcall(cycle)
    if not ok then log.info("field-flow", "cycle_failed") end
    sys.wait(60000)
  end
end
