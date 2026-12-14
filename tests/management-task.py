"""Run offline with uv run --with lupa python tests/management-task.py."""
from pathlib import Path
from lupa import LuaRuntime

src = (Path(__file__).resolve().parents[1] / "hardware/yinerda/fieldwater-flow-management.lua").read_text()
lua = LuaRuntime()
lua.execute(r'''
  now, sent, log, uart, storage = 1800000000, {}, {}, {}, {}
  mid="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
  imei="123456789012340"
  os.time=function() return now end
  sys={wait=function(ms) if ms==50 then coroutine.yield() end end}
  fskv={get=function(k) return storage[k] end, set=function(k,v) storage[k]=v end}
  mobile={imei=function() return imei end,csq=function() return 0 end}
  json={encode=function(d) sent[#sent+1]=d; return "test" end,decode=function() return cmd end}
  string.fromHex=function(hex) return (hex:gsub("..",function(s) return string.char(tonumber(s,16)) end)) end
  function PronetStopProRecCh(on) assert(on==1) end
  function PronetGetRecChAndDel(i) local v=down; down=nil; return v end
  function PronetGetNetSta(i) return 1 end
  function PronetSetSendCh(i,s) assert(i==1 and s=="FW1:test") end
  function UartSetSendCh(i,d) assert(i==2); uart[#uart+1]=d end
  function PerGetVbattV() return 3700 end
  function PerGetAdcGatherValByAdcId(i) if i==0 then return 12000 end end
  function GetLbs() return "118.12","32.13" end
  function Procmds(s)
    if s=="config,get,nticks\r\n" then return "config,nticks,ok,1000\r\n" end
    if s=="config,get,reboottime\r\n" then return "config,reboottime,ok,1440\r\n" end
    if s:match("^config,set,") then
      log[#log+1]=s; return "config,"..s:match("^config,set,(%w+)")..",ok\r\n"
    end
  end
  function start()
    co=coroutine.create(task)
    step()
  end
  function step(d)
    down=d
    local ok,e=coroutine.resume(co)
    assert(ok,e); assert(coroutine.status(co)=="suspended")
  end
''')
lua.globals().task = lua.execute('return ' + src.replace("function\n","function()\n",1))
lua.execute(r'''
  start()
  assert(sent[1].boot==1 and sent[1].csq==0 and sent[1].module_mv==3700 and sent[1].input_mv==12000)
  assert(sent[1].longitude==118.12 and sent[1].latitude==32.13 and sent[1].uptime_ms==1000)
  step(string.fromHex("010300000002C40B")); step(string.fromHex("01030004000285CA"))
  step("other"); step("config,set,reboot\r\n")
  assert(#uart==2 and #log==0)
  cmd={id=mid,imei=imei,action="restart",boot=2,expires=now+30}
  step("FW1:test"); cmd.boot=1; cmd.expires=now-1; step("FW1:test")
  cmd.expires=now+30; cmd.action="interval"; cmd.minutes=1; step("FW1:test")
  cmd.action="other"; step("FW1:test")
  assert(#log==0)
  cmd.action="refresh"; step("FW1:test"); assert(sent[#sent].result=="ok")
  cmd.action="restart"; step("FW1:test"); step("FW1:test")
  assert(#log==1 and log[1]=="config,set,reboot\r\n" and sent[#sent].result=="accepted")
  now=now+4; start()
  assert(sent[#sent].boot==2 and sent[#sent].completed==mid)
  step("FW1:test"); assert(#log==1)
  cmd.id="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"; cmd.boot=2; cmd.action="interval"; cmd.minutes=1440
  step("FW1:test")
  assert(#log==3 and log[2]=="config,set,reboottime,1440\r\n" and log[3]=="config,set,save\r\n")
  assert(#uart==2)
''')
print("PASS: offline management task, meter allowlist, state, command binding, expiry, restart and interval")
