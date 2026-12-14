import { crc16 } from "./modbus.js";

// Provided meter manual pp. 13–15, station 1. RTU replies do not echo
// register addresses. Require each request with its corresponding response.
export const flowParser = "fieldwater-flow-rtu-v1";
const reads = [
  ["010300000002c40b", "flow_rate", "m³/h", "instantaneous"],
  ["01030004000285ca", "forward_volume", "m³", "cumulative"],
];

export const flowRequests = Object.freeze(reads.map(([request]) => request));

export function decodeFlowFrame(frame) {
  if (frame.length !== 9 || frame[0] !== 1 || frame[1] !== 3 || frame[2] !== 4)
    throw Error("回复长度、站号、功能码或字节数错误");
  if (crc16(frame.subarray(0, 7)) !== frame.readUInt16LE(7))
    throw Error("回复 CRC 校验失败");
  const value = frame.readFloatBE(3);
  if (!Number.isFinite(value)) throw Error("非有限浮点数");
  return value;
}

export function flowTemplate() {
  return {
    version: "flow-01", parser_version: flowParser, protocol_name: "Modbus RTU 03 / MQTT",
    evidence_ref: "选择银尔达 D100L1 单表只读联调模板，接线、站号、寄存器和表显单位待现场核实",
    definitions: reads.map(([, measurement_code, unit, semantics]) =>
      ({ measurement_code, unit, semantics, required: true })),
  };
}

export function readFlow(body, profile) {
  if (body.sensor_type !== "electromagnetic_flow" || body.task_version !== flowParser ||
      !/^\d{15}$/.test(body.gateway_id) || profile.definitions.length !== reads.length)
    throw Error("需要独立的电磁流量计任务、IMEI 网关与双指标档案");
  const pairs = body.payload?.reads;
  if (!Array.isArray(pairs) || pairs.length !== reads.length || body.payload.measurements != null)
    throw Error("需要完整的两组流量计请求和回复");
  return reads.map(([expected, measurement_code, unit, semantics], i) => {
    if (!profile.definitions.some(d => d.measurement_code === measurement_code &&
        d.unit === unit && d.semantics === semantics && d.required))
      throw Error("请核对流量计的必需指标、单位与语义");
    const pair = pairs[i];
    if (typeof pair?.request !== "string" || pair.request.toLowerCase() !== expected)
      throw Error(measurement_code + " 请求与站号、寄存器或顺序不符");
    if (typeof pair.response !== "string" || !/^[0-9a-f]{18}$/i.test(pair.response))
      throw Error(measurement_code + " 回复缺失或长度不符");
    const value = decodeFlowFrame(Buffer.from(pair.response, "hex"));
    // A good CRC does not prove a full pipe, correct units or valid calibration.
    const invalid = measurement_code === "forward_volume" && value < 0;
    return { measurement_code, unit, value, value_quality: invalid ? "invalid" : "unverified",
      quality_status: invalid ? "negative_forward_volume" : "flow_commissioning_only" };
  });
}
