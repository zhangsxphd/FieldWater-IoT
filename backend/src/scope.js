import { id, text, fail } from "./validation.js";
import { recordAudit } from "./audit.js";

// Sites classify experiments, not MQTT enrollments, gateway coordinates or map anchors.
export function createSite(db, body) {
  const row = { id: id(body?.id, "基地编号"), name: text(body.name, "基地名称", true),
    description: text(body.description, "基地说明"), created_at: new Date().toISOString() };
  return db.transaction(() => {
    db.prepare("INSERT INTO sites(id,name,description,created_at) VALUES (@id,@name,@description,@created_at)").run(row);
    recordAudit(db, { action: "create", entityType: "site", entityId: row.id, after: row, source: "/api/sites" });
    return row;
  })();
}

export function assignSite(db, experiment, site) {
  const row = { experiment_id: id(experiment, "试验编号"), site_id: id(site, "基地编号") };
  return db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM experiments WHERE id=?").get(row.experiment_id)) fail("试验不存在", 404);
    if (!db.prepare("SELECT 1 FROM sites WHERE id=?").get(row.site_id)) fail("基地不存在", 404);
    if (db.prepare("SELECT 1 FROM experiment_sites WHERE experiment_id=?").get(row.experiment_id))
      fail("试验已有基地，不能覆盖原归属", 409);
    db.prepare("INSERT INTO experiment_sites(experiment_id,site_id) VALUES (@experiment_id,@site_id)").run(row);
    recordAudit(db, { action: "assign_site", entityType: "experiment", entityId: row.experiment_id,
      after: row, source: "/api/experiments/:id/site" });
    return row;
  })();
}

export function listSites(db) {
  return db.prepare(`SELECT s.*, COUNT(es.experiment_id) AS experiment_count
    FROM sites s LEFT JOIN experiment_sites es ON es.site_id=s.id GROUP BY s.id ORDER BY s.id`).all();
}

// Validate combinations before resolving missing parents. A stale selection must never
// broaden the request to another site or silently select the first available map.
export function resolveScope(db, query = {}) {
  const site = query.site_id ? id(query.site_id, "基地编号") : null;
  let experiment = query.experiment_id ? id(query.experiment_id, "试验编号") : null;
  const plot = query.plot_id ? id(query.plot_id, "小区编号") : null;
  if (plot) {
    const owner = db.prepare("SELECT experiment_id FROM plots WHERE id=?").get(plot);
    if (!owner) fail("小区不存在", 404);
    if (experiment && experiment !== owner.experiment_id) fail("小区与所选试验不匹配");
    experiment = owner.experiment_id;
  }
  if (site && !db.prepare("SELECT 1 FROM sites WHERE id=?").get(site)) fail("基地不存在", 404);
  if (experiment) {
    const row = db.prepare(`SELECT es.site_id FROM experiments e
      LEFT JOIN experiment_sites es ON es.experiment_id=e.id WHERE e.id=?`).get(experiment);
    if (!row) fail("试验不存在", 404);
    if (site && site !== row.site_id) fail("试验与所选基地不匹配");
  }
  return { site_id: site, experiment_id: experiment, plot_id: plot };
}

export function installationsInScope(db, scope, now) {
  const extra = now == null ? "" : "AND i.start_at<=@at AND (i.end_at IS NULL OR i.end_at>@at)";
  return db.prepare(`SELECT i.id,i.sensor_id,i.plot_id,i.start_at,i.end_at,p.name AS plot_name,
    e.id AS experiment_id,e.name AS experiment_name,es.site_id,b.name AS site_name
    FROM sensor_installations i JOIN plots p ON p.id=i.plot_id JOIN experiments e ON e.id=p.experiment_id
    LEFT JOIN experiment_sites es ON es.experiment_id=e.id LEFT JOIN sites b ON b.id=es.site_id
    WHERE (@site_id IS NULL OR es.site_id=@site_id) AND (@experiment_id IS NULL OR e.id=@experiment_id)
      AND (@plot_id IS NULL OR p.id=@plot_id) ${extra} ORDER BY i.start_at DESC,i.id DESC`)
    .all({ ...scope, at: now == null ? null : new Date(now).toISOString() });
}

export const scoped = q => !!(q.site_id || q.experiment_id || q.plot_id);

// Sensor alarms follow just that sensor. Only gateway-level alarms can be shared.
export function alarmScope(db, query, now) {
  if (!scoped(query)) return { sql: "", params: [] };
  const ids = installationsInScope(db, resolveScope(db, query), now).map(i => i.sensor_id);
  return {
    sql: `(sensor_id IN (SELECT value FROM json_each(?)) OR (sensor_id IS NULL AND
      gateway_id IN (SELECT gateway_id FROM sensors WHERE id IN (SELECT value FROM json_each(?)))))`,
    params: [JSON.stringify(ids), JSON.stringify(ids)],
  };
}
