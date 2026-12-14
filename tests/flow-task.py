"""Offline only. Run with uv run --with lupa python tests/flow-task.py."""
from pathlib import Path
from lupa import LuaRuntime

source = (Path(__file__).resolve().parents[1] / "hardware/yinerda/flow-readonly.candidate.lua").read_text()
# The portal's task field wraps this special syntax in a zero-argument function.
def task_code(s):
    return "return " + s.replace("function\n", "function()\n", 1)

LuaRuntime().execute(task_code(source))()  # Blank configuration must not even call sys.wait.
configured = source.replace('expectedImei = ""', 'expectedImei = "123456789012345"').replace(
    'instrument = ""', 'instrument = "fixture"').replace('uartId = nil', 'uartId = 7')
for mode in ("ok", "timeout", "wrong-device", "disconnected", "stale"):
    lua = LuaRuntime()
    lua.globals().mode = mode
    lua.execute("""
      sent, uart, cycles, stopped = {}, {}, 0, 0
      mobile = {imei=function() return mode=="wrong-device" and "999999999999999" or "123456789012345" end}
      sys = {wait=function(ms) if ms==60000 then cycles=cycles+1; coroutine.yield() end end}
      function PronetStopProRecCh(x) stopped=stopped+x end
      function UartStopProRecCh(x) stopped=stopped+x end
      function PronetGetNetSta(ch) assert(ch==1); return mode=="disconnected" and 0 or 1 end
      json = {encode=function(t) return t end}
      function PronetSetSendCh(ch,t) assert(ch==1); table.insert(sent,t) end
      string.fromHex=function(h) return h end
      string.toHex=function(s) return s end
      local buffer={}
      function UartGetRecChAndDel(n)
        assert(n==7)
        if mode=="stale" then return "stale" end
        return table.remove(buffer,1)
      end
      function UartSetSendCh(n,q)
        assert(n==7)
        table.insert(uart,q)
        if mode=="timeout" then return end
        if q=="010300000002C40B" then buffer={"01030441","946EA543F8"}
        elseif q=="01030004000285CA" then buffer={"01030440A422F8B732"}
        else error("unexpected request") end
      end
    """)
    lua.globals().run = lua.execute(task_code(configured))
    lua.execute("""
      local co=coroutine.create(run)
      local ok,reason=coroutine.resume(co)
      assert(ok,reason)
      if mode=="wrong-device" then
        assert(stopped==0 and #uart==0 and #sent==0 and coroutine.status(co)=="dead")
      elseif mode=="disconnected" then
        assert(#uart==0 and #sent==0)
      else
        assert(#sent==1 and stopped==2)
        local m=sent[1]
        assert(m.gateway_id==mobile.imei() and m.sensor_id=="fixture" and m.profile_version=="flow-01")
        assert(m.task_version=="fieldwater-flow-rtu-v1" and m.device_timestamp==nil)
        local r=m.payload.reads
        if mode=="timeout" then assert(#uart==1 and r[1].response=="" and r[2].error)
        elseif mode=="stale" then assert(#uart==0 and r[1].error and r[2].error)
        else
          assert(#uart==2 and r[1].response=="01030441946EA543F8" and r[2].response=="01030440A422F8B732")
          assert(coroutine.resume(co) and #sent==2 and m.message_id~=sent[2].message_id)
        end
      end
    """)
print("PASS: inert template, identity, offline, stale, timeout, fragmented replies and sequence")
