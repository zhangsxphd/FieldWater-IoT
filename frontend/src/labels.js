// Map-created plots have opaque identifiers. Keep them in values and requests only.
const uuid = /(?:field-)?[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/gi;
export const displayText = (text, fallback = "—") => String(text ?? "").replace(uuid, fallback);
export const displayName = row => {
  const code = displayText(row.device_code ?? row.id, "");
  return code && code !== row.name ? row.name + " · " + code : row.name;
};

// Apply display precision at the last step. Source values, trend geometry,
// research statistics and downloads keep their full recorded precision.
export function displayReading(metric,value,fallback) {
  if(value==null) return "—";
  if(["flow_rate","forward_volume","reverse_volume","net_volume","flow"].includes(metric?.measurement_code) ||
    ["m³/h","m³","m3/h","m3","L/s","L/min"].includes(metric?.unit))
    return Number(value).toFixed(2);
  return fallback ? fallback(value) : value;
}
