import { wgs84ToGcj02 } from "./coordinates.js";
// Optional metadata in the normalized MQTT envelope. Measurement validation stays independent.
// Only authenticated, accepted records with a usable device clock can establish a map position.
export function reportedPosition(db, sensorId, gatewayId, start, end) {
  const rows = db.prepare(`SELECT id,raw_payload,device_timestamp,received_at FROM telemetry_raw
    WHERE sensor_id=? AND gateway_id=? AND communication_quality='verified'
      AND protocol_quality='valid' AND parse_status IN ('parsed','partial') AND time_quality='valid'
      AND julianday(device_timestamp)>=julianday(?) AND julianday(device_timestamp)<=julianday(?)
      AND json_valid(CAST(raw_payload AS TEXT))
      AND CASE WHEN json_valid(CAST(raw_payload AS TEXT)) THEN json_type(CAST(raw_payload AS TEXT),'$.location')='object' ELSE 0 END
    ORDER BY julianday(device_timestamp) DESC,id DESC`);
  for (const raw of rows.iterate(sensorId, gatewayId, start, end)) {
    let body;
    try {
      body = JSON.parse(raw.raw_payload.toString("utf8"));
    } catch {
      continue;
    }
    if (body.protocol_version !== "1.0" || body.source !== "device" || body.test_mode !== false) continue;
    const p = body.location;
    if (
      p.quality !== "valid" ||
      !["GCJ-02", "WGS84"].includes(p.coordinate_system) ||
      !Number.isFinite(p.longitude) ||
      !Number.isFinite(p.latitude) ||
      Math.abs(p.longitude) > 180 ||
      Math.abs(p.latitude) > 85 ||
      (!p.longitude && !p.latitude)
    )
      continue;
    const mapped = p.coordinate_system === "WGS84" ? wgs84ToGcj02(p.longitude, p.latitude) : p;
    return {
      lng: mapped.longitude,
      lat: mapped.latitude,
      crs: "GCJ-02",
      original: { lng: p.longitude, lat: p.latitude, crs: p.coordinate_system },
      raw_id: raw.id,
      observed_at: new Date(raw.device_timestamp).toISOString(),
      received_at: raw.received_at,
    };
  }
  return null;
}
