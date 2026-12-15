"""Isolated test: uv run --with lupa python tests/rain-task.py"""
from pathlib import Path
from lupa import LuaRuntime

src = (Path(__file__).resolve().parents[1] / "hardware/yinerda/fieldwater-rain-v1.lua").read_text()
lua = LuaRuntime()
lua.execute(r"""
  now,queue,out,voltage = 1800000000, {}, {}, 3611
  sys={wait=function(ms) assert(ms==50); coroutine.yield() end}
  os.time=function() return now end
  mobile={imei=function() return "123456789012340" end}
  json={encode=function(d) last=d; return "json" end}
  string.toHex=function(s) return s:gsub(".",function(c) return string.format("%02X ",c:byte()) end) end
  function UartStopProRecCh(on) assert(on==1) end
  function UartGetRecChAndDel(i) assert(i==2); return table.remove(queue,1) end
  function PerGetVbattV() return voltage end
  function PronetSetSendCh(i,d) assert(i==1); out[#out+1]=d end
  function step(s)
    queue[1]=s
    assert(coroutine.resume(co))
  end
""")
lua.execute("task="+src.replace("function\n","function()\n",1))
lua.execute(r"""
  co=coroutine.create(task)
  step()
  assert(#out==0)
  local raw=string.char(1,3,2,0,10,56,67)
  step(raw)
  assert(out[1]=="FWR1:json" and last.hex=="010302000A3843" and last.module_mv==3611)
  assert(last.seq==1 and last.boot==now and last.timestamp==now)
  now=now+300; voltage=0; step(raw)
  assert(last.seq==2 and last.boot==now-300 and last.timestamp==now and not last.module_mv)
  now=0; step(raw); step()
  assert(#out==3 and out[3]==raw)
""")
print("Rain uplink task OK")
