import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./db.js";
import { buildApp } from "./app.js";
import { saveMap } from "./field-map.js";
import {
  createExperiment,
  createPlot,
  createInstallation,
  closeInstallation,
} from "./research.js";
import { ingest } from "./ingest.js";

const epoch = Date.parse("2026-07-18T00:00:00Z");
const iso = (s) => new Date(epoch + s * 1000).toISOString();
function fixture(t) {
  const db = openDatabase(":memory:");
  let seconds = 0;
  const app = buildApp(db, {
    logger: false,
    now: () => epoch + seconds * 1000,
  });
  t.after(async () => {
    await app.close();
    db.close();
  });
  const get = async (s, exp = "") => {
    seconds = s;
    const result = await app.inject(
      "/api/dashboard/field" + (exp ? "?experiment_id=" + exp : ""),
    );
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    return result.json();
  };
  db.exec(
    "INSERT INTO gateways(id,name,timeout_seconds) VALUES('g','g',20);INSERT INTO sensors(id,gateway_id,type,name,freshness_seconds) VALUES('s','g','water_level','s',10)",
  );
  function draw(id, pinned = true) {
    createExperiment(db, { id, name: id });
    return saveMap(db, id, {
      version: 0,
      mode: "plan",
      items: [
        {
          key: "plot",
          kind: "rect",
          label: "A",
          points: [
            [0, 0],
            [5, 8],
          ],
          pins: pinned
            ? [{ sensor_id: "s", point: [1, 2], start_at: iso(0) }]
            : [],
        },
      ],
    }).items[0];
  }
  const send = (measured, received, value = 1, value_quality = "valid") =>
    ingest(db, {
      gatewayId: "g",
      sensorId: "s",
      transport: "test",
      source: "test",
      rawPayload: Buffer.from("test"),
      receivedAt: iso(received),
      deviceTimestamp: measured == null ? null : iso(measured),
      communicationVerified: true,
      parse: () => ({
        measurement_code: "level",
        unit: "test",
        value,
        value_quality,
      }),
    });
  return { get, draw, send, db };
}
test("dashboard uses active installation and observed time, never transfers old points or backfills missing clocks", async (t) => {
  const { db, draw, send, get } = fixture(t);
  assert.equal((await get(0)).map, null);
  const a = draw("a"),
    b = draw("b", false);
  assert.deepEqual((await get(-1)).stations, []);
  send(-1, 1);
  send(null, 2);
  assert.deepEqual((await get(3)).stations[0].metrics[0].samples, []);
  send(3, 3, 0);
  const first = (await get(4)).stations[0];
  assert.deepEqual(first.point, [1, 2]);
  assert.equal(first.metrics[0].samples.length, 1);
  assert.equal(first.metrics[0].samples[0].value, 0);
  closeInstallation(db, a.pins[0].installation_id, { end_at: iso(5) });
  createInstallation(db, {
    plot_id: b.plot_id,
    sensor_id: "s",
    start_at: iso(5),
  });
  send(4, 6, 9);
  assert.deepEqual((await get(6, "a")).stations, []);
  const moved = (await get(6, "b")).stations[0];
  assert.equal(moved.point, null);
  assert.deepEqual(moved.metrics[0].samples, []);
  send(5, 7, 2);
  assert.equal((await get(8, "b")).stations[0].metrics[0].samples[0].value, 2);
});
test("dashboard separates last valid reading, failed sample, staleness and gateway loss", async (t) => {
  const { draw, send, get } = fixture(t);
  draw("test");
  for (let i = 0; i <= 30; i++) send(i, i, i);
  const metric = (await get(31)).stations[0].metrics[0];
  assert.equal(metric.samples.length, 24);
  assert.equal(metric.state, "fresh");
  const stale = (await get(42)).stations[0];
  assert.equal(stale.metrics[0].state, "stale");
  assert.equal(stale.gateway_status, "online");
  assert.equal((await get(51)).stations[0].gateway_status, "offline");
  send(52, 52, -5, "invalid");
  const bad = (await get(53)).stations[0].metrics[0];
  assert.equal(bad.state, "invalid_data");
  assert.equal(bad.samples.at(-1).value, 30);
  send(54, 54, 7);
  assert.equal((await get(55)).stations[0].metrics[0].state, "fresh");
});

test("display rain once per active gauge across the experiment, preserving its physical installation", async (t) => {
  const { db, draw, get } = fixture(t);
  const field = draw("a");
  draw("b", false);
  db.exec(
    "INSERT INTO sensors(id,gateway_id,type,name) VALUES('r','g','rainfall','Reference'),('r2','g','rainfall','Second'),('f','g','electromagnetic_flow','Inlet')",
  );
  createPlot(db, { id: "side", name: "Weather station", experiment_id: "a" });
  for (const sensor_id of ["r", "f"])
    createInstallation(db, {
      plot_id: "side",
      sensor_id,
      start_at: iso(0),
      end_at: iso(10),
    });
  createInstallation(db, {
    plot_id: field.plot_id,
    sensor_id: "r2",
    start_at: iso(5),
  });
  const first = (await get(4, "a")).stations;
  assert.deepEqual(
    first.map((s) => [s.sensor_id, s.display_scope]),
    [
      ["s", "plot"],
      ["r", "experiment"],
    ],
  );
  assert.equal(first[1].plot_id, "side");
  assert.equal(first[1].point, null);
  assert.deepEqual(
    (await get(5, "a")).stations.map((s) => s.sensor_id),
    ["s", "r", "r2"],
  );
  assert.deepEqual((await get(5, "b")).stations, []);
  assert.deepEqual(
    (await get(10, "a")).stations.map((s) => s.sensor_id),
    ["s", "r2"],
  );
});
