import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../db.js";
import { randomBytes } from "node:crypto";
import { createLogin } from "../access.js";
import { buildApp } from "../app.js";
import { createProfile } from "../profiles.js";
import { gateways, sensors } from "../status.js";
import { history } from "../queries.js";
import { receivePacket } from "./receive.js";

const gateway = "123456789012345";
const time = "2026-12-12T00:00:00.000Z";
const now = Date.parse(time);
const base = { protocol_version: "1.0", gateway_id: gateway, test_mode: false, source: "device",
  sensor_id: "level", sensor_type: "water_level", profile_version: "v1", message_id: "a", sequence: 1,
  device_timestamp: time, payload: { measurements: [{ measurement_code: "depth", unit: "cm", value: 4, value_quality: "valid" }] } };
function setup(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  db.prepare("INSERT INTO gateways(id,name,transport,timeout_seconds) VALUES (?,?,?,?)").run(gateway, "test", "MQTT", 120);
  for (const [id, type, code, unit] of [
    ["level", "water_level", "depth", "cm"], ["flow", "electromagnetic_flow", "rate", "m³/h"], ["rain", "rainfall", "rain", "mm"],
  ]) {
    db.prepare("INSERT INTO sensors(id,name,type,gateway_id,freshness_seconds) VALUES(?,?,?,?,?)").run(id, id, type, gateway, 120);
    createProfile(db, id, { version: "v1", parser_version: "fieldwater-json-v1",
      definitions: [{ measurement_code: code, unit, required: true }] });
  }
  return db;
}
function send(db, body, channel = "telemetry", overrides = {}) {
  const packet = { topic: "fieldwater/v1/gateways/" + gateway + "/" + channel, qos: 1,
    payload: Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)), ...overrides };
  const id = receivePacket(db, packet, time);
  return db.prepare("SELECT * FROM telemetry_raw WHERE id=?").get(id);
}

test("MQTT ties history to the registered instrument, audits QoS deliveries and preserves conflicts", t => {
  const db = setup(t);
  const row = send(db, base);
  assert.equal(row.parse_status, "parsed");
  assert.equal(row.mqtt_qos, 1);
  assert.equal(row.report_sequence, 1);
  assert.equal(row.raw_payload.toString(), JSON.stringify(base));
  assert.equal(send(db, base).duplicate_of, row.id);
  assert.equal(send(db, { ...base, sequence: 2 }).parse_status, "conflict");
  assert.equal(history(db, {}).total, 1);
  assert.equal(sensors(db, now).find(s => s.id === "rain").data_status, "no_data");
  for (const [id, type, code, unit] of [["rain", "rainfall", "rain", "mm"], ["flow", "electromagnetic_flow", "rate", "m³/h"]]) {
    send(db, { ...base, message_id: id, sensor_id: id, sensor_type: type, device_timestamp: null,
      payload: { measurements: [{ measurement_code: code, value: 0, unit, value_quality: "valid" }] } });
  }
  assert.equal(history(db, {}).total, 3);
  assert.equal(history(db, { time_basis: "measured_at" }).total, 1);
});

test("untrusted sources, invalid packets, QoS 0, retained data and topic mismatch stay out of observations", t => {
  const db = setup(t);
  for (const body of [Buffer.from([0xff]), Buffer.from("{"), { ...base, source: "demo" },
    { ...base, gateway_id: "other" }, { ...base, message_id: "" }, { ...base, sensor_id: "unknown" },
    { ...base, test_mode: true }, { ...base, device_timestamp: { toString: null } }])
    assert.equal(send(db, body).parse_status, "rejected");
  for (const overrides of [{ qos: 0 }, { retain: true }, { topic: "lansense/v1/" + gateway + "/up" }])
    assert.equal(send(db, base, "telemetry", overrides).parse_status, "rejected");
  assert.equal(gateways(db, now)[0].status, "pending");
  for (const [i, patch] of [{ profile_version: "old" }, { sequence: -1 }, { sensor_type: "rainfall" },
    { payload: { measurements: [{ measurement_code: "depth", unit: "mm", value: 4 }] } }].entries())
    assert.equal(send(db, { ...base, ...patch, message_id: "bad" + i }).parse_status, "failed");
  assert.equal(history(db, {}).total, 0);
  assert.equal(send(db, base).parse_status, "parsed");
});

test("fresh heartbeats and last wills affect only gateway state, stale messages never revive it", t => {
  const db = setup(t);
  const ready = { type: "ready", imei: gateway, task_version: "water_mqtt_candidate", timestamp: now / 1000 };
  send(db, ready, "status");
  assert.equal(gateways(db, now)[0].status, "online");
  assert.equal(gateways(db, now + 121000)[0].status, "offline");
  assert.ok(sensors(db, now).every(s => s.data_status === "no_data"));
  send(db, Buffer.from("offline"), "status");
  assert.equal(send(db, { ...ready, timestamp: now / 1000 - 90 }, "status").parse_status, "rejected");
  assert.equal(gateways(db, now)[0].status, "communication_error");
  send(db, ready, "status");
  assert.equal(gateways(db, now)[0].status, "online");
});

test("LanSenseCloud water task needs explicit mapping, retains samples without a stable message ID", t => {
  const db = setup(t);
  const msg = { type: "report", schema_version: 2, imei: gateway, report_sequence: 5, test_mode: false,
    task_version: "water_mqtt_candidate", timestamp: now / 1000, water_level_mm: 12.3, water_current_ma: 5,
    water_current_sample_count: 5, water_4_20ma_status: "ok" };
  assert.equal(send(db, msg, "up").parse_status, "failed");
  createProfile(db, "level", { version: "v2", parser_version: "water_mqtt_candidate",
    definitions: [{ measurement_code: "water_level_mm", unit: "mm", semantics: "instantaneous" }] });
  assert.equal(send(db, msg, "up").parse_status, "parsed");
  assert.equal(send(db, msg, "up").message_id, null);
  assert.equal(send(db, { ...msg, water_current_sample_count: 4 }, "up").value_quality, "invalid");
  assert.equal(history(db, {}).total, 2);
  assert.equal(history(db, {}).rows[0].value, 12.3);
});

test("database failures roll back the entire MQTT delivery for broker redelivery", t => {
  const db = setup(t);
  db.exec("CREATE TRIGGER reject_write BEFORE INSERT ON telemetry_measurements BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.throws(() => send(db, base), /test failure/);
  assert.equal(db.prepare("SELECT count(*) n FROM telemetry_raw").get().n, 0);
  db.exec("DROP TRIGGER reject_write");
  assert.equal(send(db, base).parse_status, "parsed");
});

test("hosted API rejects loopback and foreign browser origins and reports actual subscriber state", async t => {
  const db = setup(t);
  const origin = "https://field.lansensecloud.cn";
  const password = randomBytes(24).toString("hex");
  let current = Date.now();
  const login = await createLogin(password);
  assert.throws(() => buildApp(db, { publicOrigin: origin }), /requires/);
  const app = buildApp(db, { logger: false, publicOrigin: origin, login, now: () => current });
  try {
    const signIn = secret => app.inject({ method: "POST", url: "/api/login", headers: { origin },
      payload: { username: "admin", password: secret } });
    for (const url of ["/api/devices", "/api/mqtt/status", "/api/telemetry/export.json", "/api/audit"])
      assert.equal((await app.inject(url)).statusCode, 401);
    assert.equal((await signIn("invalid")).statusCode, 401);
    const result = await signIn(password);
    assert.equal(result.statusCode, 200);
    assert.match(result.headers["set-cookie"], /Secure; HttpOnly; Path=\/; SameSite=Strict/);
    const cookie = result.headers["set-cookie"].split(";")[0];
    const create = site => app.inject({ method: "POST", url: "/api/gateways", headers: { origin: site, cookie },
      payload: { id: "test", name: "test" } });
    assert.equal((await create("http://127.0.0.1:5181")).statusCode, 403);
    assert.equal((await create("https://untrusted.invalid")).statusCode, 403);
    assert.equal((await create(origin)).statusCode, 201);
    const state = (await app.inject({ url: "/api/mqtt/status", headers: { cookie } })).json();
    assert.equal(state.status, "disabled");
    assert.equal(state.configured_gateways, 1);
    await app.inject({ method: "POST", url: "/api/logout", headers: { cookie, origin } });
    assert.equal((await app.inject({ url: "/api/devices", headers: { cookie } })).statusCode, 401);
    const next = (await signIn(password)).headers["set-cookie"].split(";")[0];
    current += 8 * 3600 * 1000;
    assert.equal((await app.inject({ url: "/api/devices", headers: { cookie: next } })).statusCode, 401);
  } finally { await app.close(); }
});

test("optional reported coordinates keep provenance and never use unknown, duplicate or out-of-installation locations",async t=>{
  const db=setup(t);
  const {reportedPosition}=await import("../reported-position.js");
  const location={longitude:110,latitude:31,coordinate_system:"WGS84",quality:"valid"};
  const locate=()=>reportedPosition(db,"level",gateway,time,time);
  assert.equal(locate(),null);
  for (const [i,changes] of [{quality:"invalid"},{coordinate_system:"unknown"},{longitude:0,latitude:0},{latitude:91},{longitude:"110"}].entries()){
    const raw=send(db,{...base,message_id:"bad-location-"+i,location:{...location,...changes}});
    assert.equal(raw.parse_status,"parsed");
    assert.equal(locate(),null);
  }
  const raw=send(db,{...base,message_id:"position",location});
  assert.equal(locate().crs,"GCJ-02");
  assert.ok(locate().lng>110 && locate().lng<110.01);
  assert.deepEqual(locate().original,{lng:110,lat:31,crs:"WGS84"});
  assert.equal(locate().raw_id,raw.id);
  send(db,{...base,message_id:"position",location});
  assert.equal(locate().raw_id,raw.id);
  send(db,{...base,message_id:"unverified-time",device_timestamp:null,location:{...location,longitude:111}});
  assert.equal(locate().original.lng,110);
  assert.equal(reportedPosition(db,"level",gateway,new Date(now+1).toISOString(),new Date(now+1000).toISOString()),null);
  assert.equal(reportedPosition(db,"rain",gateway,time,time),null);
});
