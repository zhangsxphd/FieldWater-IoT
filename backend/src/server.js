import { readAmapConfig } from "./amap.js";
import { readFileSync } from "node:fs";
import { openDatabase } from "./db.js";
import { enrollGateway, revokeGateway } from "./mqtt/enroll.js";
import { startSubscriber } from "./mqtt/subscriber.js";
import { buildApp } from "./app.js";
import { runRainPlans } from "./mqtt/dtu.js";
import { evaluateAlarms } from "./alarms.js";

const publicOrigin = process.env.FIELDWATER_PUBLIC_ORIGIN;
if (process.env.NODE_ENV === "production" && !publicOrigin) throw Error("Missing FieldWater public origin");
const login = publicOrigin ? JSON.parse(readFileSync(process.env.FIELDWATER_LOGIN_FILE, "utf8")) : null;
const db = openDatabase(
  process.env.FIELDWATER_DB || "./data/fieldwater.sqlite",
);
const app = buildApp(db, {
  developmentUi: !publicOrigin, publicOrigin, login, amap: readAmapConfig(),
  readFlowPassword: () => readFileSync("/srv/field/shared/private/flow-group", "utf8").trim(),
  readRainPassword: () => readFileSync("/srv/field/shared/private/rain-group", "utf8").trim(),
  revoke: revokeGateway,
  enroll: publicOrigin && process.env.FIELDWATER_MQTT_PASSWORD_FILE ? enrollGateway : undefined,
});
let subscriber;
if (process.env.FIELDWATER_MQTT_PASSWORD_FILE) {
  subscriber = startSubscriber(db, {
    passwordFile: process.env.FIELDWATER_MQTT_PASSWORD_FILE,
    caFile: process.env.FIELDWATER_MQTT_CA_FILE,
  }, app.log);
  app.mqtt = subscriber.state;
  app.readFlowNow = subscriber.readFlowNow;
  app.readRainNow = subscriber.readRainNow;
  app.dtuSend = subscriber.dtuSend;
}
const alarmTimer = setInterval(() => {
  if (subscriber) runRainPlans(app,db).catch(error=>app.log.error(error,"Rain restart scheduler failed"));
  try { evaluateAlarms(db); } catch (error) { app.log.error(error, "Local alarm evaluation failed"); }
}, 30000);
alarmTimer.unref();
app.addHook("onClose", async () => { clearInterval(alarmTimer); await subscriber?.close(); db.close(); });
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => { await app.close(); });
try {
  await app.listen({
    host: "127.0.0.1",
    port: Number(process.env.PORT || 3181),
  });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
  await app.close();
}
