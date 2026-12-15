import { crc16 } from "../modbus.js";
export { crc16 };

// A read response carries no register address: the caller must supply verified request context.
export function parseRainGauge(frame, { address, register, quantity } = {}) {
  if (!Buffer.isBuffer(frame)) throw new Error('frame must be a Buffer');
  if (!Number.isInteger(address) || address < 1 || address > 247) throw new Error('verified slave address required');
  if (register !== 0 || quantity !== 1) throw new Error('verified request for register 0000H and one register required');
  if (frame.length !== 7) throw new Error('invalid response length');
  if (crc16(frame.subarray(0, -2)) !== frame.readUInt16LE(frame.length - 2)) throw new Error('CRC mismatch');
  if (frame[0] !== address) throw new Error('slave address mismatch');
  if (frame[1] !== 3 || frame[2] !== 2) throw new Error('unexpected function or byte count');
  return { measurement_code: 'rainfall', value: frame.readUInt16BE(3) / 10, unit: 'mm', quality_status: 'protocol_valid_resolution_unverified' };
}

// SN-YL-N01-3006 Ver 2.0 §4.4.1. This is the only request allowed on this group.
export const rainRequest = "010300000001840a";
export const rainParser = "fieldwater-rain-rtu-v1";
export function rainTemplate() {
  return {
    version: "rain-01", parser_version: rainParser, protocol_name: "Modbus RTU 03 / MQTT",
    evidence_ref: "山东塞恩 SN-YL-N01-3006 Ver 2.0 §4.1–4.4.1，站号 1，0000H 当前总雨量 / 10，分辨率与现场配置待核实",
    definitions: [{ measurement_code: "rainfall", unit: "mm", semantics: "cumulative", required: true }],
  };
}

export function readRain(frame, request, profile) {
  const metric = profile?.definitions[0];
  if (request !== rainRequest || profile?.parser_version !== rainParser || profile.version !== "rain-01" ||
      profile.definitions.length !== 1 || metric.measurement_code !== "rainfall" ||
      metric.unit !== "mm" || metric.semantics !== "cumulative" || !metric.required)
    throw Error("雨量计只读请求或总雨量档案不匹配");
  const reading = parseRainGauge(frame, { address: 1, register: 0, quantity: 1 });
  return { ...reading, value_quality: "unverified", quality_status: "rain_commissioning_only" };
}
