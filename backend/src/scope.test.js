import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./db.js";
import { buildApp } from "./app.js";
import { ingest } from "./ingest.js";
import { saveMap } from "./field-map.js";
import { createExperiment, createPlot, createInstallation } from "./research.js";
import { createSite } from "./scope.js";

const iso = second => new Date(Date.parse("2026-01-01T00:00:00Z") + second * 1000).toISOString();
function fixture(t) {
  const db = openDatabase(":memory:");
  const app = buildApp(db, { logger: false, now: () => Date.parse(iso(30)) });
  t.after(async () => { await app.close(); db.close(); });
  const get = async (url, status = 200) => {
    const res = await app.inject("/api/" + url);
    assert.equal(res.statusCode, status, res.body.slice(0, 150));
    return res.json();
  };
  const post = async (url, payload, status = 201) => {
    const res = await app.inject({ method: "POST", url: "/api/" + url, payload });
    assert.equal(res.statusCode, status, res.body);
    return res.json();
  };
  function sample(sensorId, measured, value, received = measured) {
    ingest(db, { gatewayId: "g", sensorId, transport: "test", source: "test",
      rawPayload: Buffer.from("fixture"), receivedAt: iso(received),
      deviceTimestamp: measured == null ? null : iso(measured), communicationVerified: true,
      parse: () => ({ measurement_code: "level", unit: "test", value, value_quality: "valid" }) });
  }
  return { db, get, post, sample, app };
}

function setup(db) {
  db.exec(`INSERT INTO gateways(id,name,timeout_seconds) VALUES('g','gateway',60);
    INSERT INTO sensors(id,gateway_id,type,name,freshness_seconds) VALUES
      ('a','g','water_level','a',60),('b','g','water_level','b',60),('c','g','water_level','c',60)`);
  for (const id of ["north", "south"]) {
    createSite(db, { id, name: id });
    createExperiment(db, { id, site_id: id, name: id });
    createPlot(db, { id, experiment_id: id, name: id });
  }
  for (const [sensor_id, plot_id, start, end] of [["a","north",0,10],["a","south",10],["b","north",0]])
    createInstallation(db, { sensor_id, plot_id, start_at: iso(start), end_at: end && iso(end) });
}

test("legacy experiments stay unclassified, explicit site assignment is atomic and audited", async t => {
  const { db, get, post } = fixture(t);
  await post("experiments", { id: "old", name: "original" });
  await post("sites", { id: "s", name: "site" });
  assert.equal((await get("scope")).experiments[0].site_id, null);
  assert.deepEqual(await get("experiments?site_id=s"), []);
  await post("experiments", { id:"x", name:"x", site_id:"bad" }, 404);
  assert.equal((await get("experiments")).length, 1);
  await post("experiments/old/site", { site_id:"s" }, 200);
  await post("experiments/old/site", { site_id:"s" }, 409);
  assert.equal((await get("sites"))[0].experiment_count, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM operation_audit WHERE action='assign_site'").get().n, 1);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("current location excludes old and clockless values, history and both exports follow original installation", async t => {
  const { db, app, get, sample } = fixture(t);
  setup(db);
  sample("a",9,4,21);
  sample("a",null,12,22);
  const current = await get("dashboard/overview?site_id=south");
  assert.equal(current.map, null);
  assert.equal(current.rows.length, 1);
  assert.equal(current.rows[0].metrics[0].latest_value, null);
  assert.equal(current.summary.sensors.fresh, 0);
  assert.equal(current.communicating, 1);
  sample("a",10,0,23);
  assert.equal((await get("dashboard/readings?plot_id=south"))[0].metrics[0].latest_value, 0);
  assert.deepEqual((await get("devices?site_id=north")).map(r => r.id), ["b"]);
  assert.deepEqual((await get("devices?site_id=north&history=1")).map(r => r.id), ["a","b"]);
  assert.equal((await get("gateways?site_id=north"))[0].sensor_count, 1);
  assert.equal((await get("dashboard/overview")).rows.length, 3);
  assert.equal((await get("telemetry/history")).total, 3);
  const filter = "?site_id=north&sensor_id=a&measurement_code=level&unit=test";
  assert.equal((await get("telemetry/history" + filter)).total, 1);
  assert.equal((await get("telemetry/statistics" + filter)).min, 4);
  assert.equal((await get("telemetry/latest" + filter))[0].value, 4);
  const exported = await get("telemetry/export.json" + filter);
  assert.equal(exported.manifest.filters.site_id, "north");
  assert.deepEqual(exported.rows.map(r => [r.site_id,r.value]), [["north",4]]);
  const csv = (await app.inject("/api/telemetry/history.csv" + filter)).body;
  assert.match(csv, /"north"/);
  assert.doesNotMatch(csv, /south/);
  await get("dashboard/overview?experiment_id=north&plot_id=south", 400);
  await get("dashboard/overview?site_id=north&experiment_id=south", 400);
  await get("dashboard/overview?site_id=absent", 404);
});

test("no arbitrary global map, map version reuse, installations and alarms stay in scope with shared gateway", async t => {
  const { db, get, sample } = fixture(t);
  setup(db);
  const draw = version => saveMap(db, "north", { version, mode:"plan", items: [
    { key:"a", label:"N", kind:"rect", plot_id:"north", points:[[0,0],[3,5]], pins:[] },
  ] });
  draw(0);
  sample("b", 8, 3);
  db.exec(`INSERT INTO alarms(gateway_id,sensor_id,raised_at,message,status)
    VALUES ('g','a','2026','one','open'),('g','b','2026','two','open'),('g',NULL,'2026','three','open')`);
  assert.equal((await get("dashboard/overview")).map, null);
  const path = "dashboard/field?overview=1&site_id=north";
  const north = await get(path);
  assert.equal(north.map.version, 1);
  assert.equal(north.stations[0].sensor_id, "b");
  assert.equal(north.pending, 2);
  assert.equal(north.summary.sensors.fresh, 1);
  assert.deepEqual((await get("alarms?site_id=north&status=open")).map(r => r.sensor_id), [null,"b"]);
  const next = path + "&map_key=" + north.map_key;
  assert.equal(Object.hasOwn(await get(next), "map"), false);
  draw(1);
  assert.equal((await get(next)).map.version, 2);
  assert.equal((await get("dashboard/overview?site_id=south")).map, null);
});
