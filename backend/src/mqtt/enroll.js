import { createConnection } from "node:net";

// The API has no broker filesystem access. The worker verifies each request.
export function enrollGateway(imei, socketPath = "/run/field-enroll.sock") {
  return request(imei, socketPath, false);
}

export function revokeGateway(imei, socketPath = "/run/field-enroll.sock") {
  return request(imei, socketPath, true);
}

function request(imei, socketPath, revoke) {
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
    socket.on("connect", () => socket.write((revoke ? "-" : "") + imei + "\n"));
    socket.setEncoding("ascii");
    socket.on("data", chunk => {
      data += chunk;
      if (data.length > 64) fail();
    });
    socket.on("end", () => {
      if (revoke ? !/^(revoked|retained)\n$/.test(data) : !/^(existing|issued)\n$/.test(data)) return fail();
      resolve(data.trim());
    });
  });
}
