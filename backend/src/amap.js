import { readFileSync } from "node:fs";

// Explicit opt-in for this application only. The browser uses the public JS key.
// The private JS security code is never included in a client response or URL.
export function readAmapConfig(file = process.env.FIELDWATER_AMAP_FILE) {
  if (!file) return null;
  try {
    const { jsKey, securityCode } = JSON.parse(readFileSync(file, "utf8"));
    if ([jsKey, securityCode].every((v) => typeof v === "string" && /^[a-z0-9_-]{16,128}$/i.test(v)))
      return { jsKey, securityCode };
  } catch {
    // Never log the file contents or JSON parse errors.
  }
  console.warn("高德配置不可用，保留田块图和手动定位。");
  return null;
}

export function registerAmap(app, config, request = fetch) {
  if (!config) return;
  app.get("/api/field-map/sdk", async (_, reply) => {
    reply.header("Cache-Control", "no-store");
    return { jsKey: config.jsKey };
  });
  // Only the style resource is needed. Do not provide an open map-service proxy.
  app.get("/api/_AMapService/v4/map/styles", async (req, reply) => {
    const url = new URL("https://webapi.amap.com/v4/map/styles");
    for (const [k, v] of Object.entries(req.query)) {
      if (!["key", "jscode"].includes(k.toLowerCase()) && typeof v === "string")
        url.searchParams.set(k, v);
    }
    url.searchParams.set("key", config.jsKey);
    url.searchParams.set("jscode", config.securityCode);
    try {
      const result = await request(url, { signal: AbortSignal.timeout(5000), redirect: "error" });
      if (result.ok) {
        const data = Buffer.from(await result.arrayBuffer());
        if (!data.includes(config.securityCode)) return reply.type("application/octet-stream").send(data);
      }
    } catch {
      // Provider failures must not expose their query strings to logs or users.
    }
    return reply.code(502).send({ error: "高德地图样式暂不可用" });
  });
}
