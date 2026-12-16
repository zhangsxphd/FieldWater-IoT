import { rainParser, rainRequest } from "./modules/protocols/rain-gauge/index.js";
import { health } from "./mqtt/dtu.js";
import { trustedMeasurement } from "./quality.js";
import { listProfiles } from "./profiles.js";
import { flowParser, flowRequests } from "./modules/protocols/flow.js";

export function gateways(db, now = Date.now()) {
  const rainSchedule = db.prepare("SELECT enabled,interval_minutes FROM rain_group_settings WHERE id=1").get();
  const schedule = db.prepare("SELECT enabled,interval_minutes FROM flow_group_settings WHERE id=1").get();
  const rows = db
    .prepare(
      `SELECT g.*,
    (SELECT group_code FROM mqtt_enrollments e WHERE e.gateway_id=g.id) AS mqtt_group,
    (SELECT sensor_id FROM mqtt_enrollments e WHERE e.gateway_id=g.id AND e.group_code='flow'
      AND e.state IN ('issued','existing')) AS flow_sensor,
    (SELECT sensor_id FROM mqtt_enrollments e WHERE e.gateway_id=g.id AND e.group_code='rain'
      AND e.state IN ('issued','existing')) AS rain_sensor,
    (SELECT COUNT(*) FROM sensors s WHERE s.gateway_id=g.id) AS sensor_count,
    (SELECT MAX(e.occurred_at) FROM device_events e WHERE e.gateway_id=g.id AND e.event_type IN ('heartbeat','telemetry_received')) AS last_contact,
    (SELECT e.event_type FROM device_events e WHERE e.gateway_id=g.id AND e.event_type IN ('heartbeat','telemetry_received','communication_error') ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS last_event
    FROM gateways g ORDER BY g.id`,
    )
    .all();
  return rows.map((row) => {
    const flow = row.flow_sensor && schedule.enabled ? schedule.interval_minutes : null;
    const rain = row.rain_sensor && rainSchedule.enabled ? rainSchedule.interval_minutes : null;
    const interval = flow ?? rain;
    // Allow a full scheduled interval and a minute for replies. Do not rewrite
    // the operator's configured timeout or apply this to unrelated gateways.
    const timeout = interval && row.timeout_seconds != null ?
      Math.max(row.timeout_seconds, interval * 60 + 60) : row.timeout_seconds;
    let status = "pending";
    if (row.last_event === "communication_error")
      status = "communication_error";
    else if (row.last_contact)
      status =
        row.timeout_seconds === null
          ? "timeout_unconfigured"
          : now - Date.parse(row.last_contact) > timeout * 1000
            ? "offline"
            : "online";
    return { ...row, status, flow_interval: flow, rain_interval: rain, effective_timeout_seconds: timeout };
  });
}
// Data freshness belongs to a metric. A healthy sibling never certifies a
// missing/invalid required metric, and arrival time never replaces device time.
export function sensors(db, now = Date.now(), { readings = false, gatewayRows = gateways(db, now), sensorIds, installations } = {}) {
  // A current installation never inherits a previous plot's measurements.
  // A device-only commissioning preview stays separate from trusted data.
  const clock = installations ? "AND m.measured_at>=? AND m.measured_at<=?" : "";
  const gatewayMap = new Map(gatewayRows.map((g) => [g.id, g]));
  const valid = db.prepare(
    `SELECT m.* FROM telemetry_measurements m WHERE m.sensor_id=? AND ${trustedMeasurement()} ${clock} ORDER BY COALESCE(m.measured_at,m.received_at) DESC,m.id DESC LIMIT 1`,
  );
  const validMetric = db.prepare(
    `SELECT m.*,r.profile_id FROM telemetry_measurements m JOIN telemetry_raw r ON r.id=m.raw_id WHERE m.sensor_id=? AND m.measurement_code=? AND m.unit=? AND ${trustedMeasurement()} ${clock} ORDER BY COALESCE(m.measured_at,m.received_at) DESC,m.id DESC LIMIT 1`,
  );
  const attemptedMetric = db.prepare(
    `SELECT m.*,r.profile_id,r.gateway_id,r.transport,r.parse_status,r.flow_request,r.rain_request,
      f.received_at AS instant_received_at,f.flow_request AS first_request
      FROM telemetry_measurements m JOIN telemetry_raw r ON r.id=m.raw_id
      LEFT JOIN telemetry_raw f ON f.id=r.flow_first_raw_id AND f.parse_status='parsed'
        AND f.sensor_id=r.sensor_id AND f.gateway_id=r.gateway_id AND f.profile_id=r.profile_id
      WHERE m.sensor_id=? AND m.measurement_code=? AND m.unit=? ${installations ? "AND COALESCE(m.measured_at,m.received_at)>=? AND COALESCE(m.measured_at,m.received_at)<=?" : ""} ORDER BY m.received_at DESC,m.id DESC LIMIT 1`,
  );
  const series = db.prepare("SELECT DISTINCT measurement_code,unit FROM telemetry_measurements WHERE sensor_id=?");
  const lastAttempt = db.prepare(
    `SELECT * FROM telemetry_raw WHERE sensor_id=? AND gateway_id=? AND communication_quality='verified' AND parse_status NOT IN ('duplicate','rejected','pending') ${installations ? 'AND received_at>=? AND received_at<=?' : ''} ORDER BY received_at DESC,id DESC LIMIT 1`,
  );
  return db.prepare("SELECT * FROM sensors ORDER BY id").all().filter(row => !sensorIds || sensorIds.has(row.id)).map((row) => {
    const times = installations ? [installations.get(row.id).start_at, new Date(now).toISOString()] : [];
    const gateway = gatewayMap.get(row.gateway_id), latest = valid.get(row.id, ...times),
      attempt = lastAttempt.get(row.id, row.gateway_id, ...times), profile = listProfiles(db, row.id)[0];
    const flow = gateway.flow_sensor === row.id && gateway.sensor_count === 1 &&
      gateway.transport === "MQTT" && row.type === "electromagnetic_flow" &&
      profile?.version === "flow-01" && profile.parser_version === flowParser;
    const rain = gateway.rain_sensor === row.id && gateway.sensor_count === 1 &&
      gateway.transport === "MQTT" && row.type === "rainfall" &&
      profile?.version === "rain-01" && profile.parser_version === rainParser;
    const interval = rain ? gateway.rain_interval : flow ? gateway.flow_interval : null;
    const definitions = new Map((profile?.definitions ?? []).map((d) => [JSON.stringify([d.measurement_code, d.unit]), d]));
    const metricMap = new Map(definitions);
    for (const metric of series.all(row.id)) {
      const key = JSON.stringify([metric.measurement_code, metric.unit]);
      if (!metricMap.has(key)) metricMap.set(key, metric);
    }
    const metrics = [...metricMap.values()].map((metric) => {
      const good = validMetric.get(row.id, metric.measurement_code, metric.unit, ...times);
      const last = attemptedMetric.get(row.id, metric.measurement_code, metric.unit, ...times);
      const configured = metric.freshness_seconds ?? row.freshness_seconds;
      const freshness = interval && configured != null ?
        Math.max(configured, interval * 60 + 60) : configured;
      let state = "no_data";
      if (good) state = freshness === null ? "freshness_unconfigured" :
        now - Date.parse(good.measured_at || good.received_at) > freshness * 1000 ? "stale" : "fresh";
      if (last && (last.value_quality !== "valid" || last.protocol_quality !== "valid" ||
        last.communication_quality !== "verified" || !["valid", "missing"].includes(last.time_quality))) state = "invalid_data";
      let preview;
      if ((rain || flow) && last?.gateway_id === row.gateway_id && last.profile_id === profile.id &&
          last.transport === "mqtt" && last.parse_status === "parsed" &&
          (rain ? last.rain_request === rainRequest && last.quality_status === "rain_commissioning_only" :
            last.first_request === flowRequests[0] && last.flow_request === flowRequests[1] &&
            last.quality_status === "flow_commissioning_only") && last.value_quality === "unverified" &&
          last.protocol_quality === "valid" && last.communication_quality === "verified" &&
          ["valid","missing"].includes(last.time_quality)) {
        state = "unverified";
        const at = metric.measurement_code === "flow_rate" ? last.instant_received_at : last.received_at;
        if (readings) preview = { value: last.value, raw_id: last.raw_id, received_at: at,
          stale: freshness != null && now - Date.parse(at) > freshness * 1000 };
      }
      return { measurement_code: metric.measurement_code, unit: metric.unit,
        ...(preview && { preview }),
        semantics: good?.semantics ?? last?.semantics ?? metric.semantics ?? "unknown",
        configured_semantics: metric.semantics ?? "unknown",
        required: metric.required ?? false, freshness_seconds: freshness,
        freshness_profile_id: metric.freshness_seconds != null ? profile.id : null,
        freshness_basis: metric.freshness_seconds != null ? "current_profile" : "sensor",
        latest_profile_id: good?.profile_id ?? null,
        data_status: state, latest_value: good?.value ?? null,
        last_valid_at: good ? good.measured_at || good.received_at : null,
        last_valid_received_at: good?.received_at ?? null,
        last_raw_id: last?.raw_id ?? null, latest_valid_raw_id: good?.raw_id ?? null,
        time_basis: good ? good.measured_at ? "device_timestamp" : "received_at" : null,
        time_quality: good?.time_quality ?? null };
    });
    const required = metrics.filter((m) => m.required);
    const assessed = required.length ? required : metrics.filter((m) => m.last_raw_id !== null);
    let dataStatus = "no_data";
    if (assessed.length && !assessed.some((m) => m.data_status === "no_data")) {
      dataStatus = assessed.some((m) => m.data_status === "stale") ? "stale" :
        assessed.some((m) => m.data_status === "unverified") ? "unverified" :
        assessed.some((m) => m.data_status === "freshness_unconfigured") ? "freshness_unconfigured" : "fresh";
    }
    if (metrics.some((m) => m.data_status === "invalid_data") ||
      (attempt && (attempt.parse_status !== "parsed" || ["invalid", "future"].includes(attempt.time_quality)))) dataStatus = "invalid_data";
    return { ...row, gateway_name: gateway.name, transport:gateway.transport,
      ...(readings && row.type==="water_level" && gateway.sensor_count===1 && {health:health(db,row.gateway_id,now)}), gateway_status: gateway.status,
      ...(readings && rain && { rain: { interval_minutes: interval, health: health(db,row.gateway_id,now) } }),
      ...(readings && flow && { flow: { interval_minutes: gateway.flow_interval, health: health(db,row.gateway_id,now) } }),
      data_status: dataStatus, metrics, profile_id: profile?.id ?? null,
      last_valid_at: latest ? latest.measured_at || latest.received_at : null,
      last_valid_received_at: latest?.received_at ?? null,
      time_basis: latest ? latest.measured_at ? "device_timestamp" : "received_at" : null,
      last_received_at: attempt?.received_at ?? null, last_raw_id: attempt?.id ?? null };
  });
}
