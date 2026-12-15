// Map-created plots have opaque identifiers. Keep them in values and requests only.
const uuid = /(?:field-)?[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/gi;
export const displayText = (text, fallback = "—") => String(text ?? "").replace(uuid, fallback);
export const displayName = row => {
  const code = displayText(row.id, "");
  return code && code !== row.name ? row.name + " · " + code : row.name;
};
