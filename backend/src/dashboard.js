import { gateways, sensors } from "./status.js";
import { alarmScope, installationsInScope, resolveScope, scoped } from "./scope.js";
import { listExperiments } from "./research.js";
import { fieldOverview } from "./field-overview.js";
import { measurementScope, lastReceipt } from "./queries.js";

export function inventory(db, query, now, { readings = false, historical = false } = {}) {
  const scope = resolveScope(db, query);
  const current = installationsInScope(db, scope, historical ? null : now);
  const bySensor = new Map(current.map(i => [i.sensor_id, i]));
  const all = gateways(db, now);
  const options = { readings, gatewayRows: all };
  if (scoped(scope)) {
    options.sensorIds = new Set(bySensor.keys());
    if (!historical) options.installations = bySensor;
  }
  const rows = sensors(db, now, options).map(row =>
    historical ? { id: row.id, device_code: row.device_code, name: row.name, type: row.type, gateway_status: row.gateway_status, data_status: row.data_status,
      gateway_id: row.gateway_id } : { ...row, installation: bySensor.get(row.id) ?? null });
  const ids = new Set(rows.map(row => row.gateway_id));
  const network = scoped(scope) ? all.filter(g => ids.has(g.id)).map(g => ({
    ...g, sensor_count: rows.filter(s => s.gateway_id === g.id).length,
  })) : all;
  return { scope, rows, network };
}

function counts(rows, key, states) {
  const result = { total: rows.length, ...Object.fromEntries(states.map(state => [state, 0])) };
  for (const row of rows) result[row[key]]++;
  return result;
}

export function summarize(db, { scope, rows, network }) {
  const gs = counts(network, "status", ["pending", "online", "offline", "communication_error", "timeout_unconfigured"]);
  return {
    gateways: { ...gs, online_rate: gs.total ? gs.online / gs.total : null },
    sensors: counts(rows, "data_status", ["no_data", "fresh", "stale", "invalid_data", "unverified", "freshness_unconfigured"]),
    last_received_at: lastReceipt(db, measurementScope(scope)),
  };
}

// Called in one SQLite read transaction. No evaluation, writes or hardware requests.
export function overview(db, query, now, amap) {
  const snapshot = inventory(db, query, now, { readings: true });
  const { scope, rows, network } = snapshot;
  const experiments = listExperiments(db, { site_id: scope.site_id });
  const selected = scope.experiment_id ?? (experiments.length === 1 ? experiments[0].id : null);
  const field = selected ? fieldOverview(db, selected, now, { rows, plotId: scope.plot_id, strict: true }) :
    { at: new Date(now).toISOString(), map: null, stations: [] };
  const alarms = alarmScope(db, scope, now);
  const pending = db.prepare(`SELECT COUNT(*) n FROM alarms WHERE status='open'
    ${alarms.sql ? "AND " + alarms.sql : ""}`).get(...alarms.params).n;
  const recent_alarms = db.prepare(`SELECT id,message,raised_at FROM alarms WHERE status='open'
    ${alarms.sql ? "AND " + alarms.sql : ""} ORDER BY raised_at DESC,id DESC LIMIT 4`).all(...alarms.params);
  const mapKey = field.map ? selected + ":" + field.map.version : null;
  if (mapKey && query.map_key === mapKey) delete field.map;
  return {
    ...field, experiment_id: selected, experiments, map_key: mapKey, amap_enabled: Boolean(amap),
    scope, rows, network, summary: summarize(db, snapshot), pending, recent_alarms,
    communicating: rows.filter(row => row.gateway_status === "online").length,
  };
}
