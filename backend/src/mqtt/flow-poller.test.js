import test from "node:test";
import assert from "node:assert/strict";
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
  return {db, sent, poll, tick, reply, enable, rows};
}

test("one group, independent IMEI requests, original response pairs and atomic unverified results", t => {
  const {db,sent,tick,reply,enable,rows} = fixture(t);
  tick(0); tick(8000);
  assert.deepEqual(sent,[]);
  assert.equal(reply(other,instant),false);
  enable();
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
  tick(60000);
  assert.equal(sent.length,6);
});

test("late, duplicate, retained, corrupt, interrupted and disabled cycles never create partial readings", t => {
  const {db,sent,tick,reply,enable,rows,poll} = fixture(t);
  reply(a,instant);
  enable();
  tick(60000);
  reply(a,instant,{dup:true});
  reply(b,total,{retain:true});
  tick(60000);
  reply(a,instant);
  reply(b,instant);
  tick(1500);
  reply(a,total.slice(0,-2)+"00");
  tick(8001);
  reply(b,total);
  tick(60000);
  reply(a,instant);
  poll.disconnect();
  db.exec("UPDATE flow_group_settings SET enabled=0");
  const count=sent.length;
  tick(60000);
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
