import { recordAudit } from "./audit.js";
import { fail, instrumentId } from "./validation.js";

// The API and the broker worker check the same conditions. A gateway-only
// heartbeat or even a rejected raw packet is evidence and blocks withdrawal.
export function migrateWithdrawal(db) {
  db.exec(`
    CREATE VIEW unused_flow_registrations AS
      SELECT s.id AS sensor_id, g.id AS gateway_id, p.id AS profile_id
      FROM mqtt_enrollments e
      JOIN sensors s ON s.id=e.sensor_id AND s.gateway_id=e.gateway_id
      JOIN gateways g ON g.id=s.gateway_id
      JOIN protocol_profiles p ON p.sensor_id=s.id
      WHERE e.group_code='flow' AND s.type='electromagnetic_flow' AND g.transport='MQTT'
        AND p.version='flow-01' AND p.parser_version='fieldwater-flow-rtu-v1'
        AND NOT EXISTS (SELECT 1 FROM sensors WHERE gateway_id=g.id AND id<>s.id)
        AND NOT EXISTS (SELECT 1 FROM protocol_profiles WHERE sensor_id=s.id AND id<>p.id)
        AND NOT EXISTS (SELECT 1 FROM telemetry_raw WHERE gateway_id=g.id OR sensor_id=s.id OR profile_id=p.id)
        AND NOT EXISTS (SELECT 1 FROM telemetry_measurements WHERE sensor_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM device_events WHERE gateway_id=g.id OR sensor_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM alarms WHERE gateway_id=g.id OR sensor_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM sensor_installations WHERE sensor_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM nameplates WHERE sensor_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM dtu_reports WHERE gateway_id=g.id)
        AND NOT EXISTS (SELECT 1 FROM dtu_thresholds WHERE gateway_id=g.id)
        AND NOT EXISTS (SELECT 1 FROM dtu_commands WHERE gateway_id=g.id OR sensor_id=s.id);

  `);
  protectProfiles(db);
}

export function protectProfiles(db, allowErasure = false) {
  db.exec(`
    DROP TRIGGER profiles_no_delete;
    CREATE TRIGGER profiles_no_delete BEFORE DELETE ON protocol_profiles
    WHEN ${allowErasure ? "NOT EXISTS (SELECT 1 FROM device_erasures WHERE sensor_id=OLD.sensor_id AND approved=1) AND" : ""} NOT EXISTS (
      SELECT 1 FROM unused_flow_registrations u JOIN operation_audit a ON a.entity_id=u.gateway_id
      WHERE u.profile_id=OLD.id AND a.id=(SELECT MAX(id) FROM operation_audit)
        AND a.entity_type='flow_registration' AND a.action='delete'
        AND json_extract(a.before_json,'$.profile.id')=OLD.id
        AND json_extract(a.before_json,'$.profile.sensor_id')=OLD.sensor_id
        AND json_extract(a.before_json,'$.profile.definitions_json')=OLD.definitions_json
        AND json_extract(a.before_json,'$.profile.created_at')=OLD.created_at
    ) BEGIN SELECT RAISE(ABORT, 'protocol profiles are immutable'); END;
  `);
}

const source = "DELETE /api/instruments/:id";
function validate(db, sid, imei) {
  const sensor = db.prepare("SELECT * FROM sensors WHERE id=?").get(sid);
  if (!sensor) fail("仪器不存在", 404);
  if (sensor.gateway_id !== imei) fail("IMEI 与仪器不匹配，请刷新列表", 409);
  if (!db.prepare("SELECT 1 FROM unused_flow_registrations WHERE sensor_id=? AND gateway_id=?").get(sid, imei))
    fail("仅可删除未使用的独占流量计。已有上报、安装、铭牌或其他关联记录时会保留仪器。", 409);
  return sensor;
}

export function registerWithdrawal(app, db, { revoke, busy, sameOrigin, issue }) {
  app.delete("/api/instruments/:id", async req => {
    sameOrigin(req);
    const sid = instrumentId(req.params.id), imei = req.body?.imei;
    if (typeof imei !== "string" || !/^\d{15}$/.test(imei) || req.body.confirm !== imei.slice(-4) ||
        Object.keys(req.body).length !== 2) fail("请核对设备并输入 IMEI 末四位");
    if (busy.has(sid)) fail("设备账号正在处理，请稍后再试", 409);
    const audit = (action, before) => recordAudit(db, { action, entityType: "flow_registration",
      entityId: imei, source, actor: "field_admin", before });
    // Exclude the device from polling while the external worker runs. If the
    // process stops here, the retained registration can be re-authorized.
    const enrollment = db.transaction(() => {
      validate(db, sid, imei);
      const row = db.prepare("SELECT * FROM mqtt_enrollments WHERE sensor_id=?").get(sid);
      if (!["issued","existing"].includes(row.state)) fail("请先在仪器详情中核对接入账号状态", 409);
      db.prepare("UPDATE mqtt_enrollments SET state='failed' WHERE sensor_id=?").run(sid);
      audit("request_delete", row);
      return row;
    }).immediate();
    let retained = false;
    busy.add(sid);
    try {
      const result = await revoke(imei);
      retained = result === "retained";
      if (result !== "revoked") throw Error("Withdrawal not confirmed");
      db.transaction(() => {
        const sensor = validate(db, sid, imei);
        const profile = db.prepare("SELECT * FROM protocol_profiles WHERE sensor_id=?").get(sid);
        const gateway = db.prepare("SELECT * FROM gateways WHERE id=?").get(imei);
        audit("delete", { sensor, gateway, enrollment, profile });
        db.prepare("DELETE FROM protocol_profiles WHERE id=?").run(profile.id);
        db.prepare("DELETE FROM mqtt_enrollments WHERE sensor_id=?").run(sid);
        db.prepare("DELETE FROM sensors WHERE id=?").run(sid);
        db.prepare("DELETE FROM gateways WHERE id=?").run(imei);
        db.prepare(`DELETE FROM operation_audit WHERE (entity_type IN ('gateway','flow_registration','mqtt_enrollment') AND entity_id=?)
            OR (entity_type='sensor' AND entity_id=?) OR (entity_type='protocol_profile' AND entity_id=?)`)
          .run(imei,sid,String(profile.id));
      }).immediate();
    } catch {
      if (retained) {
        db.transaction(() => {
          db.prepare("UPDATE mqtt_enrollments SET state=? WHERE sensor_id=?").run(enrollment.state, sid);
          audit("cancel_delete", enrollment);
        }).immediate();
        fail("这个网关没有总组自动开户凭证，已保留原登记和权限。", 409);
      }
      busy.delete(sid);
      // The worker may already have revoked access when the connection broke
      // or evidence appeared. Issuance is idempotent for this flow identity.
      const restored = await issue(sid);
      fail(restored.state === "failed" ? "删除未完成，登记已保留。请在仪器详情中重试授权。" :
        "删除未完成，登记和接入权限已保留，请刷新后核对。", 409);
    } finally { busy.delete(sid); }
    return { deleted: sid };
  });
}
