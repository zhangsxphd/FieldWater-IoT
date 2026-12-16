import { post } from "../shared.jsx";

// Only the server's verified group capabilities enable a manual request.
// Selecting a device, polling and refreshing the page never enter this path.
export function readCode(row, metric) {
  if (row?.rain && (!metric || metric === "rainfall")) return "rainfall";
  if (row?.flow && (!metric || ["flow_rate", "forward_volume"].includes(metric))) return metric || "flow_rate";
  return null;
}

const reading = new Set();
export async function readInstrument(row, metric) {
  const measurement_code = readCode(row, metric);
  if (!measurement_code) throw new Error("当前指标不支持手动读取");
  if (reading.has(row.id)) throw new Error("这台仪器正在读表，请稍候");
  reading.add(row.id);
  try {
    return await post("/instruments/" + encodeURIComponent(row.id) + "/read", { measurement_code });
  } finally {
    reading.delete(row.id);
  }
}
