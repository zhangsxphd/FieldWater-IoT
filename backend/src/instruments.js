import { registerWithdrawal } from "./withdraw.js";
import { fail, id, text } from "./validation.js";
import { flowTemplate } from "./modules/protocols/flow.js";
import { createProfile } from "./profiles.js";
import { recordAudit } from "./audit.js";

const names = { electromagnetic_flow: "电磁流量计", rainfall: "雨量计", water_level: "水位计" };
const source = "POST /api/instruments";

function addInstrument(db, body, hosted) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["id", "imei", "name", "type", "template"].includes(key)))
    fail("只需填写仪器类型、编号、IMEI 和可选名称");
  const sid = id(body.id, "仪器编号");
  const gid = text(body.imei, "IMEI", true);
  if (!/^\d{15}$/.test(gid)) fail("请填写设备上的 15 位数字 IMEI");
  const flow = body.template === "flow-01";
  if (typeof body.type !== "string" || !Object.hasOwn(names, body.type) ||
      (body.template != null && (!flow || body.type !== "electromagnetic_flow")))
    fail("仪器类型与接入模板不匹配");
  const name = text(body.name, "仪器名称") || names[body.type] + " " + sid;
  if (db.prepare("SELECT 1 FROM sensors WHERE id=?").get(sid)) fail("仪器编号已存在，请查看原仪器", 409);
  const gateway = db.prepare("SELECT * FROM gateways WHERE id=?").get(gid);
  if (gateway && gateway.transport !== "MQTT") fail("此 IMEI 已用于其他通信方式，请核对设备", 409);
  if (db.prepare("SELECT 1 FROM sensors WHERE gateway_id=?").get(gid))
    fail("此 IMEI 已关联仪器。若确实共用一台设备，请取消后选择「关联已有网关」", 409);
  function audit(entityType, after) {
    recordAudit(db, { action: "create", entityType, entityId: after.id, after, source });
  }
  if (!gateway) {
    db.prepare("INSERT INTO gateways (id,name,transport,timeout_seconds) VALUES (?,?,'MQTT',180)")
      .run(gid, "DTU " + gid);
    audit("gateway", db.prepare("SELECT * FROM gateways WHERE id=?").get(gid));
  }
  db.prepare("INSERT INTO sensors (id,gateway_id,type,name,freshness_seconds) VALUES (?,?,?,?,?)")
    .run(sid, gid, body.type, name, flow ? 180 : null);
  audit("sensor", db.prepare("SELECT * FROM sensors WHERE id=?").get(sid));
  if (flow) {
    audit("protocol_profile", createProfile(db, sid, flowTemplate()));
    if (hosted) db.prepare("INSERT INTO mqtt_enrollments(gateway_id,sensor_id,state,group_code) VALUES (?,?,'pending','flow')").run(gid, sid);
  }
  return { id: sid, gateway_id: gid, name, template: flow ? "flow-01" : null };
}

function flowSettings(db) {
  const row = db.prepare("SELECT enabled,interval_minutes FROM flow_group_settings WHERE id=1").get();
  return {
    enabled: Boolean(row.enabled), interval_minutes: row.interval_minutes,
    registered: db.prepare("SELECT COUNT(*) FROM mqtt_enrollments WHERE group_code='flow' AND state IN ('issued','existing')").pluck().get(),
  };
}

export function saveFlowSchedule(db, body, source) {
  if (typeof body?.enabled !== "boolean" || body?.confirm !== "flow" ||
      Object.keys(body).some(k => !["enabled","confirm","interval_minutes"].includes(k))) fail("请确认流量计总组的定时采集设置");
  const minutes = body.interval_minutes;
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440))
    fail("采集间隔应为 1 至 1440 的整数分钟");
  return db.transaction(() => {
    const before = flowSettings(db);
    db.prepare("UPDATE flow_group_settings SET enabled=?,interval_minutes=? WHERE id=1")
      .run(Number(body.enabled), minutes ?? before.interval_minutes);
    const after = flowSettings(db);
    recordAudit(db, { action: "update", entityType: "mqtt_group", entityId: "flow",
      before, after, source, actor: "field_admin" });
    return after;
  }).immediate();
}

export function registerInstruments(app, db, { publicOrigin, enroll, revoke, readFlowPassword }) {
  const hosted = Boolean(publicOrigin && enroll);
  const busy = new Set();
  function sameOrigin(req) {
    if (publicOrigin && req.headers.origin !== publicOrigin) fail("请在本站登录后操作", 403);
  }
  if (hosted && readFlowPassword) {
    app.get("/api/mqtt/groups/flow", async () => flowSettings(db));
    app.post("/api/instruments/:id/read", async (req, reply) => {
      sameOrigin(req);
      const sid = id(req.params.id);
      if (!["flow_rate","forward_volume"].includes(req.body?.measurement_code) ||
          Object.keys(req.body).length !== 1) fail("请选择瞬时流量或正向累计量");
      if (!app.readFlowNow) fail("读表服务暂不可用", 409);
      const result = await app.readFlowNow(sid);
      const requested = db.prepare("SELECT value_quality FROM telemetry_measurements WHERE raw_id=? AND sensor_id=? AND measurement_code=?")
        .get(result.raw_id, sid, req.body.measurement_code);
      if (!requested || !["valid", "unverified"].includes(requested.value_quality))
        fail("本次指标无效，请查看接收诊断", 422);
      return reply.header("Cache-Control", "no-store").send(result);
    });
    app.post("/api/mqtt/groups/flow/polling", async req => {
      sameOrigin(req);
      return saveFlowSchedule(db, req.body, "POST /api/mqtt/groups/flow/polling");
    });
    app.post("/api/mqtt/groups/flow/password", async (req, reply) => {
      sameOrigin(req);
      if (req.body?.confirm !== "flow") fail("请在流量计总组中确认查看");
      const password = readFlowPassword();
      if (!/^[0-9a-f]{48}$/.test(password)) fail("组密码尚未就绪", 503);
      recordAudit(db, { action: "view", entityType: "mqtt_group", entityId: "flow",
        source: "POST /api/mqtt/groups/flow/password" });
      return reply.header("Cache-Control", "no-store").send({ password });
    });
  }
  // External issuance cannot be rolled back with SQLite. Keep the instrument on failure.
  // The worker returns status only. Registration never handles the group secret.
  async function issue(sid) {
    const row = db.prepare("SELECT * FROM mqtt_enrollments WHERE sensor_id=?").get(sid);
    if (!hosted || row?.group_code !== "flow") fail("没有待签发的账号", 404);
    if (busy.has(sid) || !["failed", "pending"].includes(row.state)) fail("正在签发或账号已存在，请勿重复操作", 409);
    busy.add(sid);
    try {
      let state;
      try {
        const result = await enroll(row.gateway_id);
        state = ["issued", "existing"].includes(result) ? result : "failed";
      } catch { state = "failed"; }
      db.transaction(() => {
        db.prepare("UPDATE mqtt_enrollments SET state=? WHERE sensor_id=?").run(state, sid);
        recordAudit(db, { action: "update", entityType: "mqtt_enrollment", entityId: row.gateway_id,
          before: row, after: { ...row, state }, source: "FieldWater MQTT" });
      }).immediate();
      return { state, group: "flow" };
    } finally { busy.delete(sid); }
  }
  if (hosted && revoke) registerWithdrawal(app, db, { revoke, busy, sameOrigin, issue });
  app.post("/api/instruments", async (req, reply) => {
    sameOrigin(req);
    const instrument = db.transaction(() => addInstrument(db, req.body, hosted)).immediate();
    const mqtt = instrument.template && hosted ? await issue(instrument.id) : null;
    return reply.header("Cache-Control", "no-store").code(201).send({ ...instrument, mqtt });
  });
  if (hosted) app.post("/api/instruments/:id/enroll", async (req, reply) => {
    sameOrigin(req);
    return reply.header("Cache-Control", "no-store").send(await issue(req.params.id));
  });
}
