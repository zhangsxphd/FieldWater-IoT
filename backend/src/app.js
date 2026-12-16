import { registerManagement } from "./mqtt/dtu.js";
import { registerInstruments } from "./instruments.js";
import { registerPlates } from "./plates.js";
import { registerAmap } from "./amap.js";
import Fastify from "fastify";
import { fieldOverview } from "./field-overview.js";
import { installAccess } from "./access.js";
import { registerOperationsRoutes } from "./operations.js";
import { registerTelemetryRoutes } from "./telemetry-api.js";
import { recordAudit } from "./audit.js";
import { gateways, sensors } from "./status.js";
import { trustedMeasurement } from "./quality.js";
import { scoped } from "./scope.js";
import { inventory, overview, summarize } from "./dashboard.js";
import { availableSeries, latestInScope, history, rawRecords, events } from "./queries.js";
import { fail, text, id, instrumentId, seconds } from "./validation.js";

const types = ["water_level", "electromagnetic_flow", "rainfall"];
const gatewayFields = [
  "manufacturer",
  "model",
  "firmware_version",
  "transport",
  "location",
  "notes",
];
const sensorFields = ["manufacturer", "model", "location", "unit", "notes"];
function objectBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    fail("请求必须为 JSON 对象");
  return body;
}
export function buildApp(db, { developmentUi = true, publicOrigin, login, enroll, revoke, readFlowPassword, readRainPassword, amap = null, logger = true, mode = "live", now = Date.now } = {}) {
  if (mode === "demo" && !db.memory) throw new Error("Demo requires an in-memory database");
  const app = Fastify({ logger, bodyLimit: 65536 });
  app.decorate("mqtt", null);
  app.decorate("readFlowNow", null);
  app.decorate("readRainNow", null);
  app.decorate("dtuSend", null);
  app.setErrorHandler((error, req, reply) => {
    if (
      error.code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
      error.code === "SQLITE_CONSTRAINT_UNIQUE"
    )
      return reply.code(409).send({ error: "编号已存在" });
    const status = error.statusCode || 500;
    if (status >= 500) req.log.error(error);
    return reply
      .code(status)
      .send({ error: status >= 500 ? "服务器处理失败" : error.message });
  });
  // Loopback binding is not CSRF protection. Browser writes must originate from our own local UI.
  app.addHook("onRequest", async (req, reply) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
      req.headers.origin
    ) {
      const ports = [req.raw.socket.localPort];
      if (developmentUi) ports.push(5181);
      const allowed = ports.some(port => Number.isInteger(port) &&
        ["http://127.0.0.1:" + port, "http://localhost:" + port].includes(req.headers.origin));
      if (publicOrigin ? req.headers.origin !== publicOrigin : !allowed)
        return reply.code(403).send({ error: "不允许跨站修改本地数据" });
    }
  });
  if (publicOrigin) {
    if (mode !== "live" || !login || !/^https:\/\/[a-z0-9.-]+$/.test(publicOrigin))
      throw Error("Hosted FieldWater requires a dedicated login and HTTPS origin");
    installAccess(app, login, now);
    registerManagement(app,db,publicOrigin,now);
  } else {
    app.get("/api/health", async () => ({ status: "ok", mode }));
  }
  registerInstruments(app, db, { publicOrigin, enroll, revoke, readFlowPassword, readRainPassword });
  registerPlates(app, db);
  registerAmap(app, amap);
  app.get("/api/mqtt/status", async () => ({
    ...(app.mqtt || { status: "disabled" }),
    last_received_at: db.prepare("SELECT MAX(received_at) AS at FROM telemetry_raw WHERE mqtt_topic IS NOT NULL").get().at,
    configured_gateways: db.prepare("SELECT COUNT(*) AS n FROM gateways WHERE transport='MQTT'").get().n,
  }));
  app.get("/api/gateways", async req => scoped(req.query) ? inventory(db, req.query, now()).network : gateways(db, now()));
  app.get("/api/gateways/:id", async (req) => {
    const gateway = gateways(db, now()).find((g) => g.id === req.params.id);
    if (!gateway) fail("网关不存在", 404);
    return {
      ...gateway,
      sensors: sensors(db, now()).filter((s) => s.gateway_id === gateway.id),
    };
  });
  app.post("/api/gateways", async (req, reply) => {
    const b = objectBody(req.body),
      gid = id(b.id, "网关编号"),
      name = text(b.name, "网关名称", true);
    db.transaction(() => {
      db.prepare(
        `INSERT INTO gateways (id,name,${gatewayFields.join(",")},timeout_seconds) VALUES (?,?,?,?,?,?,?,?,?)`,
      ).run(
        gid,
        name,
        ...gatewayFields.map((f) => text(b[f], f)),
        seconds(b.timeout_seconds, "通信超时"),
      );
      recordAudit(db, { action: "create", entityType: "gateway", entityId: gid, before: null,
        after: db.prepare("SELECT * FROM gateways WHERE id=?").get(gid), source: "POST /api/gateways" });
    })();
    return reply.code(201).send({ id: gid });
  });
  app.put("/api/gateways/:id", async (req) => {
    const old = db
      .prepare("SELECT * FROM gateways WHERE id=?")
      .get(req.params.id);
    if (!old) fail("网关不存在", 404);
    const b = { ...old, ...objectBody(req.body) };
    if (b.id !== old.id) fail("网关编号不可修改");
    db.transaction(() => {
      db.prepare(
        `UPDATE gateways SET name=?,${gatewayFields.map((f) => `${f}=?`).join(",")},timeout_seconds=? WHERE id=?`,
      ).run(
        text(b.name, "网关名称", true),
        ...gatewayFields.map((f) => text(b[f], f)),
        seconds(b.timeout_seconds, "通信超时"),
        old.id,
      );
      recordAudit(db, { action: "update", entityType: "gateway", entityId: old.id, before: old,
        after: db.prepare("SELECT * FROM gateways WHERE id=?").get(old.id), source: "PUT /api/gateways/:id" });
    })();
    return { id: old.id };
  });
  for (const url of ["/api/devices", "/api/sensors"])
    app.get(url, async req => scoped(req.query) ? inventory(db, req.query, now(), { historical: req.query.history === "1" }).rows : sensors(db, now()));
  app.post("/api/devices", async (req, reply) => {
    const b = objectBody(req.body),
      sid = instrumentId(b.id),
      gid = id(b.gateway_id, "网关编号");
    if ("timeout_seconds" in b || "transport" in b)
      fail("网关通信设置请在网关管理中修改");
    if (!types.includes(b.type)) fail("传感器类型无效");
    if (!db.prepare("SELECT id FROM gateways WHERE id=?").get(gid))
      fail("请先登记网关");
    if (db.prepare("SELECT 1 FROM mqtt_enrollments WHERE gateway_id=? AND group_code IS NOT NULL").get(gid))
      fail("此 IMEI 属于独占仪器分组，已绑定一台仪器，不能共用", 409);
    db.transaction(() => {
      db.prepare(
        `INSERT INTO sensors (id,gateway_id,type,name,${sensorFields.join(",")},freshness_seconds) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        sid,
        gid,
        b.type,
        text(b.name, "传感器名称", true),
        ...sensorFields.map((f) => text(b[f], f)),
        seconds(b.freshness_seconds, "数据有效期"),
      );
      recordAudit(db, { action: "create", entityType: "sensor", entityId: sid, before: null,
        after: db.prepare("SELECT * FROM sensors WHERE id=?").get(sid), source: "POST /api/devices" });
    })();
    return reply.code(201).send({ id: sid });
  });
  app.put("/api/devices/:id", async (req) => {
    const old = db
      .prepare("SELECT * FROM sensors WHERE id=?")
      .get(req.params.id);
    if (!old) fail("传感器不存在", 404);
    const input = objectBody(req.body);
    if ("timeout_seconds" in input || "transport" in input)
      fail("网关通信设置请在网关管理中修改");
    const b = { ...old, ...input };
    if (
      b.id !== old.id ||
      b.type !== old.type ||
      b.gateway_id !== old.gateway_id
    )
      fail("已有传感器的编号、类型和网关关联不可直接修改");
    db.transaction(() => {
      db.prepare(
        `UPDATE sensors SET name=?,${sensorFields.map((f) => `${f}=?`).join(",")},freshness_seconds=? WHERE id=?`,
      ).run(
        text(b.name, "传感器名称", true),
        ...sensorFields.map((f) => text(b[f], f)),
        seconds(b.freshness_seconds, "数据有效期"),
        old.id,
      );
      recordAudit(db, { action: "update", entityType: "sensor", entityId: old.id, before: old,
        after: db.prepare("SELECT * FROM sensors WHERE id=?").get(old.id), source: "PUT /api/devices/:id" });
    })();
    return { id: old.id };
  });
  app.put("/api/devices/:id/listing", async req => {
    if (publicOrigin && req.headers.origin !== publicOrigin) fail("请从本站操作", 403);
    const { gateway_id, removed } = objectBody(req.body);
    if (typeof removed !== "boolean" || typeof gateway_id !== "string" || Object.keys(req.body).length !== 2)
      fail("请核对仪器、网关和列表操作");
    return db.transaction(() => {
      const row = db.prepare("SELECT id,gateway_id,removed_from_list_at FROM sensors WHERE id=?").get(req.params.id);
      if (!row) fail("仪器不存在", 404);
      if (row.gateway_id !== gateway_id) fail("网关绑定已改变，请刷新后重新选择", 409);
      if (Boolean(row.removed_from_list_at) === removed) return row;
      const occurredAt = new Date().toISOString();
      const after = { ...row, removed_from_list_at: removed ? occurredAt : null };
      db.prepare("UPDATE sensors SET removed_from_list_at=? WHERE id=?").run(after.removed_from_list_at, row.id);
      recordAudit(db, {
        action: removed ? "remove_from_list" : "restore_to_list", entityType: "sensor", entityId: row.id,
        source: "PUT /api/devices/:id/listing", actor: publicOrigin ? "field_admin" : "local_operator",
        occurredAt, before: row, after,
      });
      return after;
    }).immediate();
  });
  const readOverview = db.transaction(q => overview(db, q, now(), amap));
  const readField = db.transaction(experiment => fieldOverview(db, experiment, now()));
  for (const route of ["/api/dashboard/overview", "/api/dashboard/field"]) {
    app.get(route, async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const q = req.query;
      if (route.endsWith("/overview") || q.overview === "1" || q.site_id || q.plot_id) return readOverview(q);
      return { ...readField(q.experiment_id), amap_enabled: Boolean(amap) };
    });
  }
  app.get("/api/dashboard/readings", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    return inventory(db, req.query, now(), { readings: true }).rows;
  });
  app.get("/api/dashboard/summary", async req => summarize(db, inventory(db, req.query, now())));
  app.get("/api/telemetry/series", async req => availableSeries(db, req.query));
  app.get("/api/telemetry/latest", async req => scoped(req.query) ? latestInScope(db, req.query) :
    db
      .prepare(
        `SELECT m.*,s.name AS sensor_name,s.gateway_id,r.transport,r.device_timestamp FROM telemetry_measurements m JOIN sensors s ON s.id=m.sensor_id JOIN telemetry_raw r ON r.id=m.raw_id
    WHERE ${trustedMeasurement()} AND m.id=(SELECT m2.id FROM telemetry_measurements m2 WHERE m2.sensor_id=m.sensor_id AND m2.measurement_code=m.measurement_code AND m2.unit=m.unit AND ${trustedMeasurement("m2")} ORDER BY COALESCE(m2.measured_at,m2.received_at) DESC,m2.id DESC LIMIT 1) ORDER BY m.received_at DESC`,
      )
      .all(),
  );
  app.get("/api/telemetry/history", async (req) => history(db, req.query));
  app.get("/api/telemetry/raw", async (req) => rawRecords(db, req.query));
  app.get("/api/events", async (req) => events(db, req.query));
  app.get("/api/telemetry/raw/:id", async (req) => {
    if (!/^[1-9]\d*$/.test(req.params.id)) fail("原始记录编号无效");
    const row = db
      .prepare("SELECT * FROM telemetry_raw WHERE id=?")
      .get(req.params.id);
    if (!row) fail("原始记录不存在", 404);
    return {
      ...row,
      raw_payload: row.raw_payload.toString("hex"),
      measurements: db
        .prepare("SELECT * FROM telemetry_measurements WHERE raw_id=?")
        .all(row.id),
    };
  });
  registerOperationsRoutes(app, db, now);
  registerTelemetryRoutes(app, db, { mode, now });
  return app;
}
