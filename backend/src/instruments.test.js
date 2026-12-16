import { test } from "node:test";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { buildApp } from "./app.js";
import { openDatabase } from "./db.js";
import { createLogin } from "./access.js";

const origin = "https://field.test";
const meter = { id: "TEST-FM", imei: "012345678901234", type: "electromagnetic_flow", template: "flow-01" };
const retry = "/api/instruments/TEST-FM/enroll";

async function setup(t, enroll, hosted = true, readFlowPassword, revoke) {
  const db = openDatabase(":memory:");
  const password = randomBytes(24).toString("hex");
  const login = hosted ? await createLogin(password, "operator") : undefined;
  const app = buildApp(db, { publicOrigin: hosted ? origin : undefined, login, logger: false, enroll, revoke, readFlowPassword });
  t.after(async () => { await app.close(); db.close(); });
  const headers = {};
  if (hosted) {
    const response = await app.inject({ method: "POST", url: "/api/login",
      headers: { origin }, payload: { username: "operator", password } });
    headers.cookie = response.headers["set-cookie"].split(";")[0];
    headers.origin = origin;
  }
  const post = (payload = meter, url = "/api/instruments", extra = {}) =>
    app.inject({ method: "POST", url, payload, headers: { ...headers, ...extra } });
  const detail = async () => (await app.inject({ url: "/api/devices/TEST-FM", headers })).json();
  const remove = (payload = { imei: meter.imei, confirm: meter.imei.slice(-4) }, extra = {}) =>
    app.inject({ method: "DELETE", url: "/api/instruments/" + meter.id, payload, headers: { ...headers, ...extra } });
  const erase = (sid,payload,extra={}) => app.inject({method:"DELETE", url:"/api/devices/"+sid,headers:{...headers,...extra},payload});
  return { db, post, detail, remove, erase };
}

test("permanent deletion is bound to the signed-in origin, gateway, registration and exact code", async t => {
  let revoked = 0;
  const { db, post, detail, erase } = await setup(t, async () => "issued", true, undefined, async (imei,_,permanent) => {
    assert.equal(imei,meter.imei);
    assert.equal(permanent,true);
    assert.equal(db.prepare("SELECT approved FROM device_erasures").pluck().get(),0);
    return ++revoked===1 ? "retained" : "revoked";
  });
  assert.equal((await post()).statusCode, 201);
  const key=(await detail()).registration_key;
  const payload={gateway_id:meter.imei,confirm:meter.id,registration_key:key};
  assert.equal((await erase(meter.id,payload,{cookie:""})).statusCode,401);
  assert.equal((await erase(meter.id,payload,{origin:""})).statusCode,403);
  assert.equal((await erase(meter.id,{...payload,confirm:"wrong"})).statusCode,400);
  assert.equal((await erase(meter.id,{...payload,gateway_id:"wrong"})).statusCode,409);
  assert.equal(revoked,0);
  assert.equal((await erase(meter.id,payload)).statusCode,409);
  assert.equal((await detail()).mqtt_setup,"issued");
  assert.equal((await erase(meter.id,payload)).statusCode,200);
  for (const table of ["sensors","gateways","protocol_profiles","operation_audit","mqtt_enrollments","device_erasures"])
    assert.equal(db.prepare("SELECT count(*) FROM "+table).pluck().get(),0,table);
  assert.equal((await post()).statusCode,201);
  assert.equal((await erase(meter.id,payload)).statusCode,409);
  assert.equal(revoked,2);
});

test("installation on creation is atomic and does not issue an account for an invalid plot", async t=>{
  const issued=[];
  const { db, post, detail }=await setup(t,async imei=>{issued.push(imei);return "issued"});
  const registration={...meter,plot_id:"p",start_at:"2026-01-01T00:00:00Z",station_name:"Test",city:"Test city",freshness_seconds:90};
  assert.equal((await post(registration)).statusCode,400);
  assert.equal(db.prepare("select count(*) from gateways").pluck().get(),0);
  assert.deepEqual(issued,[]);
  await post({id:"e",name:"Experiment"},"/api/experiments");
  await post({id:"p",experiment_id:"e",name:"Plot"},"/api/plots");
  assert.equal((await post(registration)).statusCode,201);
  const d=await detail();
  assert.equal(d.installations[0].plot_id,"p");
  assert.equal(d.station_name,"Test");
  assert.equal(d.freshness_seconds,90);
});

test("single meter registration requires explicit hosted login, origin and template, issues once without seeding telemetry", async t => {
  const secret = randomBytes(24).toString("hex");
  const calls = [];
  const { db, post, detail } = await setup(t, async imei => { calls.push(imei); return "issued"; }, true, () => secret);
  assert.equal((await post(meter, undefined, { cookie: "" })).statusCode, 401);
  for (const site of ["", "https://other.test"])
    assert.equal((await post(meter, undefined, { origin: site })).statusCode, 403);
  for (const invalid of [{ imei: 123456789012345 }, { imei: "bad" }, { type: "rainfall" },
    { template: "unknown" }, { timeout_seconds: 100 }, { password: "x" }])
    assert.equal((await post({ ...meter, ...invalid })).statusCode, 400);
  const response = await post();
  assert.equal(response.statusCode, 201);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.json().mqtt.state, "issued");
  assert.deepEqual(response.json().mqtt, { state: "issued", group: "flow" });
  const result = await detail();
  assert.equal(result.gateway_id, meter.imei);
  assert.equal(result.gateway.transport, "MQTT");
  assert.equal(result.gateway.timeout_seconds, 180);
  assert.equal(result.name, "电磁流量计 TEST-FM");
  assert.equal(result.profiles[0].parser_version, "fieldwater-flow-rtu-v1");
  assert.deepEqual(result.profiles[0].definitions.map(d => [d.measurement_code, d.unit, d.required]),
    [["flow_rate", "m³/h", true], ["forward_volume", "m³", true]]);
  assert.equal(result.mqtt_setup, "issued");
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.ok(!db.serialize().includes(Buffer.from(secret)));
  for (const name of ["nameplates", "telemetry_raw", "telemetry_measurements"])
    assert.equal(db.prepare("SELECT count(*) n FROM " + name).get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM operation_audit").get().n, 4);
  assert.equal((await post({}, retry)).statusCode, 409);
  assert.equal((await post({ ...meter, id: "other" })).statusCode, 409);
  assert.equal((await post({ ...meter, imei: "987654321012345" })).statusCode, 409);
  assert.equal(db.prepare("SELECT count(*) n FROM gateways").get().n, 1);
  assert.deepEqual(calls, [meter.imei]);
  assert.equal(result.mqtt_group, "flow");
  const base = "/api/mqtt/groups/flow/";
  const confirm = { confirm: "flow" };
  assert.equal((await post(confirm, base+"password", { cookie:"" })).statusCode, 401);
  assert.equal((await post(confirm, base+"password", { origin:"" })).statusCode, 403);
  const reveal = await post(confirm, base+"password");
  assert.ok(reveal.json().password === secret);
  assert.equal(reveal.headers["cache-control"], "no-store");
  assert.ok(!db.serialize().includes(Buffer.from(secret)));
  assert.equal((await post({ ...confirm, enabled:true, command:"other" }, base+"polling")).statusCode, 400);
  const read = "/api/instruments/TEST-FM/read";
  const code = { measurement_code: "flow_rate" };
  assert.equal((await post(code, read, { cookie: "" })).statusCode, 401);
  assert.equal((await post(code, read, { origin: "" })).statusCode, 403);
  assert.equal((await post({ ...code, command: "invalid" }, read)).statusCode, 400);
  assert.equal((await post(code, read)).statusCode, 409);
  for (const interval_minutes of [0, -1, 1.5, 1441, null, "15"])
    assert.equal((await post({ ...confirm, enabled:true, interval_minutes }, base+"polling")).statusCode,400);
  assert.equal((await post({ ...confirm, enabled:true }, base+"polling")).json().interval_minutes,15);
  assert.equal((await post({ ...confirm, enabled:true, interval_minutes: 30 }, base+"polling")).json().interval_minutes,30);
  assert.equal((await post({ ...confirm, enabled:false }, base+"polling")).json().enabled,false);
  assert.equal((await post({ id:"rain", type:"rainfall", gateway_id:meter.imei, name:"station" }, "/api/devices")).statusCode,409);
});

test("failure is retryable without exposing worker details, concurrent retry and repeated issuance are blocked", async t => {
  let attempts = 0, release, ready;
  const started = new Promise(resolve => { ready = resolve; });
  const { post, detail } = await setup(t, async () => {
    if (++attempts === 1) throw Error("private error");
    return new Promise(resolve => { release = resolve; ready(); });
  });
  const created = await post();
  assert.equal(created.statusCode, 201);
  assert.doesNotMatch(created.body, /private error/);
  assert.deepEqual(created.json().mqtt, { state: "failed", group: "flow" });
  assert.equal((await detail()).mqtt_setup, "failed");
  const pending = post({}, retry).then(r => r.json());
  await started;
  assert.equal((await post({}, retry)).statusCode, 409);
  release("existing");
  assert.deepEqual(await pending, { state: "existing", group: "flow" });
  assert.equal((await post({}, retry)).statusCode, 409);
  assert.equal((await detail()).mqtt_setup, "existing");
  assert.equal(attempts, 2);
});

test("existing gateway fields stay intact, unknown hardware needs separate profile and account", async t => {
  let calls = 0;
  const { db, post, detail } = await setup(t, () => { calls++; });
  db.prepare("INSERT INTO gateways(id,name,transport,timeout_seconds) VALUES (?,'original','TCP',500)").run(meter.imei);
  assert.equal((await post()).statusCode, 409);
  db.exec("UPDATE gateways SET transport='MQTT'");
  const original = db.prepare("SELECT * FROM gateways").get();
  const result = await post({ ...meter, name: "雨量", type: "rainfall", template: null });
  assert.equal(result.statusCode, 201);
  assert.equal(result.json().mqtt, null);
  assert.deepEqual((await detail()).profiles, []);
  assert.equal((await post({}, retry)).statusCode, 404);
  assert.deepEqual(db.prepare("SELECT * FROM gateways").get(), original);
  assert.equal(calls, 0);
});

test("profile failure rolls back gateway, instrument and audits, local mode never provisions", async t => {
  let calls = 0;
  const { db, post } = await setup(t, () => { calls++; }, false);
  db.exec("CREATE TRIGGER reject_profile BEFORE INSERT ON protocol_profiles BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  assert.equal((await post()).statusCode, 500);
  for (const table of ["gateways", "sensors", "operation_audit", "mqtt_enrollments"])
    assert.equal(db.prepare("SELECT count(*) n FROM " + table).get().n, 0);
  db.exec("DROP TRIGGER reject_profile");
  assert.equal((await post()).json().mqtt, null);
  assert.equal((await post({}, retry)).statusCode, 404);
  assert.equal(calls, 0);
});

test("withdrawing an unused meter requires login, same origin and exact binding; unrelated profiles stay protected", async t => {
  const revoked = [];
  const { db, post, remove } = await setup(t, async () => "issued", true, null, async imei => {
    revoked.push(imei);
    return "revoked";
  });
  await post();
  await post({ ...meter, id: "OTHER", imei: "012345678901235" });
  const profile = db.prepare("SELECT * FROM protocol_profiles WHERE sensor_id=?").get(meter.id);
  assert.throws(() => db.prepare("DELETE FROM protocol_profiles WHERE id=?").run(profile.id), /immutable/);
  assert.equal((await remove(undefined, { cookie: "" })).statusCode, 401);
  assert.equal((await remove(undefined, { origin: "" })).statusCode, 403);
  assert.equal((await remove({ imei: meter.imei, confirm: "1111" })).statusCode, 400);
  assert.equal((await remove({ imei: "012345678901235", confirm: "1235" })).statusCode, 409);
  assert.deepEqual(revoked, []);
  assert.equal((await remove()).statusCode, 200);
  assert.equal((await remove()).statusCode, 404);
  assert.deepEqual(revoked, [meter.imei]);
  for (const table of ["gateways","sensors","protocol_profiles","mqtt_enrollments"])
    assert.equal(db.prepare("SELECT COUNT(*) FROM " + table).pluck().get(), 1);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_audit WHERE entity_id IN (?,?)").pluck().get(meter.imei,meter.id),0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_audit WHERE entity_type='protocol_profile' AND entity_id=?").pluck().get(String(profile.id)),0);
  assert.equal((await post()).statusCode, 201);
  assert.throws(() => db.prepare("DELETE FROM protocol_profiles WHERE sensor_id=?").run(meter.id), /immutable/);
});

test("withdrawal refuses gateway-only raw evidence, shared gateways, and saved nameplates before revocation", async t => {
  let called = false;
  const { db, post, remove } = await setup(t, async () => "issued", true, null, async () => { called = true; });
  await post();
  db.prepare("INSERT INTO sensors(id,name,type,gateway_id) VALUES('shared','test','rainfall',?)").run(meter.imei);
  assert.equal((await remove()).statusCode, 409);
  db.exec("DELETE FROM sensors WHERE id='shared'");
  db.prepare("INSERT INTO nameplates(sensor_id,title,published) VALUES(?,'draft',0)").run(meter.id);
  assert.equal((await remove()).statusCode, 409);
  db.exec("DELETE FROM nameplates");
  db.prepare(`INSERT INTO telemetry_raw(gateway_id,raw_payload,received_at,transport,source,parse_status)
    VALUES(?,X'00',CURRENT_TIMESTAMP,'mqtt','test','rejected')`).run(meter.imei);
  assert.equal((await remove()).statusCode, 409);
  assert.equal(called, false);
  assert.equal(db.prepare("SELECT state FROM mqtt_enrollments").pluck().get(), "issued");
});

test("revocation errors or concurrent evidence keep the registration and recover access without deleting data", async t => {
  let release, entered, calls = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const { db, post, remove } = await setup(t, async () => "existing", true, null, async () => {
    if (++calls === 1) throw Error("private error");
    entered();
    return new Promise(resolve => { release = resolve; });
  });
  await post();
  const failed = await remove();
  assert.equal(failed.statusCode, 409);
  assert.doesNotMatch(failed.body, /private error/);
  const pending = remove().then(r => r.statusCode);
  await started;
  assert.equal((await remove()).statusCode, 409);
  assert.equal((await post({}, retry)).statusCode, 409);
  db.prepare("INSERT INTO device_events(gateway_id,event_type,occurred_at) VALUES(?,'heartbeat',CURRENT_TIMESTAMP)").run(meter.imei);
  release("revoked");
  assert.equal(await pending, 409);
  assert.equal(db.prepare("SELECT state FROM mqtt_enrollments").pluck().get(), "existing");
  assert.equal(db.prepare("SELECT count(*) FROM device_events").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM operation_audit WHERE action='delete'").pluck().get(), 0);
});

test("legacy credentials are left intact without attempting group reissue", async t => {
  let issued = 0;
  const { db, post, remove } = await setup(t, async () => { issued++; return "issued"; }, true, null, async () => "retained");
  await post();
  assert.equal((await remove()).statusCode, 409);
  assert.equal(issued, 1);
  assert.equal(db.prepare("SELECT state FROM mqtt_enrollments").pluck().get(), "issued");
});
