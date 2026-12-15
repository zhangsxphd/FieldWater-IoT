import { runRainPlans } from "./dtu.js";
import { evaluateAlarms, acknowledgeAlarm } from "../alarms.js";
import { crc16 } from "../modules/protocols/rain-gauge/index.js";
import { createExperiment, createPlot, createInstallation } from "../research.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { openDatabase } from "../db.js";
import { buildApp } from "../app.js";
import { createLogin } from "../access.js";
import { sensors, gateways } from "../status.js";
import { createProfile } from "../profiles.js";
import { rainTemplate } from "../modules/protocols/rain-gauge/index.js";
import { createRainPoller, createFlowPoller } from "./flow-poller.js";

const rain = { id: "雨量计测试", imei: "012345678901234", type: "rainfall", template: "rain-01" };
const prefix = "fieldwater/v1/gateways/" + rain.imei + "/";
const root = "/api/mqtt/groups/rain";
const read = "/api/instruments/" + encodeURIComponent(rain.id) + "/read";
const origin = "https://field.test";
const vector = "010302000a3843"; // Manual §4.4.1, in-memory fixture only.

async function fixture(t, startTime=Date.UTC(2026,0,1)) {
  const db = openDatabase(":memory:");
  let time = startTime;
  const now = () => time;
  const secret = () => randomBytes(24).toString("hex");
  const password = secret(), flowKey = secret(), rainKey = secret();
  const issued = [], sent = [];
  const first = Promise.withResolvers();
  const app = buildApp(db, { logger: false, now, publicOrigin: origin, login: await createLogin(password),
    enroll: async id => { issued.push(id); return "issued"; }, readFlowPassword: () => flowKey, readRainPassword: () => rainKey });
  t.after(async () => { await app.close(); db.close(); });
  const session = await app.inject({ method:"POST", url:"/api/login", headers:{ origin }, payload:{ username:"admin", password } });
  const headers = { origin, cookie: session.headers["set-cookie"].split(";")[0] };
  const post = (url, payload, extra) => app.inject({ method:"POST", url, headers:{ ...headers, ...extra }, payload });
  const get = url => app.inject({ url, headers });
  const poll = createRainPoller(db, (topic, frame) => { sent.push([topic,frame.toString("hex")]); first.resolve(); return true; }, now);
  const flow = createFlowPoller(db, () => { throw Error("Unexpected flow query"); }, now);
  app.readRainNow = poll.readNow;
  app.readFlowNow = flow.readNow;
  const tick = n => { time += n; poll.tick(true); flow.tick(true); };
  const reply = (hex = vector, extra) => {
    const packet = { topic:prefix+"up", payload:Buffer.from(hex,"hex"), qos:1, retain:false, ...extra };
    assert.equal(flow.receive(packet),false);
    return poll.receive(packet);
  };
  const result = await post("/api/instruments", rain);
  assert.equal(result.statusCode,201);
  assert.deepEqual(result.json().mqtt, { group:"rain", state:"issued" });
  tick(0); tick(8000);
  return { first, db, app, poll, tick, reply, sent, now, post, get, issued, rainKey, flowKey };
}

test("rain-only password, exact authorization, manual read and no secret in storage", async t => {
  const { first, db, post, get, issued, sent, reply, rainKey, flowKey } = await fixture(t);
  assert.deepEqual(issued,[rain.imei]);
  assert.deepEqual((await get(root)).json(),{ registered:1, enabled:false, interval_minutes:1 });
  assert.equal((await get("/api/mqtt/groups/flow")).json().registered,0);
  const url = root + "/password";
  assert.equal((await post(url,{confirm:"rain"},{cookie:""})).statusCode,401);
  assert.equal((await post(url,{confirm:"rain"},{origin:""})).statusCode,403);
  assert.equal((await post(url,{confirm:"flow"})).statusCode,400);
  const reveal = await post(url,{confirm:"rain"});
  assert.equal(reveal.headers["cache-control"],"no-store");
  assert.ok(reveal.json().password === rainKey && rainKey !== flowKey);
  assert.ok(!db.serialize().includes(Buffer.from(rainKey)));
  assert.equal((await post("/api/devices",{ id:"another", type:"rainfall",gateway_id:rain.imei,name:"second" })).statusCode,409);
  assert.equal((await post("/api/instruments",{...rain,id:"bad",type:"water_level"})).statusCode,400);
  assert.equal((await post(read,{measurement_code:"flow_rate"})).statusCode,409);
  assert.equal((await post(read,{measurement_code:"rainfall",command:"other"})).statusCode,400);
  assert.deepEqual(sent,[]);
  const pending = post(read,{measurement_code:"rainfall"}).then(r=>r);
  await Promise.race([first.promise, pending.then(r => assert.fail("Premature response: " + r.statusCode))]);
  assert.deepEqual(sent,[[prefix+"down","010300000001840a"]]);
  reply();
  const res = await pending;
  assert.equal(res.statusCode,200);
  const row = db.prepare("SELECT * FROM telemetry_raw").get();
  assert.equal(row.id,res.json().raw_id);
  assert.equal(row.raw_payload.toString("hex"),vector);
  assert.equal(row.rain_request,"010300000001840a");
  assert.equal(row.flow_request,null);
  assert.equal(row.device_timestamp,null);
  assert.equal(JSON.parse(row.profile_snapshot).version,"rain-01");
  const detail = (await get("/api/devices/"+encodeURIComponent(rain.id))).json();
  assert.equal(detail.name,rain.id);
  assert.equal(detail.metrics[0].preview.value,1);
  assert.equal(detail.metrics[0].latest_value,null);
  assert.equal(detail.metrics[0].semantics,"cumulative");
  assert.equal((await get("/api/telemetry/history")).json().total,0);
});

test("rain schedule independent of flow, clicks await a new cycle, zero previews and profile changes stop polling",async t=>{
  const {db,poll,sent,tick,reply,now,post}=await fixture(t);
  const config={confirm:"rain",enabled:true,interval_minutes:10};
  for (const bad of [{confirm:"flow"},{interval_minutes:0},{interval_minutes:1441},{interval_minutes:2.5}])
    assert.equal((await post(root+"/polling",{ ...config,...bad })).statusCode,400);
  assert.equal((await post(root+"/polling",config)).statusCode,200);
  assert.deepEqual(db.prepare("SELECT * FROM flow_group_settings").get(),{id:1,enabled:0,interval_minutes:15});
  tick(1);
  assert.equal(gateways(db,now())[0].effective_timeout_seconds,660);
  const query=poll.readNow(rain.id);
  reply();
  tick(1499);
  assert.equal(sent.length,1);
  tick(1);
  assert.equal(sent.length,2);
  reply("0103020000b844");
  assert.equal((await query).raw_id,2);
  const metric=sensors(db,now(),{readings:true})[0].metrics[0];
  assert.equal(metric.preview.value,0);
  assert.equal(metric.freshness_seconds,660);
  tick(598500);
  assert.equal(sent.length,3);
  createProfile(db,rain.id,{ ...rainTemplate(),version:"superseded" });
  reply();
  tick(600000);
  assert.equal(sent.length,3);
  assert.equal(sensors(db,now(),{ readings:true })[0].metrics[0].preview,undefined);
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_measurements").pluck().get(),2);
});

test("bad, unsolicited, duplicate, late, interrupted rain replies are auditable and cannot supply a value",async t=>{
  const {db,poll,tick,reply}=await fixture(t);
  assert.equal(poll.manage,undefined);
  assert.equal(reply(vector,{topic:"fieldwater/v1/gateways/987654321098765/up"}),false);
  reply();
  for (const [hex,opts] of [[vector,{dup:true}],[vector,{retain:true}],[vector,{qos:0}],["010302000a3844"],["01030441946ea543f8"]]) {
    tick(8001);
    const pending = poll.readNow(rain.id);
    reply(hex,opts);
    await assert.rejects(pending);
  }
  tick(8001);
  const timeout = poll.readNow(rain.id);
  tick(8000);
  await assert.rejects(timeout,/超时/);
  reply();
  tick(8001);
  const disconnect = poll.readNow(rain.id);
  poll.disconnect();
  await assert.rejects(disconnect,/中断/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM telemetry_raw WHERE parse_status IN ('failed','rejected') AND parse_error IS NOT NULL").pluck().get(),7);
  assert.equal(db.prepare("SELECT COUNT(*) FROM telemetry_measurements").pluck().get(),0);
});

const base=read.slice(0,-5);
const stats=base+"/rainfall", threshold=base+"/dtu/threshold";

function reports({poll,tick,reply,now}) {
  let seq=0;
  const boot=Math.floor(now()/1000);
  return (ticks,extra={},delay=300000)=>{
    tick(delay);
    const pending=poll.readNow(rain.id);
    const b=Buffer.from(vector,"hex");
    b.writeUInt16BE(ticks,3);
    b.writeUInt16LE(crc16(b.subarray(0,5)),5);
    const envelope={imei:rain.imei,boot,seq:++seq,timestamp:Math.floor(now()/1000),hex:b.toString("hex"),module_mv:3731,...extra};
    reply(vector,{payload:Buffer.from("FWR1:"+JSON.stringify(envelope))});
    return pending;
  };
}

test("rain battery alarms require new VBATT evidence and never change the schedule or enable DTU commands",async t=>{
  const f=await fixture(t), {db,post,get,now}=f, send=reports(f);
  assert.match((await get(root+"/task")).body,/PerGetVbattV/);
  assert.equal((await post(base+"/dtu/command",{action:"restart",confirm:rain.id,boot:1})).statusCode,409);
  assert.equal((await post(threshold,{minimum_mv:3500,channel:"adc2"})).statusCode,400);
  assert.equal((await post(threshold,{minimum_mv:3500,channel:"module_mv"})).statusCode,200);
  await send(18,{module_mv:3468});
  assert.equal(evaluateAlarms(db,now()).opened,1);
  const alarm=db.prepare("SELECT * FROM alarms WHERE kind='low_voltage'").get();
  assert.equal(alarm.sensor_id,rain.id);
  assert.match(alarm.message,/延长/);
  acknowledgeAlarm(db,alarm.id,{note:"test"},now());
  await send(18,{module_mv:0});
  assert.equal(evaluateAlarms(db,now()).resolved,0);
  assert.equal((await get(base+"/dtu")).json().report.module_mv,undefined);
  assert.equal((await get(root)).json().enabled,false);
  await send(20,{module_mv:3500});
  assert.equal(evaluateAlarms(db,now()).resolved,1);
});

test("timed rain uses a baseline, full history, installation endpoints and no cross-boundary attribution",async t=>{
  const f=await fixture(t), {db,get,now,poll,reply}=f, send=reports(f);
  const raw=poll.readNow(rain.id); reply(); await raw;
  assert.equal((await get(stats)).json().count,0);
  await send(18);
  const start=new Date(now()).toISOString();
  const initial=(await get(stats)).json();
  assert.equal(initial.first.value,1.8);
  assert.equal(initial.totals.range.mm,null);
  assert.equal((await get(stats+"?hour=2026-02-30T15")).statusCode,400);
  createExperiment(db,{id:"ex",name:"test"});
  createPlot(db,{id:"p",name:"plot",experiment_id:"ex"});
  createInstallation(db,{sensor_id:rain.id,plot_id:"p",start_at:start,end_at:new Date(now()+900000).toISOString()});
  for (let i=1;i<=14;i++) await send(18+i*2);
  const data=(await get(stats)).json();
  assert.equal(data.count,15);
  assert.equal(data.items.length,12);
  assert.equal(data.experiments[0].mm,0.4);
  assert.equal(data.totals.range.mm,2.8);
  assert.equal(data.totals.hour.mm,0.6);
  assert.equal(data.totals.hour.excluded,1);
  assert.equal(data.totals.day.mm,2.8);
  assert.equal(data.totals.month.mm,2.8);
  const range=new URLSearchParams({start,end:new Date(Date.parse(start)+600000).toISOString()});
  assert.equal((await get(stats+"?"+range)).json().totals.range.mm,0.4);
  const old=(await get(stats+"?page=2")).json();
  assert.equal(old.items.at(-1).reason,"首条基线");
  assert.equal(old.totals.range.mm,2.8);
  await send(0);
  assert.match((await get(stats)).json().latest.reason,/清零/);
  await send(12,{boot:Math.floor(now()/1000)});
  const restarted=(await get(stats)).json();
  assert.match(restarted.latest.reason,/重启/);
  assert.equal(restarted.totals.range.mm,2.8);
});

test("rain task preserves rejected envelopes, CRC errors, duplicate sequence and unassigned gaps",async t=>{
  const f=await fixture(t), {db,get,now}=f, send=reports(f);
  await send(65530);
  const timestamp=Math.floor(now()/1000);
  await assert.rejects(send(65530,{seq:1,timestamp},2000));
  assert.equal(db.prepare("SELECT parse_status FROM telemetry_raw WHERE id=2").pluck().get(),"duplicate");
  await assert.rejects(send(42,{seq:1}));
  assert.equal(db.prepare("SELECT parse_status FROM telemetry_raw WHERE id=3").pluck().get(),"conflict");
  for (const bad of [{imei:"bad"},{hex:"010302000a3844"},{timestamp},{seq:0}])
    await assert.rejects(send(42,bad));
  await send(2);
  assert.match((await get(stats)).json().latest.reason,/溢出/);
  await send(12,{},900000);
  const data=(await get(stats)).json();
  assert.equal(data.count,3);
  assert.equal(data.totals.range.mm,1);
  assert.match(data.latest.reason,/中断/);
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_raw").pluck().get(),9);
});

test("a positive interval over local midnight stays in the range but not either month",async t=>{
  const f=await fixture(t,Date.parse("2026-01-31T15:57:52Z")), send=reports(f);
  await send(10,{},0);
  await send(14);
  for (const hour of ["2026-01-31T23","2026-02-01T00"]) {
    const {totals}= (await f.get(stats+"?hour="+hour)).json();
    assert.equal(totals.range.mm,0.4);
    for (const unit of ["hour","day","month"]) {
      assert.equal(totals[unit].mm,null);
      assert.equal(totals[unit].excluded,1);
    }
  }
});

async function managedMeter(t) {
  const f=await fixture(t);
  const {app,poll,now,reply,post}=f;
  const boot=now()/1000;
  let seq=0,sample=0;
  const sent=[];
  app.mqtt={status:"subscribed"};
  app.dtuSend=(id,bytes,kind)=>{
    assert.equal(id,rain.imei);
    assert.equal(kind,"rain");
    assert.ok(bytes.toString().startsWith("FW1:"));
    sent.push(JSON.parse(bytes.subarray(4)));
    return poll.sendManagement(id,bytes);
  };
  const frame=(isSample=false,extra={})=>{
    const d={version:"fw-rain-2",imei:rain.imei,boot,seq:++seq,timestamp:Math.floor(now()/1000),
      uptime_ms:1000,firmware:"YED_DTU4_2.0.6",csq:20,longitude:118,latitude:32,module_mv:3800,
      reboot_capable:true,...(isSample && {hex:vector,sample:++sample}),...extra};
    reply(vector,{payload:Buffer.from((isSample?"FWR2:":"FW1:")+JSON.stringify(d))});
  };
  const command=(action,extra={})=>post(base+"/dtu/command",{confirm:rain.id,boot,action,...extra});
  frame();
  return {...f,actions:sent,boot,frame,command};
}

test("rain management refresh and standalone status never satisfy an in-flight poll or introduce rain gaps",async t=>{
  const {frame,command,tick,actions,get,poll,db}=await managedMeter(t);
  const res=await command("refresh");
  assert.equal(res.statusCode,202);
  assert.equal(actions.length,1);
  tick(1000);
  const pending=poll.readNow(rain.id);
  frame(false,{reply:res.json().id,result:"ok"});
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_measurements").pluck().get(),0);
  frame(true);
  await pending;
  tick(2000);
  frame(false,{version:"fw-dtu-1"});
  frame();
  const next=poll.readNow(rain.id);
  frame(true);
  await next;
  const info=(await get(base+"/dtu")).json();
  assert.ok(info.map && info.report.csq===20 && info.report.uptime_ms===1000);
  assert.equal(info.commands[0].state,"confirmed");
  assert.equal((await get(stats)).json().latest.reason,null);
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_raw WHERE parse_status='rejected'").pluck().get(),1);
});

test("rain restart first commits a new timed reading, blocks concurrent commands and requires verified boot evidence",async t=>{
  const {frame,command,tick,first,actions,db,boot,now,get}=await managedMeter(t);
  const pending=command("restart").then(r=>r);
  await first.promise;
  assert.equal(actions.length,0);
  assert.equal((await command("restart")).statusCode,409);
  tick(1000);
  frame(true);
  const result=await pending;
  assert.equal(result.statusCode,202);
  const cmd=actions[0];
  assert.equal(cmd.snapshot,2);
  assert.equal(result.json().snapshot_raw_id,2);
  assert.equal(db.prepare("SELECT value FROM telemetry_measurements WHERE raw_id=2").pluck().get(),1);
  frame(false,{reply:cmd.id,result:"accepted"});
  const state=async()=> (await get(base+"/dtu")).json().commands[0];
  assert.equal((await state()).state,"accepted");
  tick(10000);
  frame(false,{completed:cmd.id,boot,uptime_ms:1000});
  assert.equal((await state()).state,"accepted");
  frame(false,{completed:cmd.id,boot:now()/1000,uptime_ms:1000,seq:1});
  assert.equal((await state()).state,"confirmed");
  assert.equal((await state()).snapshot_raw_id,2);
});

test("timeouts, bad CRC, legacy replies, boot change or stale evidence prevent a rain restart",async t=>{
  for (const fault of ["timeout","legacy","crc","boot","cached"]) {
    const {frame,command,tick,first,actions,reply,now,app,db}=await managedMeter(t);
    if (fault==="cached") app.readRainNow=async()=>({raw_id:1});
    const pending=command("restart").then(r=>r);
    if (fault!=="cached") {
      await first.promise;
      tick(2000);
      if (fault==="timeout") tick(8000);
      if (fault==="legacy") reply();
      if (fault==="crc") frame(true,{hex:"010302000a3844"});
      if (fault==="boot") frame(true,{boot:now()/1000});
    }
    assert.equal((await pending).statusCode,409,fault);
    assert.equal(actions.length,0);
    assert.equal(db.prepare("SELECT count(*) FROM dtu_commands").pluck().get(),0);
  }
});

test("server rain plans save without reboot, checkpoint each occurrence and skip missed or cancelled attempts",async t=>{
  const {frame,command,tick,first,actions,db,app,now,get}=await managedMeter(t);
  assert.equal((await command("interval",{minutes:60})).statusCode,200);
  assert.equal(actions.length,0);
  tick(3600000);
  await runRainPlans(app,db,now);
  assert.match((await get(base+"/dtu")).json().plan.outcome,/跳过/);
  tick(3600000);
  frame();
  const pending=runRainPlans(app,db,now);
  await first.promise;
  await runRainPlans(app,db,now);
  frame(true);
  await pending;
  assert.equal(actions.length,1);
  assert.equal(db.prepare("SELECT automatic FROM dtu_commands").pluck().get(),1);
  tick(3600000); frame();
  const running=runRainPlans(app,db,now);
  assert.equal((await command("interval",{minutes:0})).statusCode,200);
  frame(true);
  await running;
  assert.equal(actions.length,1);
  assert.equal((await get(base+"/dtu")).json().plan,undefined);
});
