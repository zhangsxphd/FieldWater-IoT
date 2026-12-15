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

async function fixture(t) {
  const db = openDatabase(":memory:");
  let time = Date.UTC(2026, 0, 1);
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
  return { first, db, poll, tick, reply, sent, now, post, get, issued, rainKey, flowKey };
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
