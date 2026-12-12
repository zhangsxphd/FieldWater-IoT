// Isolated TLS broker, independent credentials, ephemeral loopback listener and in-memory database.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { connectAsync } from "mqtt";
import { openDatabase } from "../src/db.js";
import { createProfile } from "../src/profiles.js";
import { startSubscriber } from "../src/mqtt/subscriber.js";

if (process.getuid?.() === 0) throw Error("Run isolated broker checks as a non-root user");
process.umask(0o077);
const dir = mkdtempSync(join(tmpdir(), "fieldwater-broker-"));
const db = openDatabase(":memory:");
const path = file => join(dir, file);
const secret = () => randomBytes(24).toString("hex");
let broker, subscriber, device;
async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    if (broker.exitCode !== null && broker.exitCode !== 0) throw Error("Test broker exited before the assertion");
    await wait(100);
  }
  throw Error("Timed out waiting for " + check.toString());
}
try {
  const reserve = createServer();
  reserve.listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const { port } = reserve.address();
  reserve.close();
  await once(reserve, "close");
  const bridgePassword = secret(), devicePassword = secret();
  writeFileSync(path("bridge"), bridgePassword, { mode: 0o600 });
  writeFileSync(path("passwords"), "field_bridge:" + bridgePassword + "\nprobe:" + devicePassword + "\n", { mode: 0o600 });
  execFileSync("mosquitto_passwd", ["-U", path("passwords")]);
  execFileSync("openssl", ["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
    "-subj","/CN=field-broker.local","-addext","subjectAltName=DNS:field-broker.local",
    "-keyout",path("key"),"-out",path("cert")], { stdio: "ignore" });
  writeFileSync(path("acl"), [
    "user field_bridge", "topic read fieldwater/v1/gateways/+/#",
    "user probe", "topic write fieldwater/v1/gateways/probe/telemetry", "",
  ].join("\n"));
  writeFileSync(path("broker.conf"), [
    "listener " + port + " 127.0.0.1", "allow_anonymous false", "use_username_as_clientid true",
    "retain_available false", "password_file " + path("passwords"), "acl_file " + path("acl"),
    "certfile " + path("cert"), "keyfile " + path("key"), "tls_version tlsv1.2", "",
  ].join("\n"));
  const start = () => spawn(process.env.MOSQUITTO_BIN || "mosquitto", ["-c", path("broker.conf")],
    { stdio: ["ignore", "ignore", "inherit"] });
  broker = start();
  await once(broker, "spawn");
  const instrument = { measurement_code: "test", unit: "test", required: true };
  db.exec("INSERT INTO gateways(id,name,transport) VALUES ('probe','probe','MQTT'); INSERT INTO sensors(id,name,gateway_id,type) VALUES ('s','s','probe','water_level')");
  createProfile(db, "s", { version: "v1", parser_version: "fieldwater-json-v1", definitions: [instrument] });
  const subscribe = () => startSubscriber(db, { passwordFile: path("bridge"), caFile: path("cert"), port }, console);
  subscriber = subscribe();
  await until(() => subscriber.state.status === "subscribed");
  const options = { protocol: "mqtts", host: "127.0.0.1", port, servername: "field-broker.local",
    ca: readFileSync(path("cert")), username: "probe", password: devicePassword, reconnectPeriod: 0 };
  await assert.rejects(connectAsync({ ...options, password: secret() }));
  device = await connectAsync(options);
  const payload = id => JSON.stringify({ protocol_version: "1.0", gateway_id: "probe", sensor_id: "s",
    sensor_type: "water_level", test_mode: false, source: "device", profile_version: "v1", sequence: id,
    message_id: String(id), payload: { measurements: [{ ...instrument, value: id, value_quality: "valid" }] } });
  const publish = (content, gateway = "probe") =>
    device.publishAsync("fieldwater/v1/gateways/" + gateway + "/telemetry", content, { qos: 1 });
  const rawCount = () => db.prepare("SELECT COUNT(*) n FROM telemetry_raw").get().n;
  await publish(payload(1), "other");
  await publish(payload(1));
  await publish(payload(1));
  await publish("{");
  await until(() => rawCount() === 3);
  assert.deepEqual(db.prepare("SELECT parse_status FROM telemetry_raw ORDER BY id").pluck().all(), ["parsed", "duplicate", "rejected"]);
  await subscriber.close();
  await publish(payload(2));
  subscriber = subscribe();
  await until(() => rawCount() === 4);
  await device.endAsync();
  broker.kill("SIGTERM");
  await once(broker, "exit");
  await until(() => subscriber.state.status === "disconnected");
  broker = start();
  await until(() => subscriber.state.status === "subscribed");
  device = await connectAsync(options);
  await publish(payload(3));
  await until(() => rawCount() === 5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM telemetry_measurements").get().n, 3);
  console.log("PASS: TLS, login, topic ACL, QoS 1, duplicate, invalid JSON, durable session, broker restart and resubscription");
} finally {
  await device?.endAsync();
  await subscriber?.close();
  if (broker?.exitCode === null) {
    broker.kill("SIGTERM");
    await once(broker, "exit");
  }
  db.close();
  rmSync(dir, { recursive: true });
}
