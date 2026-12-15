import { rainRequest, rainParser, readRain } from "../modules/protocols/rain-gauge/index.js";
import { captureRain } from "./rain-report.js";
import { receiveHealth } from "./dtu.js";
import { fail } from "../validation.js";
import { ingest } from "../ingest.js";
import { getProfile } from "../profiles.js";
import { decodeFlowFrame, flowParser, flowRequests, readFlow } from "../modules/protocols/flow.js";

const timeout = 8000, quiet = 1500;
const topicPattern = /^fieldwater\/v1\/gateways\/(\d{15})\/up$/;
const eligible = `SELECT e.gateway_id,e.sensor_id,p.id AS profile_id
  FROM mqtt_enrollments e JOIN gateways g ON g.id=e.gateway_id
  JOIN sensors s ON s.gateway_id=g.id AND s.id=e.sensor_id
  JOIN protocol_profiles p ON p.id=(SELECT MAX(id) FROM protocol_profiles WHERE sensor_id=s.id)
  WHERE e.group_code=? AND e.state IN ('issued','existing') AND g.transport='MQTT'
  AND s.type=? AND p.version=? AND p.parser_version=?
  AND (SELECT COUNT(*) FROM sensors WHERE gateway_id=g.id)=1`;

// Raw Modbus replies don't carry a register address. Allow one outstanding
// request per IMEI, discard stale/ambiguous cycles, keep untimed RTU readings for commissioning only.
export function createFlowPoller(db, publish, now = Date.now) {
  return createMeterPoller(db, publish, now, false);
}

export function createRainPoller(db, publish, now = Date.now) {
  return createMeterPoller(db, publish, now, true);
}

function createMeterPoller(db, publish, now, rain) {
  const params = rain ? ["rain", "rainfall", "rain-01", rainParser]
    : ["flow", "electromagnetic_flow", "flow-01", flowParser];
  const label = rain ? "雨量计" : "流量计";
  const pending = new Map(), next = new Map(), manual = new Map(), blocked = new Map();
  const settings = db.prepare("SELECT enabled,interval_minutes FROM " + params[0] + "_group_settings WHERE id=1");
  const bySensor = db.prepare(eligible + " AND s.id=?");
  const all = db.prepare(eligible);
  const current = db.prepare(eligible + " AND e.gateway_id=?");
  const member = db.prepare("SELECT sensor_id FROM mqtt_enrollments WHERE group_code=? AND gateway_id=?");
  const finish = db.prepare("UPDATE telemetry_raw SET parse_status=?,parse_error=? WHERE id=? AND parse_status='pending'");
  if (!rain) db.prepare(`UPDATE telemetry_raw SET parse_status='failed',parse_error='只读采集进程中断'
    WHERE flow_request IS NOT NULL AND parse_status='pending'`).run();
  let onlineAfter = null, period = 0;
  function settle(id, reason, result) {
    const query = manual.get(id);
    if (!query) return;
    manual.delete(id);
    if (reason) query.reject(Object.assign(Error(reason), { statusCode: 409 }));
    else query.resolve(result);
  }
  function cancel(id, reason, at = now()) {
    const job = pending.get(id);
    if (job?.first) finish.run("failed", reason, job.first.id);
    pending.delete(id);
    blocked.set(id, at + timeout);
    settle(id, reason);
  }
  function disconnect() {
    onlineAfter = null;
    for (const id of pending.keys()) cancel(id, "读表连接中断");
    for (const id of manual.keys()) settle(id, "读表连接中断");
  }
  function send(binding, time, first, onDemand = false) {
    const id = binding.gateway_id;
    if (!/^\d{15}$/.test(id)) return cancel(id, "设备编号无效");
    const request = rain ? rainRequest : flowRequests[first ? 1 : 0];
    pending.set(id, { ...binding, request, first, onDemand, deadline: time + timeout });
    try {
      if (!publish("fieldwater/v1/gateways/" + id + "/down", Buffer.from(request, "hex")))
        cancel(id, "连接中断，未发送读取请求");
    } catch (e) { cancel(id, "读取请求未发送"); throw e; }
  }
  // A scheduled cycle can finish first, but never use its reply for a click.
  // Allow a quiet period between identical single-register rain requests.
  const quietUntil = new Map();
  function readNow(sensorId) {
    const binding = bySensor.get(...params, sensorId);
    if (!binding) fail("该仪器未接入" + label + "总组或档案不匹配", 409);
    const id = binding.gateway_id, time = now();
    if (onlineAfter === null || time < onlineAfter) fail("读表服务正在连接，请稍后再试", 409);
    if (manual.has(id)) fail("该仪器正在查询，请等待本次回复", 409);
    if (time < blocked.get(id)) fail("正在等待迟到的回复，请稍后再试", 409);
    return new Promise((resolve, reject) => {
      manual.set(id, { resolve, reject, binding, deadline: time + 40000 });
      if (!pending.has(id) && !(time < quietUntil.get(id))) send(binding, time, undefined, true);
    });
  }
  function tick(online) {
    if (!online) return disconnect();
    const time = now(), config = settings.get();
    if (onlineAfter === null) onlineAfter = time + timeout;
    if (time < onlineAfter) return;
    const interval = config.enabled ? config.interval_minutes * 60000 : 0;
    if (interval !== period) {
      // Recalculate from the last scheduled start. Manual reads never shift it.
      for (const [id, due] of next) next.set(id, due - period + interval);
      if (!interval) next.clear();
      period = interval;
    }
    for (const [id, job] of pending) {
      if (time >= job.deadline) cancel(id, label + "回复超时，本轮未完成", job.deadline);
      else if (!period && !job.onDemand) cancel(id, "定时采集已暂停");
    }
    for (const [id, query] of manual) {
      if (time >= query.deadline) cancel(id, label + "查询超时");
    }
    if (!period && !manual.size) return;
    for (const binding of all.all(...params)) {
      const id = binding.gateway_id, job = pending.get(id), query = manual.get(id);
      if (time < blocked.get(id) || time < quietUntil.get(id)) continue;
      if (job?.resumeAt && time >= job.resumeAt) {
        if (binding.profile_id === job.profile_id) send(binding, time, job.first, job.onDemand);
        else cancel(id, "档案已变更");
      } else if (!job && query) {
        if (binding.profile_id === query.binding.profile_id) send(binding, time, undefined, true);
        else cancel(id, "档案已变更");
      } else if (!job && period && time >= (next.get(id) || 0)) {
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
       ${rain ? "rain_request" : "flow_request"},flow_first_raw_id,profile_id,profile_snapshot)
      VALUES (?,?,?,?,'mqtt','mqtt',?,?,?,?,'not_checked','missing',?,?,?,?,?,?,?)`)
      .run(id, sensor, packet.payload, at, reason ? "rejected" : "pending", reason,
        reason ? "unverified" : "verified", reason ? "not_checked" : "valid",
        packet.topic, packet.qos, Number(Boolean(packet.retain)), job?.request ?? null,
        job?.first?.id ?? null, profile?.id ?? null, profile ? JSON.stringify(profile) : null).lastInsertRowid;
  }

  function receive(packet) {
    const id = topicPattern.exec(packet.topic)?.[1];
    if (!id) return false;
    const entry = member.get(params[0], id);
    if (!entry) return false;
    const time = now(), at = new Date(time).toISOString();
    const job = pending.get(id);
    const binding = current.get(...params, id);
    if (receiveHealth(db,packet,id,binding,time,rain ? "rain" : "flow")) return true;
    const valid = (job?.onDemand || settings.get().enabled) && binding && job && job.profile_id === binding.profile_id &&
      job.sensor_id === entry.sensor_id && !job.resumeAt && time < job.deadline &&
      !packet.dup && !packet.retain && packet.qos === 1;
    if (!valid) {
      db.transaction(() => {
        raw(packet, id, entry.sensor_id, at, job, "未匹配有效只读请求，或收到迟到、重复、保留及非 QoS 1 回复");
        cancel(id, "本轮出现无法匹配的回复");
      })();
      return true;
    }
    if (rain) {
      const result = db.transaction(() => {
        const timed = ["FWR1:","FWR2:"].includes(packet.payload.subarray(0,5).toString());
        const saved = ingest(db, {
          gatewayId: id, sensorId: entry.sensor_id, rawPayload: packet.payload, receivedAt: at,
          transport: "mqtt", source: "mqtt", communicationVerified: true, profileId: job.profile_id,
          ...(timed ? captureRain(db, id, time, job, period) : {
            parse: frame => readRain(frame, job.request, getProfile(db, job.profile_id)),
          }),
        });
        db.prepare(`UPDATE telemetry_raw SET mqtt_topic=?,mqtt_qos=1,mqtt_retained=0,
          rain_request=? WHERE id=?`).run(packet.topic, job.request, saved.rawId);
        return saved;
      })();
      if (result.measurementCount !== 1) cancel(id, "雨量回复无效，请查看接收诊断");
      else {
        pending.delete(id);
        quietUntil.set(id, time + quiet);
        if (job.onDemand) settle(id, null, { raw_id: result.rawId, received_at: at });
      }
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
      else cancel(id, "瞬时流量回复无效，请查看接收诊断");
      return true;
    }
    const rawId = db.transaction(() => {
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
      return ok ? result.rawId : null;
    })();
    if (!rawId) cancel(id, "累计量回复无效，请查看接收诊断");
    else {
      pending.delete(id);
      if (job.onDemand) settle(id, null, { raw_id: rawId, received_at: at });
    }
    return true;
  }
  function manage(id, bytes) {
    if (pending.has(id) || manual.has(id) || onlineAfter===null || now()<onlineAfter ||
        !current.get(...params,id)) return false;
    return publish("fieldwater/v1/gateways/"+id+"/down",bytes);
  }
  return { tick, receive, disconnect, readNow, ...(rain ? { sendManagement: manage } : { manage }) };
}
