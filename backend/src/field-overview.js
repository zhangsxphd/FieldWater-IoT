import { readMap } from "./field-map.js";
import { trustedMeasurement } from "./quality.js";
import { sensors } from "./status.js";
import { id } from "./validation.js";
import { reportedPosition } from "./reported-position.js";

// One read snapshot for the map, active installations and recent observations.
// A marker can outlive an installation. Never transfer its coordinates to a later one.
export function fieldOverview(db, requested, time, { rows, plotId, strict = false } = {}) {
  const at = new Date(time).toISOString();
  const experiments = db
    .prepare(
      `SELECT e.id,e.name FROM experiments e
    JOIN field_maps f ON f.experiment_id=e.id
    WHERE json_array_length(f.content,'$.items')>0 ORDER BY e.id`,
    )
    .all();
  if (requested !== undefined) id(requested, "试验编号");
  const experiment =
    experiments.find((e) => e.id === requested) ?? (strict ? null : experiments[0]);
  if (!experiment) return { at, experiments, map: null, stations: [] };
  const map = readMap(db, experiment.id);
  const fields = new Map(
    map.items.filter((i) => i.plot_id).map((i) => [i.plot_id, i]),
  );
  const active = db
    .prepare(
      `SELECT i.id,i.sensor_id,i.plot_id,i.start_at,p.name AS plot_name,s.type
    FROM sensor_installations i JOIN plots p ON i.plot_id=p.id
    JOIN sensors s ON s.id=i.sensor_id
    WHERE p.experiment_id=? AND i.start_at<=? AND (i.end_at IS NULL OR i.end_at>?)
    ORDER BY i.id`,
    )
    .all(experiment.id, at, at)
    // A shared gauge can stand at the field edge, outside the drawn plots.
    .filter(i => (!plotId || i.plot_id === plotId) && (i.type === "rainfall" || fields.has(i.plot_id)));
  const devices = new Map(
    active.length ? (rows ?? sensors(db, time)).map((d) => [d.id, d]) : [],
  );
  const recent =
    db.prepare(`SELECT m.measured_at,m.value,m.raw_id,m.semantics,m.source
    FROM telemetry_measurements m WHERE m.sensor_id=? AND m.measurement_code=? AND m.unit=?
      AND m.measured_at>=? AND m.measured_at<=? AND m.time_quality='valid' AND ${trustedMeasurement()}
    ORDER BY m.measured_at DESC,m.id DESC LIMIT 24`);
  const stations = active.map((installation) => {
    const d = devices.get(installation.sensor_id);
    const plot = fields.get(installation.plot_id);
    const pin = plot?.pins.find((p) => p.installation_id === installation.id);
    const metrics = d.metrics.map((metric) => {
      const { measurement_code, unit, freshness_seconds } = metric;
      const samples = recent
        .all(d.id, measurement_code, unit, installation.start_at, at)
        .reverse();
      const last = samples.at(-1);
      let state = metric.data_status;
      if (!last) state = state === "invalid_data" ? state : "no_data";
      else if (state === "fresh" && metric.latest_valid_raw_id !== last.raw_id)
        state = "unverified";
      const expires_at =
        last && freshness_seconds != null
          ? Date.parse(last.measured_at) + freshness_seconds * 1000
          : null;
      if (state === "fresh" && expires_at !== null && expires_at < time)
        state = "stale";
      return {
        measurement_code,
        unit,
        semantics: last?.semantics ?? metric.configured_semantics,
        samples,
        state,
        expires_at,
      };
    });
    return {
      installation_id: installation.id,
      sensor_id: d.id,
      device_code: d.device_code,
      name: d.name,
      type: d.type,
      reported_position: reportedPosition(db,d.id,d.gateway_id,installation.start_at,at),
      gateway_status: d.gateway_status,
      sensor_status: d.data_status,
      display_scope: d.type === "rainfall" ? "experiment" : "plot",
      plot_id: installation.plot_id,
      plot_label: plot?.label ?? installation.plot_name,
      point: pin?.point ?? null,
      metrics,
    };
  });
  return { at, experiments, experiment_id: experiment.id, map, stations };
}
