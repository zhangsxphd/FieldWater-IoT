import { readFileSync } from "node:fs";
import { connect } from "mqtt";
import { receivePacket } from "./receive.js";

export const topics = ["telemetry", "up", "status"].map(suffix => "fieldwater/v1/gateways/+/" + suffix);

export function startSubscriber(db, { passwordFile, caFile, port = 1885 }, log) {
  const password = readFileSync(passwordFile, "utf8").trim();
  if (!password) throw Error("Missing FieldWater MQTT password");
  const state = { status: "connecting", connected_at: null, last_error: null };
  const client = connect({
    protocol: "mqtts", host: "127.0.0.1", port, servername: "field-broker.local",
    ca: readFileSync(caFile), rejectUnauthorized: true, protocolVersion: 4,
    username: "field_bridge", password, clientId: "field_bridge", clean: false,
    resubscribe: false, reconnectPeriod: 5000, connectTimeout: 8000,
  });
  client.on("connect", () => {
    state.status = "subscribing";
    client.subscribe(topics, { qos: 1, resubscribe: true }, (error, granted) => {
      if (error || !client.connected || granted?.length !== topics.length || !granted.every(g => g.qos === 1)) {
        state.last_error = "订阅未获完整授权";
        client.stream.destroy();
        return;
      }
      state.status = "subscribed";
      state.connected_at = new Date().toISOString();
      state.last_error = null;
      log.info("FieldWater MQTT subscriptions confirmed");
    });
  });
  client.on("error", error => {
    state.last_error = "连接或认证失败";
    log.error({ code: error.code }, "FieldWater MQTT connection failed");
  });
  client.on("close", () => { state.status = "disconnected"; });
  client.handleMessage = (packet, done) => {
    try {
      receivePacket(db, packet);
    } catch (error) {
      state.last_error = "写入失败，正在重连";
      log.error({ code: error.code }, "FieldWater MQTT persistence failed");
      client.stream.destroy();
      done(error);
      return;
    }
    done();
  };
  return { state, close: () => client.endAsync(true) };
}
