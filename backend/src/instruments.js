import { createInstallation } from "./research.js";
import { deleteDevice } from "./delete-device.js";
import { registerWithdrawal } from "./withdraw.js";
import { fail, instrumentId, text, seconds } from "./validation.js";
import { rainTemplate } from "./modules/protocols/rain-gauge/index.js";
import { flowTemplate } from "./modules/protocols/flow.js";
import { createProfile } from "./profiles.js";
import { recordAudit } from "./audit.js";

const names = { electromagnetic_flow: "电磁流量计", rainfall: "雨量计", water_level: "水位计" };
const groups = {
  flow: { label: "流量计总组", table: "flow_group_settings", type: "electromagnetic_flow", profile: flowTemplate },
  rain: { label: "雨量计总组", table: "rain_group_settings", type: "rainfall", profile: rainTemplate },
};

function addInstrument(db, body, hosted, source) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["id", "imei", "name", "type", "template", "station_name", "province", "city", "location", "notes", "freshness_seconds", "model", "manufacturer", "plot_id", "start_at"].includes(key)))
    fail("登记信息包含不支持的字段");
  const sid = instrumentId(body.id);
  const gid = text(body.imei, "IMEI", true);
  if (!/^\d{15}$/.test(gid)) fail("请填写设备上的 15 位数字 IMEI");
  const group = body.template === "flow-01" ? "flow" : body.template === "rain-01" ? "rain" : null;
  if (typeof body.type !== "string" || !Object.hasOwn(names, body.type) ||
      (body.template != null && (!group || body.type !== groups[group].type)))
    fail("仪器类型与接入模板不匹配");
  const name = text(body.name, "仪器名称") || (sid.startsWith(names[body.type]) ? sid : names[body.type] + " " + sid);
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
  const fields = ["station_name", "province", "city", "location", "notes", "model", "manufacturer"];
  db.prepare(`INSERT INTO sensors (id,gateway_id,type,name,freshness_seconds,${fields.join(",")})
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(sid, gid, body.type, name,
    seconds(body.freshness_seconds, "数据时效") ?? (group ? 180 : null),
    ...fields.map(field => text(body[field],field)));
  if (body.plot_id) createInstallation(db,{sensor_id:sid,plot_id:body.plot_id,start_at:body.start_at});
  audit("sensor", db.prepare("SELECT * FROM sensors WHERE id=?").get(sid));
  if (group) {
    audit("protocol_profile", createProfile(db, sid, groups[group].profile()));
    if (hosted) db.prepare("INSERT INTO mqtt_enrollments(gateway_id,sensor_id,state,group_code) VALUES (?,?,'pending',?)").run(gid, sid, group);
  }
  return { id: sid, gateway_id: gid, name, template: body.template ?? null };
}

function settings(db, group) {
  const row = db.prepare("SELECT enabled,interval_minutes FROM " + groups[group].table + " WHERE id=1").get();
  return {
    enabled: Boolean(row.enabled), interval_minutes: row.interval_minutes,
    registered: db.prepare("SELECT COUNT(*) FROM mqtt_enrollments WHERE group_code=? AND state IN ('issued','existing')").pluck().get(group),
  };
}

export function saveSchedule(db, group, body, source) {
  if (!Object.hasOwn(groups, group)) fail("分组无效");
  if (typeof body?.enabled !== "boolean" || body?.confirm !== group ||
      Object.keys(body).some(k => !["enabled","confirm","interval_minutes"].includes(k))) fail("请确认" + groups[group].label + "的定时采集设置");
  const minutes = body.interval_minutes;
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440))
    fail("采集间隔应为 1 至 1440 的整数分钟");
  return db.transaction(() => {
    const before = settings(db, group);
    db.prepare("UPDATE " + groups[group].table + " SET enabled=?,interval_minutes=? WHERE id=1")
      .run(Number(body.enabled), minutes ?? before.interval_minutes);
    const after = settings(db, group);
    recordAudit(db, { action: "update", entityType: "mqtt_group", entityId: group,
      before, after, source, actor: "field_admin" });
    return after;
  }).immediate();
}

export function instrumentRegistry(db, enroll) {
  const hosted = Boolean(enroll);
  const busy = new Set();
  // External issuance cannot be rolled back with SQLite. Keep the instrument on failure.
  // The worker returns status only. Registration never handles the group secret.
  async function issue(sid) {
    const row = db.prepare("SELECT * FROM mqtt_enrollments WHERE sensor_id=?").get(sid);
    if (!hosted || !Object.hasOwn(groups, row?.group_code)) fail("没有待签发的账号", 404);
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
      return { state, group: row.group_code };
    } finally { busy.delete(sid); }
  }
  async function register(body, source) {
    const instrument = db.transaction(() => addInstrument(db, body, hosted, source)).immediate();
    const mqtt = instrument.template && hosted ? await issue(instrument.id) : null;
    return { ...instrument, mqtt };
  }
  return { register, issue, busy };
}

export function registerInstruments(app, db, { publicOrigin, enroll, revoke, readFlowPassword, readRainPassword }) {
  const hosted = Boolean(publicOrigin && enroll);
  const { register, issue, busy } = instrumentRegistry(db, hosted && enroll);
  function sameOrigin(req) {
    if (publicOrigin && req.headers.origin !== publicOrigin) fail("请在本站登录后操作", 403);
  }
  if (hosted) {
    for (const [group, readPassword] of Object.entries({ flow: readFlowPassword, rain: readRainPassword })) {
      if (!readPassword) continue;
      const base = "/api/mqtt/groups/" + group;
      app.get(base, async () => settings(db, group));
      app.post(base + "/polling", async req => {
        sameOrigin(req);
        return saveSchedule(db, group, req.body, "POST " + base + "/polling");
      });
      app.post(base + "/password", async (req, reply) => {
        sameOrigin(req);
        if (req.body?.confirm !== group) fail("请在" + groups[group].label + "中确认查看");
        const password = readPassword();
        if (!/^[0-9a-f]{48}$/.test(password)) fail("组密码尚未就绪", 503);
        recordAudit(db, { action: "view", entityType: "mqtt_group", entityId: group,
          source: "POST " + base + "/password", actor: "field_admin" });
        return reply.header("Cache-Control", "no-store").send({ password });
      });
    }
    app.post("/api/instruments/:id/read", async (req, reply) => {
      sameOrigin(req);
      const sid = instrumentId(req.params.id), code = req.body?.measurement_code;
      if (!["flow_rate","forward_volume","rainfall"].includes(code) ||
          Object.keys(req.body).length !== 1) fail("请选择支持的只读指标");
      const read = code === "rainfall" ? app.readRainNow : app.readFlowNow;
      if (!read) fail("读表服务暂不可用", 409);
      const result = await read(sid);
      const requested = db.prepare("SELECT value_quality FROM telemetry_measurements WHERE raw_id=? AND sensor_id=? AND measurement_code=?")
        .get(result.raw_id, sid, code);
      if (!requested || !["valid", "unverified"].includes(requested.value_quality))
        fail("本次指标无效，请查看接收诊断", 422);
      return reply.header("Cache-Control", "no-store").send(result);
    });
  }
  app.delete("/api/devices/:id", async req => {
    sameOrigin(req);
    return deleteDevice(db, instrumentId(req.params.id), req.body, { busy, revoke, issue, hosted: Boolean(publicOrigin) });
  });
  if (hosted && revoke) registerWithdrawal(app, db, { revoke, busy, sameOrigin, issue });
  app.post("/api/instruments", async (req, reply) => {
    sameOrigin(req);
    const result = await register(req.body, "POST /api/instruments");
    return reply.header("Cache-Control", "no-store").code(201).send(result);
  });
  if (hosted) app.post("/api/instruments/:id/enroll", async (req, reply) => {
    sameOrigin(req);
    return reply.header("Cache-Control", "no-store").send(await issue(req.params.id));
  });
}
