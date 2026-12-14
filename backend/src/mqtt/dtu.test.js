import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { buildApp } from "../app.js";
import { createLogin } from "../access.js";
import { openDatabase } from "../db.js";
import { createFlowPoller } from "./flow-poller.js";
import { expireCommands, health } from "./dtu.js";
import { evaluateAlarms, acknowledgeAlarm } from "../alarms.js";

const origin="https://field.test", imei="123456789012340", id="TEST-01";
const path="/api/instruments/"+id+"/dtu";
async function fixture(t) {
  const db=openDatabase(":memory:");
  const secret=randomBytes(26).toString("hex");
  let clock=Date.UTC(2026,9,1),seq=0;
  const now=()=>clock;
  const app=buildApp(db,{publicOrigin:origin,login:await createLogin(secret,"operator"),logger:false,
    enroll:async()=>"issued",readFlowPassword:()=>"",now});
  t.after(async()=>{await app.close();db.close();});
  const signin=await app.inject({url:"/api/login",method:"POST",headers:{origin},payload:{username:"operator",password:secret}});
  const headers={origin,cookie:signin.headers["set-cookie"].split(";")[0]};
  const post=(url,payload,overrides={})=>app.inject({url,method:"POST",headers:{...headers,...overrides},payload});
  const send=(body,options)=>post(path+"/command",{action:"restart",confirm:id,boot:1,...body},options);
  const get=async()=> (await app.inject({url:path,headers})).json();
  assert.equal((await post("/api/instruments",{id,imei,type:"electromagnetic_flow",template:"flow-01"})).statusCode,201);
  const sent=[];
  const poll=createFlowPoller(db,(topic,data)=>{sent.push([topic,data]);return true;},now);
  const tick=n=>{clock+=n;poll.tick(true);expireCommands(db,clock);};
  app.mqtt={status:"subscribed"};
  app.dtuSend=poll.manage;
  tick(0);tick(8000);
  const receive=(payload,options={})=>poll.receive({topic:"fieldwater/v1/gateways/"+imei+"/up",qos:1,retain:false,payload,...options});
  const status=(fields={},options)=>receive(Buffer.from("FW1:"+JSON.stringify({imei,version:"fw-dtu-1",
    timestamp:clock/1000,seq:++seq,boot:1,module_mv:3740,csq:0,uptime_ms:500000,reboot_capable:true,...fields})),options);
  return {db,app,get,send,post,tick,now,receive,status,poll,sent,headers};
}

test("DTU reports do not disrupt a pending flow query or establish measurements and preserve failures", async t=>{
  const {get,status,db,receive,poll,tick,now}=await fixture(t);
  const flow=poll.readNow(id);
  receive(Buffer.from("01030441946ea543f8","hex"));
  status({longitude:118,latitude:32});
  const latest=await get();
  assert.equal(latest.report.csq,0);
  assert.notEqual(latest.map.longitude,118);
  status({imei:"000000000000000"});
  status({latitude:0,longitude:0});
  status({csq:99});
  status({timestamp:0});
  status({},{dup:true});
  status({},{retain:true});
  status({},{qos:0});
  status({seq:1,longitude:118,latitude:32});
  status({seq:1,csq:30});
  receive(Buffer.from("FW1:bad"));
  assert.equal(db.prepare("SELECT count(*) FROM dtu_reports").pluck().get(),1);
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_raw WHERE parse_error IS NOT NULL").pluck().get(),10);
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_measurements").pluck().get(),0);
  tick(2000);
  receive(Buffer.from("01030440a422f8b732","hex"));
  assert.ok((await flow).raw_id);
  assert.equal(db.prepare("SELECT count(*) FROM telemetry_measurements").pluck().get(),2);
  tick(91000);
  assert.equal(health(db,imei,now()).fresh,false);
});

test("restart requires a fresh matched device, authenticated confirmation, and a new boot with the same receipt",async t=>{
  const {db,send,get,tick,status,sent,app,headers}=await fixture(t);
  const task="/api/mqtt/groups/flow/task";
  assert.equal((await app.inject(task)).statusCode,401);
  assert.match((await app.inject({url:task,headers})).body,/^function\n/);
  assert.equal((await send({})).statusCode,409);
  status();
  for (const body of [{confirm:"other"},{action:"power"},{action:"interval",minutes:1},{command:"raw"}])
    assert.equal((await send(body)).statusCode,400);
  assert.equal((await send({},{cookie:""})).statusCode,401);
  assert.equal((await send({},{origin:""})).statusCode,403);
  assert.equal((await send({boot:2})).statusCode,409);
  assert.equal(sent.length,0);
  const res=await send({});
  assert.equal(res.statusCode,202);
  const mid=res.json().id;
  assert.equal(sent[0][0],"fieldwater/v1/gateways/"+imei+"/down");
  assert.equal(JSON.parse(sent[0][1].toString().slice(4)).id,mid);
  assert.equal((await send({})).statusCode,409);
  status({reply:mid,result:"accepted"});
  status({completed:mid,uptime_ms:500});
  assert.equal((await get()).commands[0].state,"accepted");
  tick(5000);
  status({boot:2,uptime_ms:4000,completed:mid});
  assert.equal((await get()).commands[0].state,"confirmed");
  assert.equal((await send({boot:2})).statusCode,409);
  assert.equal(db.prepare("SELECT count(*) FROM operation_audit WHERE entity_type='dtu_command'").pluck().get(),3);
  tick(190000);
  assert.equal((await send({boot:2})).statusCode,409);
  status({boot:2});
  const reset=await send({boot:2,action:"interval",minutes:1440});
  assert.equal(reset.statusCode,202);
  tick(7000);
  status({boot:3,uptime_ms:5000,completed:reset.json().id,restart_minutes:60});
  assert.equal((await get()).commands[0].state,"failed");
  const read=await send({action:"refresh",boot:3});
  assert.equal(read.statusCode,202);
  tick(31000);
  status({boot:3,reply:read.json().id,result:"ok"});
  assert.equal((await get()).commands[0].state,"timeout");
});

test("only a later report from the configured voltage channel can recover its acknowledged alarm",async t=>{
  const {db,status,post,now,tick}=await fixture(t);
  const set=minimum_mv=>post(path+"/threshold",{channel:"input_mv",minimum_mv});
  assert.equal((await set(45000)).statusCode,400);
  assert.equal((await set(10500)).statusCode,200);
  status({input_mv:10000});
  assert.equal(evaluateAlarms(db,now()).opened,1);
  const alarm=db.prepare("SELECT * FROM alarms WHERE kind='low_voltage'").get();
  assert.equal(alarm.sensor_id,id);
  acknowledgeAlarm(db,alarm.id,{note:"test"},now());
  tick(1000);status({module_mv:4200});
  assert.equal(evaluateAlarms(db,now()).resolved,0);
  assert.equal((await set(null)).statusCode,409);
  tick(1000);status({input_mv:11000});
  assert.equal(evaluateAlarms(db,now()).resolved,1);
  assert.equal((await set(null)).statusCode,200);
});
