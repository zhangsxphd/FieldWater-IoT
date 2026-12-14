import { createConnection } from "node:net";

// The API has no broker filesystem access. Send only the registered IMEI.
export function enrollGateway(imei, socketPath = "/run/field-enroll.sock") {
  return new Promise((resolve, reject) => {
    if (typeof imei !== "string" || !/^\d{15}$/.test(imei)) throw Error("Invalid IMEI");
    const socket = createConnection(socketPath);
    let data = "";
    function fail() {
      socket.destroy();
      reject(Error("MQTT enrollment unavailable"));
    }
    socket.setTimeout(15000, fail);
    socket.on("error", fail);
    socket.on("connect", () => socket.write(imei + "\n"));
    socket.setEncoding("ascii");
    socket.on("data", chunk => {
      data += chunk;
      if (data.length > 64) fail();
    });
    socket.on("end", () => {
      if (!/^(existing|[a-f0-9]{48})\n$/.test(data)) return fail();
      resolve(data.trim());
    });
  });
}
