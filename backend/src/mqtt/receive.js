import { instrumentPattern } from "../validation.js";
import { flowParser, readFlow } from "../modules/protocols/flow.js";
import { TextDecoder } from "node:util";
import { ingest } from "../ingest.js";
import { listProfiles } from "../profiles.js";
import { deviceTime } from "../quality.js";

const utf8 = new TextDecoder("utf-8", { fatal: true });
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const waterTask = "water_mqtt_candidate";
const isSequence = n => Number.isSafeInteger(n) && n >= 0;
const secondsTime = n => Number.isSafeInteger(n) && n > 0 && n <= 253402300799
  ? new Date(n * 1000).toISOString() : null;

function decode(bytes) {
  try {
    const body = JSON.parse(utf8.decode(bytes));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // Invalid UTF-8 and invalid JSON are both retained as original bytes.
  }
  return null;
}

function normalized(body, sensor, profile) {
  if (body.protocol_version !== "1.0" || body.sensor_type !== sensor.type ||
      !isSequence(body.sequence) || body.source !== "device" || body.test_mode !== false)
    throw Error("版本、来源、仪器类型或序号不符合 FieldWater v1");
  if (!profile || profile.version !== body.profile_version)
    throw Error("仪器当前档案与报文版本或解析器不匹配");
  if (profile.parser_version === flowParser) return readFlow(body, profile);
  if (profile.parser_version !== "fieldwater-json-v1") throw Error("仪器当前解析器不匹配");
  const values = body.payload?.measurements;
  if (!Array.isArray(values) || !values.length || values.length > 64)
    throw Error("测量列表必须包含 1–64 项");
  const matches = (m, def) => m?.measurement_code === def.measurement_code && m.unit === def.unit;
  if (profile.definitions.some(d => d.required && !values.some(m => matches(m, d))))
    throw Error("缺少档案标记为必需的指标");
  return values.map(m => {
    if (!profile.definitions.some(d => matches(m, d)) || !Number.isFinite(m.value))
      throw Error("指标、单位或数值与仪器档案不符");
    const { measurement_code, value, unit, value_quality } = m;
    return { measurement_code, value, unit, value_quality };
  });
}

// Opt-in to the LanSenseCloud water-only task, never infer an RS485 mapping from it.
function water(body, profile) {
  if (body.schema_version !== 2 || body.type !== "report" || body.task_version !== waterTask ||
      body.test_mode !== false || !isSequence(body.report_sequence) || !secondsTime(body.timestamp))
    throw Error("水位任务版本、时间、类型或序号错误");
  if (profile?.parser_version !== waterTask || profile.definitions.length !== 1 ||
      profile.definitions[0].measurement_code !== "water_level_mm" || profile.definitions[0].unit !== "mm" ||
      profile.definitions[0].semantics !== "instantaneous")
    throw Error("需要单独核准的 water_mqtt_candidate 水位档案");
  if (!Number.isFinite(body.water_level_mm)) throw Error("水位任务缺少有效数字");
  const valid = body.water_4_20ma_status === "ok" && Number.isFinite(body.water_current_ma) &&
    body.water_current_ma >= 3.8 && body.water_current_ma <= 20.8 &&
    Number.isInteger(body.water_current_sample_count) && body.water_current_sample_count >= 5;
  return { measurement_code: "water_level_mm", unit: "mm", value: body.water_level_mm,
    value_quality: valid ? "valid" : "invalid" };
}

function savePacket(db, packet, receivedAt) {
  const topic = String(packet.topic);
  const match = /^fieldwater\/v1\/gateways\/([^/]+)\/(telemetry|up|status)$/.exec(topic);
  const gatewayId = match?.[1] || "(unbound)";
  const channel = match?.[2];
  const gateway = db.prepare("SELECT * FROM gateways WHERE id=?").get(gatewayId);
  const body = decode(packet.payload);
  const isWater = channel === "up";
  const sequence = isWater ? body?.report_sequence : body?.sequence;
  const messageId = body?.message_id;
  const sensorId = typeof body?.sensor_id === "string" && instrumentPattern.test(body.sensor_id) ? body.sensor_id : null;
  const timestamp = typeof body?.device_timestamp === "string" ? body.device_timestamp : secondsTime(body?.timestamp);
  const time = deviceTime(timestamp, receivedAt);
  function record(reason, event = null, occurredAt = receivedAt) {
    const rawId = db.prepare(`INSERT INTO telemetry_raw
      (gateway_id,sensor_id,raw_payload,received_at,device_timestamp,transport,source,parse_status,parse_error,
       communication_quality,protocol_quality,value_quality,time_quality)
      VALUES (?,?,?,?,?,'mqtt','mqtt',?,?,?,?,'not_checked',?)`)
      .run(gatewayId, sensorId, packet.payload, receivedAt, timestamp == null ? null : String(timestamp),
        event ? "parsed" : "rejected", reason, event ? "verified" : "unverified",
        event ? "valid" : "not_checked", time.time_quality).lastInsertRowid;
    if (event) db.prepare("INSERT INTO device_events (gateway_id,event_type,occurred_at,details) VALUES (?,?,?,?)")
      .run(gatewayId, event, occurredAt, JSON.stringify({ raw_id: rawId, source: "mqtt" }));
    return rawId;
  }
  function processPacket() {
    if (!gateway || !channel || !identifier.test(gatewayId) || gateway.transport !== "MQTT")
      return record("主题或网关未授权，请检查网关编号和 MQTT 通信方式");
    if (packet.qos !== 1 || packet.retain || packet.payload.length > 16384)
      return record("仅接受 QoS 1、非保留且不超过 16 KiB 的消息");
    if (channel === "status" && packet.payload.equals(Buffer.from("offline")))
      return record(null, "communication_error");
    if (!body) return record("报文必须为 UTF-8 JSON 对象");
    if (body.test_mode === true || body.simulated || (body.source != null && body.source !== "device"))
      return record("拒绝测试或非设备来源报文");
    if (channel === "status") {
      const ready = body.type === "ready" && body.imei === gatewayId && body.task_version === waterTask;
      const status = body.gateway_id === gatewayId && body.protocol_version === "1.0" &&
        ["online", "offline", "heartbeat"].includes(body.status);
      if ((!ready && !status) || time.time_quality !== "valid" ||
          Math.abs(Date.parse(receivedAt) - Date.parse(time.measured_at)) > 75000)
        return record("心跳身份、类型或时间不合规");
      return record(null, body.status === "offline" ? "communication_error" : "heartbeat", time.measured_at);
    }
    if (!isWater && body.device_timestamp != null && typeof body.device_timestamp !== "string")
      return record("采集时间必须为带时区的字符串或留空");
    if ((isWater ? body.imei : body.gateway_id) !== gatewayId)
      return record("主题与报文中的网关身份不一致");
    if (isWater && !/^\d{15}$/.test(gatewayId)) return record("水位任务需使用 15 位 IMEI 登记");
    if ((!isWater || messageId != null) &&
        (typeof messageId !== "string" || !messageId.trim() || messageId.length > 128))
      return record("缺少有效的消息唯一编号，无法安全去重");
    const sensors = isWater
      ? db.prepare("SELECT * FROM sensors WHERE gateway_id=? AND type='water_level'").all(gatewayId)
      : db.prepare("SELECT * FROM sensors WHERE gateway_id=? AND id=?").all(gatewayId, sensorId);
    if (sensors.length !== 1 || (isWater && body.sensor_id != null && body.sensor_id !== sensors[0].id))
      return record("无法唯一确定网关关联的仪器");
    const sensor = sensors[0];
    const profile = listProfiles(db, sensor.id)[0];
    return ingest(db, {
      gatewayId, sensorId: sensor.id, messageId, receivedAt, rawPayload: packet.payload,
      transport: "mqtt", source: "mqtt", communicationVerified: true, profileId: profile?.id,
      deviceTimestamp: isWater ? secondsTime(body.timestamp) : body.device_timestamp,
      parse: () => isWater ? water(body, profile) : normalized(body, sensor, profile),
    }).rawId;
  }
  const rawId = processPacket();
  db.prepare("UPDATE telemetry_raw SET mqtt_topic=?,mqtt_qos=?,mqtt_retained=?,report_sequence=? WHERE id=?")
    .run(topic, packet.qos, Number(Boolean(packet.retain)), isSequence(sequence) ? sequence : null, rawId);
  return rawId;
}

// The subscriber acknowledges only after the raw record, events and any measurements commit together.
export function receivePacket(db, packet, receivedAt = new Date().toISOString()) {
  return db.transaction(savePacket)(db, packet, receivedAt);
}
