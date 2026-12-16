import { fail } from "./validation.js";

// Remove only pins owned by the deleted installations. Plots, geometry and
// pins for other sensors are shared by an experiment, including in old maps.
function detachPins(db, sid) {
  const ids = new Set(db.prepare("SELECT id FROM sensor_installations WHERE sensor_id=?").pluck().all(sid));
  if (!ids.size) return;
  function strip(json) {
    if (!json) return json;
    const map = JSON.parse(json);
    let changed = false;
    for (const item of map.items || []) {
      if (!item.pins) continue;
      const keep = item.pins.filter((pin) => !ids.has(pin.installation_id));
      if (keep.length !== item.pins.length) {
        item.pins = keep;
        changed = true;
      }
    }
    return changed ? JSON.stringify(map) : json;
  }
  for (const row of db.prepare("SELECT * FROM field_maps").all()) {
    const content = strip(row.content);
    if (content !== row.content)
      db.prepare("UPDATE field_maps SET content=?,version=version+1 WHERE experiment_id=?").run(
        content,
        row.experiment_id,
      );
  }
  for (const row of db
    .prepare("SELECT id,before_json,after_json FROM operation_audit WHERE entity_type='field_map'")
    .all()) {
    const before = strip(row.before_json),
      after = strip(row.after_json);
    if (before !== row.before_json || after !== row.after_json)
      db.prepare("UPDATE operation_audit SET before_json=?,after_json=? WHERE id=?").run(
        before,
        after,
        row.id,
      );
  }
}

function binding(db, sid, body) {
  const device = db.prepare("SELECT * FROM sensors WHERE id=?").get(sid);
  if (!device) fail("设备不存在", 404);
  if (body?.registration_key !== device.registration_key || device.gateway_id !== body.gateway_id)
    fail("设备或网关已变化，请刷新后重新选择", 409);
  if (body.confirm !== device.device_code || Object.keys(body).length !== 3)
    fail("请输入完整仪器编号确认永久删除");
  const exclusive = !db
    .prepare("SELECT 1 FROM sensors WHERE gateway_id=? AND id<>?")
    .get(device.gateway_id, sid);
  const account = db.prepare("SELECT * FROM mqtt_enrollments WHERE sensor_id=?").get(sid);
  if (account && (!exclusive || account.gateway_id !== device.gateway_id))
    fail("共享接入账号不能单独撤销", 409);
  if (db.prepare("SELECT 1 FROM dtu_commands WHERE sensor_id=? AND state IN ('sent','accepted')").get(sid))
    fail("请在设备指令完成后再删除", 409);
  return {
    exclusive,
    account,
    gateway: db.prepare("SELECT * FROM gateways WHERE id=?").get(device.gateway_id),
  };
}

function erase(db, sid, body, exclusive) {
  if (binding(db, sid, body).exclusive !== exclusive) fail("网关绑定已变化，请刷新", 409);
  const gid = body.gateway_id;
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const owned = exclusive ? "gateway_id=?" : "gateway_id=? AND sensor_id=?";
  const args = exclusive ? [gid] : [gid, sid];
  const raw = "SELECT id FROM telemetry_raw WHERE " + owned;
  // A packet on another gateway can carry an unverified, spoofed sensor id.
  // Never use that text alone to delete another gateway's original packet.
  const events = "SELECT id FROM device_events WHERE " + owned;
  const alarms = `SELECT id FROM alarms WHERE (${owned}) OR raw_id IN (${raw}) OR event_id IN (${events})`;
  const references = [...args, ...args, ...args];
  const cleanAudit = (kind, sql, ...ids) =>
    run("DELETE FROM operation_audit WHERE entity_type=? AND entity_id IN (" + sql + ")", kind, ...ids);
  run(
    "DELETE FROM operation_audit WHERE entity_type IN ('sensor','nameplate','rain_commissioning') AND entity_id=?",
    sid,
  );
  if (exclusive)
    run(
      `DELETE FROM operation_audit WHERE entity_type IN
    ('gateway','flow_registration','mqtt_enrollment','rain_restart_plan','dtu_threshold','rain_commissioning') AND entity_id=?`,
      gid,
    );
  cleanAudit("alarm", alarms, ...references);
  cleanAudit("installation", "SELECT id FROM sensor_installations WHERE sensor_id=?", sid);
  cleanAudit("protocol_profile", "SELECT id FROM protocol_profiles WHERE sensor_id=?", sid);
  cleanAudit("dtu_command", "SELECT id FROM dtu_commands WHERE " + owned, ...args);
  detachPins(db, sid);
  run(
    `DELETE FROM alarm_actions WHERE alarm_id IN (${alarms}) OR raw_id IN (${raw}) OR event_id IN (${events})`,
    ...references,
    ...args,
    ...args,
  );
  run(`DELETE FROM alarms WHERE id IN (${alarms})`, ...references);
  run("DELETE FROM rain_restart_plans WHERE sensor_id=?", sid);
  run("DELETE FROM dtu_commands WHERE " + owned, ...args);
  if (exclusive) {
    run("DELETE FROM dtu_reports WHERE gateway_id=?", gid);
    run("DELETE FROM dtu_thresholds WHERE gateway_id=?", gid);
  }
  run("DELETE FROM device_events WHERE " + owned, ...args);
  run("DELETE FROM telemetry_measurements WHERE sensor_id=?", sid);
  run("DELETE FROM telemetry_raw WHERE " + owned, ...args);
  run("DELETE FROM sensor_installations WHERE sensor_id=?", sid);
  run("DELETE FROM nameplates WHERE sensor_id=?", sid);
  run("DELETE FROM mqtt_enrollments WHERE sensor_id=?", sid);
  run(
    "UPDATE device_erasures SET approved=1 WHERE sensor_id=? AND registration_key=?",
    sid,
    body.registration_key,
  );
  run("DELETE FROM protocol_profiles WHERE sensor_id=?", sid);
  run("DELETE FROM device_erasures WHERE sensor_id=?", sid);
  run("DELETE FROM sensors WHERE id=?", sid);
  if (exclusive) run("DELETE FROM gateways WHERE id=?", gid);
  return { deleted: true };
}

// Prepare and validate the full cascade before touching the broker. The
// permission worker can only revoke the exact exclusive identity in this row.
export async function deleteDevice(db, sid, body, { busy, hosted, revoke, issue }) {
  if (busy.has(sid)) fail("设备正在处理，请稍后再试", 409);
  const prepared = db
    .transaction(() => {
      const target = binding(db, sid, body);
      const { account, exclusive, gateway } = target;
      const external = hosted && exclusive && gateway.transport === "MQTT";
      if (external && !revoke) fail("接入服务不可用，未删除", 409);
      if (account?.state === "pending") fail("请等待开户完成后重试", 409);
      db.prepare(
        "INSERT OR REPLACE INTO device_erasures(sensor_id,gateway_id,registration_key) VALUES (?,?,?)",
      ).run(sid, gateway.id, body.registration_key);
      if (!external) return erase(db, sid, body, exclusive);
      db.exec("SAVEPOINT check_erasure");
      erase(db, sid, body, exclusive);
      db.exec("ROLLBACK TO check_erasure; RELEASE check_erasure");
      if (account) db.prepare("UPDATE mqtt_enrollments SET state='failed' WHERE sensor_id=?").run(sid);
      return target;
    })
    .immediate();
  if (prepared.deleted) return prepared;
  busy.add(sid);
  let result;
  try {
    result = await revoke(body.gateway_id, undefined, true);
    if (result !== "revoked") throw Error("Access still active");
    return db.transaction(() => erase(db, sid, body, prepared.exclusive)).immediate();
  } catch {
    db.transaction(() => {
      db.prepare("DELETE FROM device_erasures WHERE sensor_id=?").run(sid);
      if (prepared.account && result === "retained")
        db.prepare("UPDATE mqtt_enrollments SET state=? WHERE sensor_id=?").run(prepared.account.state, sid);
    }).immediate();
    if (result !== "retained" && prepared.account?.group_code && issue) {
      busy.delete(sid);
      const restored = await issue(sid);
      if (restored.state === "failed") fail("删除未完成，数据已保留，请核对接入授权", 409);
    }
    fail("未能确认撤销独占接入，数据已保留，请核对接入状态", 409);
  } finally {
    busy.delete(sid);
  }
}
