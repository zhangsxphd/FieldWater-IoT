import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { buildApp } from "./app.js";
import { openDatabase } from "./db.js";
import { createLogin } from "./access.js";

test("public nameplates are opt-in snapshots, revocable, audited and isolated from private data", async t => {
  const db = openDatabase(":memory:");
  const password = randomBytes(24).toString("hex");
  const app = buildApp(db, { publicOrigin: "https://field.example", login: await createLogin(password), logger: false });
  t.after(async () => { await app.close(); db.close(); });
  db.exec(`INSERT INTO gateways(id,name) VALUES('private-gw','private');
    INSERT INTO sensors(id,name,gateway_id,type,location,notes)
    VALUES('meter','personal','private-gw','electromagnetic_flow','private-location','private-notes')`);
  const pub = "/api/public/plates/meter";
  const hidden = async () => assert.deepEqual((await app.inject(pub)).json(), { plate: null });
  await hidden();
  assert.deepEqual((await app.inject(pub+"-missing")).json(), { plate: null });
  for (const url of ["/api/devices/meter", "/api/telemetry/latest", "/api/gateways", "/api/audit"])
    assert.equal((await app.inject(url)).statusCode, 401);
  const data = { title: "Flow", manufacturer: "Test", organization: "Lab", model: "A" };
  const url = "/api/plates/meter";
  assert.equal((await app.inject({ method: "PUT", url, payload: { ...data, published: true } })).statusCode, 401);
  const auth = await app.inject({ method: "POST", url: "/api/login", payload: { username: "admin", password } });
  const headers = { cookie: auth.headers["set-cookie"].split(";")[0] };
  const save = (payload, path=url) => app.inject({ method: "PUT", url:path, headers, payload });
  for (const invalid of ["false", null, 1]) assert.equal((await save({ ...data, published: invalid })).statusCode, 400);
  assert.equal((await save({ ...data, published:true }, url+"-missing")).statusCode, 404);
  assert.equal((await save({ ...data, published:true, gateway_id:"outside" })).statusCode, 200);
  db.exec("UPDATE sensors SET model='private-update'");
  const view = await app.inject(pub);
  assert.equal(view.headers["cache-control"], "no-store");
  assert.deepEqual(view.json(), { plate: { sensor_id:"meter", ...data } });
  assert.equal((await save({ ...data, published:false })).statusCode, 200);
  await hidden();
  assert.equal(db.prepare("SELECT gateway_id FROM sensors").get().gateway_id, "private-gw");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM operation_audit WHERE entity_type='nameplate'").get().n, 2);
});
