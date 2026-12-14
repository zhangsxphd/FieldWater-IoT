import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../app.js";
import { gateways, sensors } from "../status.js";
import { openDatabase } from "../db.js";
import { createProfile } from "../profiles.js";
import { flowTemplate } from "../modules/protocols/flow.js";
import { createFlowPoller } from "./flow-poller.js";

const a = "123456789012345", b = "123456789012346", other = "123456789012347";
const instant = "01030441946ea543f8", total = "01030440a422f8b732"; // Manual vectors.
const topic = id => "fieldwater/v1/gateways/" + id + "/";

function fixture(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  for (const id of [a,b,other]) {
    db.prepare("INSERT INTO gateways(id,name,transport) VALUES (?,'fixture','MQTT')").run(id);
    db.prepare("INSERT INTO sensors(id,name,type,gateway_id) VALUES (?,'fixture',?,?)")
      .run("s"+id, id === other ? "rainfall" : "electromagnetic_flow",id);
    if (id !== other) {
      createProfile(db,"s"+id,flowTemplate());
      db.prepare("INSERT INTO mqtt_enrollments(gateway_id,sensor_id,state,group_code) VALUES (?,?,'issued','flow')").run(id,"s"+id);
    }
  }
  let clock = Date.UTC(2026,0,1);
  const sent = [];
  const poll = createFlowPoller(db, (name, data) => { sent.push([name,data.toString("hex")]); return true; }, () => clock);
  const tick = delta => { clock+=delta; poll.tick(true); };
  const reply = (id,hex,overrides={}) => poll.receive({ topic:topic(id)+"up", payload:Buffer.from(hex,"hex"),qos:1,retain:false,...overrides });
  const enable = () => { db.exec("UPDATE flow_group_settings SET enabled=1"); tick(0); tick(8000); };
  const rows = () => db.prepare("SELECT * FROM telemetry_raw ORDER BY id").all();
  return {db, sent, poll, tick, reply, enable, rows, now: () => clock};
}

test("one group, independent IMEI requests, original response pairs and atomic unverified results", t => {
  const {db,sent,tick,reply,enable,rows} = fixture(t);
  tick(0); tick(8000);
  assert.deepEqual(sent,[]);
  assert.equal(reply(other,instant),false);
  db.exec("UPDATE flow_group_settings SET enabled=1");
  tick(0);
  assert.deepEqual(sent,[a,b].map(id=>[topic(id)+"down","010300000002c40b"]));
  reply(b,total);
  reply(a,instant);
  assert.equal(db.prepare("SELECT COUNT(*) FROM telemetry_measurements").pluck().get(),0);
  tick(1500);
  assert.deepEqual(sent.slice(2),[a,b].map(id=>[topic(id)+"down","01030004000285ca"]));
  reply(a,total);
  reply(b,instant);
  assert.deepEqual(rows().map(r=>[r.sensor_id,r.flow_first_raw_id,r.parse_status,r.raw_payload.toString("hex")]),[
    ["s"+b,null,"parsed",total],["s"+a,null,"parsed",instant],
    ["s"+a,2,"parsed",total],["s"+b,1,"parsed",instant],
  ]);
  const values=db.prepare("SELECT * FROM telemetry_measurements ORDER BY id").all();
  assert.equal(values.length,4);
  assert.ok(values.every(m=>m.value_quality==="unverified" && m.measured_at===null));
  assert.ok(values[0].value>18 && values[2].value<6);
  tick(900000);
  assert.equal(sent.length,6);
});

test("late, duplicate, retained, corrupt, interrupted and disabled cycles never create partial readings", t => {
  const {db,sent,tick,reply,enable,rows,poll} = fixture(t);
  reply(a,instant);
  enable();
  tick(900000);
  reply(a,instant,{dup:true});
  reply(b,total,{retain:true});
  tick(900000);
  reply(a,instant);
  reply(b,instant);
  tick(1500);
  reply(a,total.slice(0,-2)+"00");
  tick(8001);
  reply(b,total);
  tick(900000);
  reply(a,instant);
  poll.disconnect();
  db.exec("UPDATE flow_group_settings SET enabled=0");
  const count=sent.length;
  tick(900000);
  reply(b,instant);
  assert.equal(sent.length,count);
  assert.ok(rows().every(r=>["rejected","failed"].includes(r.parse_status) && r.parse_error));
  assert.equal(db.prepare("SELECT COUNT(*) FROM telemetry_measurements").pluck().get(),0);
});

test("only explicit, unambiguous, currently compatible group members are polled",t=>{
  const {db,sent,enable} = fixture(t);
  createProfile(db, "s"+a, {...flowTemplate(),version:"changed"});
  db.prepare("INSERT INTO sensors(id,name,type,gateway_id) VALUES ('shared','fixture','rainfall',?)").run(b);
  enable();
  assert.deepEqual(sent,[]);
});

test("on-demand reads target only the selected meter, with scheduling off and no cache fallback", async t => {
  const {db, sent, poll, tick, reply, now} = fixture(t);
  const app = buildApp(db, { logger: false, now });
  t.after(() => app.close());
  tick(0); tick(8000);
  assert.throws(() => poll.readNow("s"+other), /未接入/);
  const result = poll.readNow("s"+a);
  assert.throws(() => poll.readNow("s"+a), /正在查询/);
  reply(a,"01030400000000fa33");
  tick(1500);
  reply(a,total);
  const { raw_id } = await result;
  assert.equal(sent.length,2);
  assert.ok(sent.every(([name]) => name === topic(a)+"down"));
  const read = async path => (await app.inject("/api/"+path)).json();
  const data = (await read("dashboard/readings"))[0];
  assert.equal(data.data_status,"unverified");
  assert.equal(data.metrics[0].preview.value,0);
  assert.equal(data.metrics[0].preview.raw_id,raw_id);
  assert.ok(data.metrics[0].preview.received_at < data.metrics[1].preview.received_at);
  assert.ok(data.metrics[1].preview.value>5);
  assert.ok(data.metrics.every(m => m.latest_value===null && m.time_basis===null));
  assert.equal((await read("devices"))[0].metrics[0].preview, undefined);
  assert.deepEqual(await read("telemetry/series"), []);
  assert.equal((await read("dashboard/summary")).last_received_at,null);
  const second = poll.readNow("s"+a);
  tick(8001);
  await assert.rejects(second,/超时/);
  assert.throws(() => poll.readNow("s"+a),/迟到/);
  reply(a,instant);
  tick(8000);
  const third = poll.readNow("s"+a);
  reply(a,instant);
  poll.disconnect();
  await assert.rejects(third,/连接中断/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM telemetry_measurements").pluck().get(),2);
});

test("manual request during scheduled pair waits for a new pair and never delays the next scheduled round", async t => {
  const {db,sent,poll,tick,reply,enable,now} = fixture(t);
  db.exec("UPDATE gateways SET timeout_seconds=180; UPDATE sensors SET freshness_seconds=180");
  enable();
  reply(a,instant);
  const request = poll.readNow("s"+a);
  tick(1500);
  reply(a,total);
  tick(500);
  assert.deepEqual(sent[3],[topic(a)+"down","010300000002c40b"]);
  reply(a, total);
  tick(1500);
  reply(a, instant);
  assert.equal((await request).raw_id,4);
  tick(895000);
  assert.equal(sent.length,5);
  assert.equal(gateways(db,now())[0].status,"online");
  assert.equal(sensors(db,now(),{readings:true})[0].metrics[0].preview.stale,false);
  tick(1500);
  assert.equal(sent.length,7);
  db.exec("UPDATE flow_group_settings SET interval_minutes=30");
  tick(900000);
  assert.equal(sent.length,7);
  tick(900000);
  assert.equal(sent.length,9);
});

test("bad reply cannot complete a manual request or create a dashboard preview",async t => {
  const {db,poll,tick,reply,now} = fixture(t);
  tick(0); tick(8000);
  const request = poll.readNow("s"+a);
  reply(a,instant);
  tick(1500);
  reply(a,total.slice(0,-2)+"00");
  await assert.rejects(request,/无效/);
  const data=sensors(db,now(),{readings:true})[0];
  assert.equal(data.data_status,"invalid_data");
  assert.ok(data.metrics.every(m=>!m.preview));
});

test("quality is per metric, and old pairs cannot preview under a different protocol profile", async t => {
  const {db, poll, tick, reply, now} = fixture(t);
  const { crc16 } = await import("../modules/protocols/modbus.js");
  const negative = Buffer.from(total,"hex");
  negative.writeFloatBE(-1,3);
  negative.writeUInt16LE(crc16(negative.subarray(0,7)),7);
  tick(0); tick(8000);
  const query = poll.readNow("s"+a);
  reply(a,instant);
  tick(1500);
  reply(a,negative.toString("hex"));
  await query;
  const get = () => sensors(db,now(),{readings:true})[0];
  assert.equal(get().data_status,"invalid_data");
  assert.ok(get().metrics[0].preview.value>18);
  assert.equal(get().metrics[1].preview,undefined);
  createProfile(db,"s"+a,{...flowTemplate(),version:"revised"});
  assert.equal(get().metrics[0].preview,undefined);
});
