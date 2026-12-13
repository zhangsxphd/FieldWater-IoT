import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import Fastify from "fastify";
import { registerAmap, readAmapConfig } from "./amap.js";

test("optional AMap proxy has a fixed origin, preserves style arguments and never returns the private code", async (t) => {
  assert.equal(readAmapConfig(""), null);
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  const jsKey = randomBytes(16).toString("hex");
  const securityCode = randomBytes(16).toString("hex");
  let capture,
    echo = false;
  registerAmap(app, { jsKey, securityCode }, async (url) => {
    capture = url;
    return new Response(echo ? url.href : "style");
  });
  assert.deepEqual((await app.inject("/api/field-map/sdk")).json(), { jsKey });
  const path = "/api/_AMapService/v4/map/styles?styleid=whitesmoke&key=test&jscode=ignored";
  assert.equal((await app.inject(path)).body, "style");
  assert.equal(capture.origin, "https://webapi.amap.com");
  assert.equal(capture.searchParams.get("styleid"), "whitesmoke");
  assert.equal(capture.searchParams.get("key"), jsKey);
  assert.ok(capture.searchParams.get("jscode") === securityCode);
  echo = true;
  const unavailable = await app.inject(path);
  assert.equal(unavailable.statusCode, 502);
  assert.ok(!unavailable.body.includes(securityCode));
  assert.equal((await app.inject("/api/_AMapService/other")).statusCode, 404);
});
