import { recordAudit } from "./audit.js";
import { fail, instrumentId, text } from "./validation.js";

// Keep old links addressable. Resolve against all instruments before checking
// publication so a shared gateway never selects whichever plate is public.
export function resolveDeviceId(db, key) {
  if (db.prepare("SELECT 1 FROM sensors WHERE id=?").get(key)) return key;
  if (!/^\d{15}$/.test(key)) return db.prepare("SELECT id FROM sensors WHERE device_code=?").pluck().get(key) ?? key;
  const matches = db.prepare("SELECT id FROM sensors WHERE gateway_id=? LIMIT 2").all(key);
  return matches.length === 1 ? matches[0].id : null;
}

export function plateKey(db, sensor) {
  const imei = sensor.gateway_id;
  return /^\d{15}$/.test(imei) && resolveDeviceId(db, imei) === sensor.id ? imei : sensor.id;
}

// Publication is an explicit snapshot. Later edits to internal records cannot
// silently expose a site name, owner, notes or gateway identifier.
export function registerPlates(app, db) {
  app.get("/api/public/plates/:id", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("X-Robots-Tag", "noindex, nofollow");
    const plate = db.prepare(`SELECT (SELECT device_code FROM sensors WHERE id=sensor_id) AS sensor_id, title, model, manufacturer, organization
      FROM nameplates WHERE sensor_id=? AND published=1`).get(resolveDeviceId(db, instrumentId(req.params.id)));
    return { plate: plate || null };
  });

  app.put("/api/plates/:id", async req => {
    const sensor = instrumentId(req.params.id);
    const b = req.body;
    if (typeof b?.published !== "boolean") fail("请明确铭牌公开状态");
    const fields = ["title", "model", "manufacturer", "organization"].map(key => {
      const value = text(b[key], key, key === "title");
      if (value && (value.length > 100 || /[\r\n]/.test(value))) fail("铭牌字段限单行 100 字以内");
      return value;
    });
    return db.transaction(() => {
      if (!db.prepare("SELECT 1 FROM sensors WHERE id=?").get(sensor)) fail("仪器不存在", 404);
      const find = db.prepare("SELECT * FROM nameplates WHERE sensor_id=?");
      const before = find.get(sensor);
      db.prepare(`INSERT INTO nameplates(sensor_id,title,model,manufacturer,organization,published)
        VALUES(?,?,?,?,?,?) ON CONFLICT(sensor_id) DO UPDATE SET title=excluded.title, model=excluded.model,
        manufacturer=excluded.manufacturer, organization=excluded.organization, published=excluded.published`)
        .run(sensor, ...fields, Number(b.published));
      const after = find.get(sensor);
      recordAudit(db, { action: before ? "update" : "create", entityType: "nameplate", entityId: sensor,
        before, after, source: "PUT /api/plates/:id" });
      return after;
    })();
  });
}
