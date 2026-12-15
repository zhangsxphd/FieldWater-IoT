"""Offline DTU management and rain checkpoint interlock. No network or hardware."""
from pathlib import Path
from lupa import LuaRuntime

source = (Path(__file__).resolve().parents[1] / "hardware/yinerda/fieldwater-rain.lua").read_text()
for mode in ("rain", "water"):
    lua = LuaRuntime()
    task = source if mode == "rain" else source.replace("local rain=true", "local rain=false")
    lua.globals().task = lua.execute('return ' + task.replace("function\n","function()\n",1))
    lua.globals().rain_mode = mode == "rain"
    lua.execute(r"""
      now,cmds,serial,out,kv=1800000000,{},{},{},{}
      imei="123456789012340"
      os.time=function() return now end
      sys={wait=function(ms) if ms==50 then coroutine.yield() end end}
      fskv={get=function(k) return kv[k] end,set=function(k,v) kv[k]=v end}
      mobile={imei=function() return imei end,csq=function() return 15 end}
      string.toHex=function(s) return s:gsub(".",function(c) return string.format("%02X ",c:byte()) end) end
      string.fromHex=function(s) return (s:gsub("..",function(v) return string.char(tonumber(v,16)) end)) end
      json={encode=function(d) last=d;return "json" end,decode=function(s) return command end}
      function UartStopProRecCh(on) assert(rain_mode and on==1) end
      function UartGetRecChAndDel(i) local x=up; up=nil; return x end
      function UartSetSendCh(i,v) assert(rain_mode and i==2); serial[#serial+1]=v end
      function PronetStopProRecCh(on) assert(on==1) end
      function PronetGetRecChAndDel(i) local x=down; down=nil;return x end
      function PronetGetNetSta(i) return 1 end
      function PronetSetSendCh(i,s) out[#out+1]=s end
      function PerGetVbattV() return 3856 end
      function GetLbs() return "118.12","32.13" end
      function Procmds(s)
        local k=s:match("^config,get,(%w+)")
        if k then return "config,"..k..",ok,"..({nticks="2000",firmwarever="TEST",reboottime="0"})[k].."\r\n" end
        cmds[#cmds+1]=s
        return "config,"..s:match("^config,set,(%w+)")..",ok\r\n"
      end
      function step(data,bytes)
        down,up=data,bytes
        local ok,err=coroutine.resume(co)
        assert(ok,err)
      end
      function start() co=coroutine.create(task); step() end
      start()
      assert(out[1]=="FW1:json" and last.module_mv==3856 and last.firmware=="TEST")
      assert(last.longitude==118.12 and last.latitude==32.13 and last.csq==15 and last.reboot_capable)
      assert(last.version==(rain_mode and "fw-rain-2" or "fw-water-1"))
      command={action="refresh",id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",imei=imei,expires=now+20,boot=now}
      step("FW1:cmd"); assert(last.reply==command.id and last.result=="ok")
      step("other"); step(string.fromHex("01060000000089ca"))
      local request=string.fromHex("010300000001840A")
      step(request)
      command.action="restart"
      if rain_mode then
        assert(#serial==1 and serial[1]==request)
        step("FW1:cmd"); assert(#cmds==0 and last.result=="failed")
        step(nil,string.fromHex("010302000a3843"))
        assert(out[#out]=="FWR2:json" and last.hex=="010302000A3843" and last.sample==1)
        command.snapshot=last.seq
        now=now+13
        step("FW1:cmd"); assert(#cmds==0)
        step(request);step(nil,string.fromHex("010302000a3843"))
        command.snapshot=last.seq
        assert(last.sample==2)
      else
        assert(#serial==0)
      end
      command.imei="000000000000000";step("FW1:cmd");assert(#cmds==0)
      command.imei=imei;step("FW1:cmd");step("FW1:cmd")
      assert(#cmds==1 and cmds[1]=="config,set,reboot\r\n" and last.result=="accepted")
      now=now+4;start()
      assert(last.completed==command.id and last.boot==now)
      step("FW1:cmd"); assert(#cmds==1)
    """)
    print("PASS", mode, "management")
