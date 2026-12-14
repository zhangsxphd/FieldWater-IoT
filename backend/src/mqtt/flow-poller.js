import { ingest } from "../ingest.js";
import { getProfile } from "../profiles.js";
import { decodeFlowFrame, flowParser, flowRequests, readFlow } from "../modules/protocols/flow.js";

const period = 60000, timeout = 8000, quiet = 1500;
const topicPattern = /^fieldwater\/v1\/gateways\/(\d{15})\/up$/;
const eligible = `SELECT e.gateway_id,e.sensor_id,p.id AS profile_id
  FROM mqtt_enrollments e JOIN gateways g ON g.id=e.gateway_id
  JOIN sensors s ON s.gateway_id=g.id AND s.id=e.sensor_id
  JOIN protocol_profiles p ON p.id=(SELECT MAX(id) FROM protocol_profiles WHERE sensor_id=s.id)
  WHERE e.group_code='flow' AND e.state IN ('issued','existing') AND g.transport='MQTT'
  AND s.type='electromagnetic_flow' AND p.version='flow-01' AND p.parser_version=?
  AND (SELECT COUNT(*) FROM sensors WHERE gateway_id=g.id)=1`;

// Raw Modbus replies don't carry a register address. Allow one outstanding
// request per IMEI, discard stale/ambiguous cycles, never assert field quality.
export function createFlowPoller(db, publish, now = Date.now) {
  const pending = new Map(), next = new Map();
  const enabled = db.prepare("SELECT enabled FROM flow_group_settings WHERE id=1").pluck();
  const all = db.prepare(eligible);
  const current = db.prepare(eligible + " AND e.gateway_id=?");
  const member = db.prepare("SELECT sensor_id FROM mqtt_enrollments WHERE group_code='flow' AND gateway_id=?");
  const finish = db.prepare("UPDATE telemetry_raw SET parse_status=?,parse_error=? WHERE id=? AND parse_status='pending'");
  db.prepare(`UPDATE telemetry_raw SET parse_status='failed',parse_error='只读采集进程中断'
    WHERE flow_request IS NOT NULL AND parse_status='pending'`).run();
  let onlineAfter = null;
  function cancel(id, reason) {
    const job = pending.get(id);
    if (job?.first) finish.run("failed", reason, job.first.id);
    pending.delete(id);
  }
  function disconnect() {
    onlineAfter = null;
    for (const id of pending.keys()) cancel(id, "只读采集已暂停或连接中断");
  }
  function send(binding, time, first) {
    const id = binding.gateway_id;
    if (!/^\d{15}$/.test(id)) return;
    const request = flowRequests[first ? 1 : 0];
    pending.set(id, { ...binding, request, first, deadline: time + timeout });
    try {
      if (!publish("fieldwater/v1/gateways/" + id + "/down", Buffer.from(request, "hex")))
        cancel(id, "连接中断，未发送读取请求");
    } catch (e) { cancel(id, "读取请求未发送"); throw e; }
  }
  function tick(online) {
    if (!online || !enabled.get()) return disconnect();
    const time = now();
    // Drain possible offline deliveries before accepting a new reply.
    if (onlineAfter === null) onlineAfter = time + timeout;
    if (time < onlineAfter) return;
    for (const [id, job] of pending) {
      if (time >= job.deadline) cancel(id, "流量计回复超时，本轮未完成");
    }
    const meters = all.all(flowParser);
    for (const binding of meters) {
      const id = binding.gateway_id, job = pending.get(id);
      if (job?.resumeAt && time >= job.resumeAt) {
        if (binding.profile_id === job.profile_id) send(binding, time, job.first);
        else cancel(id, "档案已变更");
      } else if (!job && time >= (next.get(id) || 0)) {
        next.set(id, time + period);
        send(binding, time);
      }
    }
  }

  function raw(packet, id, sensor, at, job, reason) {
    const profile = job ? getProfile(db, job.profile_id) : null;
    return db.prepare(`INSERT INTO telemetry_raw
      (gateway_id,sensor_id,raw_payload,received_at,transport,source,parse_status,parse_error,
       communication_quality,protocol_quality,value_quality,time_quality,mqtt_topic,mqtt_qos,mqtt_retained,
       flow_request,flow_first_raw_id,profile_id,profile_snapshot)
      VALUES (?,?,?,?,'mqtt','mqtt',?,?,?,?,'not_checked','missing',?,?,?,?,?,?,?)`)
      .run(id, sensor, packet.payload, at, reason ? "rejected" : "pending", reason,
        reason ? "unverified" : "verified", reason ? "not_checked" : "valid",
        packet.topic, packet.qos, Number(Boolean(packet.retain)), job?.request ?? null,
        job?.first?.id ?? null, profile?.id ?? null, profile ? JSON.stringify(profile) : null).lastInsertRowid;
  }

  function receive(packet) {
    const id = topicPattern.exec(packet.topic)?.[1];
    if (!id) return false;
    const entry = member.get(id);
    if (!entry) return false;
    const time = now(), at = new Date(time).toISOString();
    const job = pending.get(id);
    const binding = current.get(flowParser, id);
    const valid = enabled.get() && binding && job && job.profile_id === binding.profile_id &&
      job.sensor_id === entry.sensor_id && !job.resumeAt && time < job.deadline &&
      !packet.dup && !packet.retain && packet.qos === 1;
    if (!valid) {
      db.transaction(() => {
        raw(packet, id, entry.sensor_id, at, job, "未匹配有效只读请求，或收到迟到、重复、保留及非 QoS 1 回复");
        cancel(id, "本轮出现无法匹配的回复");
      })();
      next.set(id, Math.max(next.get(id) || 0, time + timeout));
      return true;
    }
    const response = packet.payload.toString("hex");
    if (!job.first) {
      const first = db.transaction(() => {
        const rawId = raw(packet, id, entry.sensor_id, at, job, null);
        try { decodeFlowFrame(packet.payload); }
        catch (error) {
          db.prepare("UPDATE telemetry_raw SET parse_status='failed',parse_error=?,protocol_quality='invalid' WHERE id=?")
            .run(error.message, rawId);
          return null;
        }
        return { id: rawId, request: job.request, response };
      })();
      if (first) pending.set(id, { ...job, first, resumeAt: time + quiet, deadline: time + timeout });
      else pending.delete(id);
      return true;
    }
    db.transaction(() => {
      const result = ingest(db, {
        gatewayId: id, sensorId: entry.sensor_id, rawPayload: packet.payload,
        receivedAt: at, transport: "mqtt", source: "mqtt", communicationVerified: true,
        profileId: job.profile_id,
        parse: () => readFlow({
          gateway_id: id, sensor_type: "electromagnetic_flow", task_version: flowParser,
          payload: { reads: [job.first, { request: job.request, response }] },
        }, getProfile(db, job.profile_id)),
      });
      db.prepare(`UPDATE telemetry_raw SET mqtt_topic=?,mqtt_qos=1,mqtt_retained=0,
        flow_request=?,flow_first_raw_id=? WHERE id=?`).run(packet.topic, job.request, job.first.id, result.rawId);
      const ok = result.measurementCount === 2;
      finish.run(ok ? "parsed" : "failed", ok ? null : "累计量回复无效，本轮不写入测量", job.first.id);
    })();
    pending.delete(id);
    return true;
  }
  return { tick, receive, disconnect };
}
