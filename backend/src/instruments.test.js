import { test } from "node:test";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { buildApp } from "./app.js";
import { openDatabase } from "./db.js";
import { createLogin } from "./access.js";

const origin = "https://field.test";
const meter = { id: "TEST-FM", imei: "012345678901234", type: "electromagnetic_flow", template: "flow-01" };
const retry = "/api/instruments/TEST-FM/enroll";

async function setup(t, enroll, hosted = true, readFlowPassword) {
  const db = openDatabase(":memory:");
  const password = randomBytes(24).toString("hex");
  const login = hosted ? await createLogin(password, "operator") : undefined;
  const app = buildApp(db, { publicOrigin: hosted ? origin : undefined, login, logger: false, enroll, readFlowPassword });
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
  return { db, post, detail };
}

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
