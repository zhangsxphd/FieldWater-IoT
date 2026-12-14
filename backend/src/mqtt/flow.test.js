import test from "node:test";
import assert from "node:assert/strict";
import { createProfile } from "../profiles.js";
import { openDatabase } from "../db.js";
import { history } from "../queries.js";
import { crc16 } from "../modules/protocols/modbus.js";
import { receivePacket } from "./receive.js";

const gateway = "123456789012345";
const definitions = [
  { measurement_code:"flow_rate", unit:"m³/h", semantics:"instantaneous", required:true },
  { measurement_code:"forward_volume", unit:"m³", semantics:"cumulative", required:true },
];
// Protocol vectors from the meter manual (pp. 14–15), never field observations.
const reads = [
  { request:"010300000002C40B", response:"01030441946EA543F8" },
  { request:"01030004000285CA", response:"01030440A422F8B732" },
];
const task = "fieldwater-flow-rtu-v1";
const report = { source:"device", test_mode:false, gateway_id:gateway, sensor_id:"isolated",
  sensor_type:"electromagnetic_flow", task_version:task, protocol_version:"1.0",
  profile_version:"flow-01", sequence:1, message_id:"one", payload:{ reads } };

function setup(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  db.prepare("INSERT INTO gateways(id,name,transport) VALUES (?,'fixture','MQTT')").run(gateway);
  db.prepare("INSERT INTO sensors(id,name,type,gateway_id) VALUES ('isolated','fixture','electromagnetic_flow',?)").run(gateway);
  createProfile(db,"isolated",{version:"flow-01", parser_version:task, definitions});
  function send(data) {
    const payload = Buffer.from(JSON.stringify(data));
    const id = receivePacket(db, { topic:"fieldwater/v1/gateways/"+gateway+"/telemetry", payload, qos:1, retain:false });
    const raw = db.prepare("SELECT * FROM telemetry_raw WHERE id=?").get(id);
    assert.deepEqual(raw.raw_payload,payload);
    return raw;
  }
  return {db,send};
}

test("flow commissioning preserves the two instrument frames, time uncertainty and audit trail", t => {
  const {db,send} = setup(t);
  const first = send(report);
  assert.equal(first.parse_status,"parsed");
  assert.equal(first.time_quality,"missing");
  assert.equal(JSON.parse(first.profile_snapshot).parser_version,task);
  assert.equal(send(report).parse_status,"duplicate");
  assert.equal(send({...report,sequence:2}).parse_status,"conflict");
  const rows = db.prepare("SELECT * FROM telemetry_measurements ORDER BY id").all();
  assert.equal(rows.length,2);
  for (const [i,r] of rows.entries()) {
    assert.equal(r.value_quality,"unverified");
    assert.equal(r.measurement_code,definitions[i].measurement_code);
    assert.equal(r.semantics,definitions[i].semantics);
    assert.equal(r.measured_at,null);
  }
  assert.ok(Math.abs(rows[0].value-18.554)<0.001);
  assert.ok(Math.abs(rows[1].value-5.129)<0.001);
  assert.equal(history(db,{}).total,0);
});

test("failed flow reads retain raw evidence and cannot insert a partial batch", t => {
  const {db,send} = setup(t);
  const frame = Buffer.from(reads[1].response,"hex");
  function withValue(value) {
    frame.writeFloatBE(value,3);
    frame.writeUInt16LE(crc16(frame.subarray(0,7)),7);
    return {...reads[1],response:frame.toString("hex")};
  }
  const errors = [
    {payload:{reads:[reads[0]]}}, {payload:{reads:[...reads].reverse()}},
    {payload:{reads,measurements:[]}}, {task_version:"wrong"}, {profile_version:"old"},
    ...["01030440A422F8B733","02030440A422F8B732","018302C0F1","",null].map(response =>
      ({payload:{reads:[reads[0],{...reads[1],response}]}})),
    {payload:{reads:[reads[0],withValue(NaN)]}},
  ];
  errors.forEach((patch,i) => {
    const raw = send({...report,...patch,message_id:String(i)});
    assert.equal(raw.parse_status,"failed");
    assert.ok(raw.parse_error);
  });
  assert.equal(db.prepare("SELECT COUNT(*) FROM telemetry_measurements").pluck().get(),0);
  send({...report,payload:{reads:[reads[0],withValue(-2)]}});
  assert.deepEqual(db.prepare("SELECT value_quality FROM telemetry_measurements ORDER BY id").pluck().all(),["unverified","invalid"]);
  createProfile(db,"isolated",{version:"new",parser_version:task,definitions:[definitions[0],{...definitions[1],unit:"L"}]});
  assert.equal(send({...report,message_id:"wrong-unit",profile_version:"new"}).parse_status,"failed");
  assert.equal(history(db,{}).total,0);
});
