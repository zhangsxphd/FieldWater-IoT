import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./db.js";
import { buildApp } from "./app.js";
import { createPlot, createExperiment, installationAt } from "./research.js";
import {
  ring,
  area,
  contains,
  validShape,
  overlaps,
} from "./field-geometry.js";
import { listAudit } from "./audit.js";

const a = {
  key: "one",
  label: "A01",
  kind: "rect",
  points: [
    [0, 0],
    [5, 8],
  ],
  pins: [],
};
const b = {
  key: "two",
  label: "A02",
  kind: "polygon",
  points: [
    [5, 0],
    [10, 0],
    [10, 7],
    [5, 8],
  ],
  pins: [],
};
const pin = {
  point: [1, 1],
  sensor_id: "sensor-a",
  start_at: "2026-07-01T09:00:00+08:00",
};
function setup(t) {
  const db = openDatabase(":memory:"),
    app = buildApp(db, { logger: false });
  t.after(async () => {
    await app.close();
    db.close();
  });
  for (const id of ["exp", "other"]) createExperiment(db, { id, name: id });
  db.exec(
    "INSERT INTO gateways(id,name) VALUES('g','g'); INSERT INTO sensors(id,gateway_id,type,name) VALUES('sensor-a','g','rainfall','test')",
  );
  const url = "/api/experiments/exp/map";
  return {
    db,
    app,
    get: async () => (await app.inject({ url })).json(),
    save: async (items, version = 0, mode = "metric") =>
      app.inject({ method: "PUT", url, payload: { items, version, mode } }),
  };
}

test("geometry accepts touching edges and concave plots, detects crossings and containment", () => {
  assert.equal(area(ring(a)), 40);
  assert.equal(overlaps(ring(a), ring(b)), false);
  assert.equal(overlaps(ring(a), ring(a)), true);
  assert.ok(
    overlaps(ring(a), [
      [1, 2],
      [2, 2],
      [2, 4],
    ]),
  );
  assert.ok(
    overlaps(ring(a), [
      [-1, 2],
      [6, 2],
      [6, 4],
      [-1, 4],
    ]),
  );
  const poly = [
    [0, 0],
    [4, 0],
    [4, 4],
    [2, 2],
    [0, 4],
  ];
  assert.ok(validShape({ ...b, points: poly }));
  assert.ok(contains(poly, [1, 1]));
  assert.ok(contains(poly, [2, 2]));
  assert.ok(!contains(poly, [2, 3]));
  assert.ok(
    !validShape({
      ...b,
      points: [
        [0, 0],
        [5, 5],
        [0, 5],
        [3, 1],
      ],
    }),
  );
  assert.ok(
    !validShape({
      ...b,
      points: [
        [0, 0],
        [5, 0],
        [4, 0],
        [0, 2],
      ],
    }),
  );
});
test("map revision is atomic, preserves plot identity, history and installation dates", async (t) => {
  const { db, save, get } = setup(t);
  assert.deepEqual(await get(), { version: 0, items: [], mode: "plan" });
  const created = await save([
    { ...a, pins: [pin] },
    b,
    {
      key: "c",
      kind: "channel",
      points: [
        [0, 9],
        [10, 9],
      ],
      label: "主渠",
    },
  ]);
  assert.equal(created.statusCode, 200, created.body);
  const first = created.json(),
    plot = first.items[0];
  assert.deepEqual(await get(), first);
  assert.equal((await save([])).statusCode, 409);
  assert.equal((await save([{ ...plot, label: "A03" }], 1)).statusCode, 200);
  assert.equal((await get()).items[0].plot_id, plot.plot_id);
  assert.equal((await save([], 2)).statusCode, 200);
  assert.equal(
    installationAt(db, "sensor-a", pin.start_at).plot_id,
    plot.plot_id,
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM plots").get().n, 2);
  assert.equal(listAudit(db, { entity_type: "field_map" }).total, 3);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM telemetry_raw").get().n,
    0,
  );
});
test("invalid fields, cross-experiment references and install failures roll back every write", async (t) => {
  const { db, save, get, app } = setup(t);
  createPlot(db, { id: "otherplot", experiment_id: "other", name: "outside" });
  for (const bad of [
    { ...b, key: a.key },
    { ...b, label: a.label },
    { ...b, plot_id: "otherplot" },
    {
      ...b,
      points: [
        [4, 1],
        [6, 1],
        [5, 3],
      ],
    },
    {
      ...b,
      points: [
        [1, null],
        [2, 2],
        [3, 1],
      ],
    },
    { ...b, pins: [pin] },
    { ...b, pins: [{ ...pin, point: [6, 1] }] },
    { ...b, pins: [{ point: [6, 1], installation_id: 1 }] },
    { ...b, kind: "script" },
    {
      ...b,
      kind: "rect",
      points: [
        [0, 0],
        [8, 0],
      ],
    },
  ]) {
    const res = await save([{ ...a, pins: [pin] }, bad]);
    assert.ok([400, 409].includes(res.statusCode), res.body);
    assert.equal((await get()).version, 0);
  }
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM sensor_installations").get().n,
    0,
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM plots").get().n, 1);
  assert.equal(listAudit(db, { entity_type: "field_map" }).total, 0);
  assert.equal(
    (await app.inject({ url: "/api/experiments/unknown/map" })).statusCode,
    404,
  );
});
test("reuse an existing plot, place all facility types and prevent duplicate links", async (t) => {
  const { db, save } = setup(t);
  createPlot(db, {
    id: "existing",
    experiment_id: "exp",
    name: "already here",
  });
  const row = { ...a, plot_id: "existing" };
  assert.equal(
    (await save([row, { ...b, plot_id: row.plot_id }])).statusCode,
    400,
  );
  const items = [
    "channel",
    "road",
    "drain",
    "ridge",
    "inlet",
    "outlet",
    "pump",
    "station",
  ].map((kind, i) => ({
    kind,
    key: kind,
    label: kind,
    points:
      i < 4
        ? [
            [0, i],
            [1, i],
          ]
        : [[0, i]],
  }));
  assert.equal((await save([row, ...items], 0, "plan")).statusCode, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM plots").get().n, 1);
});

test("field location is versioned, experiment scoped and independent from plot edits", async (t) => {
  const { app, db, save, get } = setup(t);
  await save([a, b]);
  const ref = { name: "Isolated test", lng: 110, lat: 31, crs: "GCJ-02" };
  const set = (version, site) =>
    app.inject({
      url: "/api/experiments/exp/map/site",
      method: "PUT",
      payload: { version, site },
    });
  for (const invalid of [
    { lat: 130 },
    { lng: 199 },
    { crs: "WGS84" },
    { heading: 360 },
    { heading: "0" },
    { name: " " },
  ])
    assert.equal((await set(1, { ...ref, ...invalid })).statusCode, 400);
  assert.deepEqual((await set(1, ref)).json().site, ref);
  assert.equal((await set(1, null)).statusCode, 409);
  assert.equal((await save([a], 1)).statusCode, 409);
  const aligned = (await set(2, { ...ref, heading: 90 })).json().site;
  assert.deepEqual(aligned.anchor, [5, 4]);
  assert.equal(
    (await app.inject("/api/experiments/other/map")).json().site,
    undefined,
  );
  assert.deepEqual(
    (await app.inject("/api/dashboard/field")).json().map.site,
    aligned,
  );
  const earlier = await get();
  assert.deepEqual((await save([earlier.items[0]], 3)).json().site, aligned);
  assert.deepEqual(
    (await save([earlier.items[0]], 4, "plan")).json().site,
    ref,
  );
  assert.equal((await set(5, { ...ref, heading: 0 })).statusCode, 400);
  assert.equal((await set(5, null)).json().site, undefined);
  assert.equal(
    listAudit(db, { entity_type: "field_map" }).rows[0].before.site.name,
    ref.name,
  );
});
