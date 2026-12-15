import { readFileSync } from "node:fs";
import { connect } from "mqtt";
import { createFlowPoller, createRainPoller } from "./flow-poller.js";
import { evaluateAlarms } from "../alarms.js";
import { expireCommands, receiveHealth, waterMember } from "./dtu.js";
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
    queueQoSZero: false, resubscribe: false, reconnectPeriod: 5000, connectTimeout: 8000,
  });
  function publish(topic, bytes) {
    if (!client.connected || state.status !== "subscribed") return false;
    // Never queue a stale query for reconnection. Device replies still require QoS 1.
    client.publish(topic, bytes, { qos: 0, retain: false });
    return true;
  }
  const flow = createFlowPoller(db, publish);
  const rain = createRainPoller(db, publish);
  const expiry = setInterval(() => {
    try { expireCommands(db, Date.now()); }
    catch (error) { log.error({ code:error.code }, "FieldWater command expiry failed"); }
  }, 2000);
  expiry.unref();
  const timer = setInterval(() => {
    try {
      const ready = state.status === "subscribed" && client.connected;
      flow.tick(ready);
      rain.tick(ready);
    }
    catch (error) { log.error({ code: error.code }, "FieldWater meter polling failed"); }
  }, 500);
  timer.unref();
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
  client.on("close", () => { state.status = "disconnected"; flow.disconnect(); rain.disconnect(); });
  client.handleMessage = (packet, done) => {
    try {
      if (!flow.receive(packet)) {
        if (!rain.receive(packet)) {
          const id=/^fieldwater\/v1\/gateways\/(\d{15})\/up$/.exec(packet.topic)?.[1];
          if (!id || packet.payload.subarray(0,4).toString()!=="FW1:" ||
              !receiveHealth(db,packet,id,waterMember(db,id),Date.now(),"water")) receivePacket(db,packet);
        } else if (["FWR1","FWR2","FW1:"].includes(packet.payload.subarray(0,4).toString())) {
          try { evaluateAlarms(db); }
          catch (error) { log.error({ code:error.code }, "Rain alarm evaluation failed"); }
        }
      }
    } catch (error) {
      state.last_error = "写入失败，正在重连";
      log.error({ code: error.code }, "FieldWater MQTT persistence failed");
      client.stream.destroy();
      done(error);
      return;
    }
    done();
  };
  return { state, readFlowNow: flow.readNow, readRainNow: rain.readNow, dtuSend:(gid,data,kind)=>{
      if (kind==="rain") return rain.sendManagement(gid,data);
      if (kind==="water") return !!waterMember(db,gid) && publish("fieldwater/v1/gateways/"+gid+"/down",data);
      return kind==="flow" && flow.manage(gid,data);
    },
    close: () => { clearInterval(expiry); clearInterval(timer); flow.disconnect(); rain.disconnect(); return client.endAsync(true); } };
}
