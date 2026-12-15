import { listSites, createSite, assignSite } from "./scope.js";
import { readMap, saveMap, saveSite } from "./field-map.js";
import { createExperiment, listExperiments, createPlot, listPlots,
  assignInstruments, createInstallation, listInstallations, closeInstallation } from "./research.js";
import { listAlarms, acknowledgeAlarm, addAlarmNote } from "./alarms.js";
import { listAudit } from "./audit.js";

export function registerOperationsRoutes(app, db, now = Date.now) {
  app.get("/api/sites", async () => listSites(db));
  app.post("/api/sites", async (req, reply) => reply.code(201).send(createSite(db, req.body)));
  app.post("/api/experiments/:id/site", async req => assignSite(db, req.params.id, req.body?.site_id));
  app.get("/api/scope", async () => db.transaction(() => ({
    sites: listSites(db), experiments: listExperiments(db), plots: listPlots(db),
  }))());
  app.get("/api/experiments", async req => listExperiments(db, req.query));
  app.post("/api/experiments", async (req, reply) => reply.code(201).send(createExperiment(db, req.body)));
  app.get("/api/experiments/:id/map", async req => readMap(db, req.params.id));
  app.put("/api/experiments/:id/map", async req => saveMap(db, req.params.id, req.body));
  app.put("/api/experiments/:id/map/site", async req => saveSite(db, req.params.id, req.body));
  app.get("/api/plots", async (req) => listPlots(db, req.query));
  app.post("/api/plots", async (req, reply) => reply.code(201).send(createPlot(db, req.body)));
  app.post("/api/experiments/:id/assignments", async (req, reply) =>
    reply.code(201).send(assignInstruments(db, req.params.id, req.body)));
  app.get("/api/installations", async (req) => listInstallations(db, req.query));
  app.post("/api/installations", async (req, reply) => reply.code(201).send(createInstallation(db, req.body)));
  app.post("/api/installations/:id/close", async (req) => closeInstallation(db, req.params.id, req.body));
  app.get("/api/alarms", async (req) => listAlarms(db, req.query, now()));
  app.post("/api/alarms/:id/ack", async (req) => acknowledgeAlarm(db, req.params.id, req.body, now()));
  app.post("/api/alarms/:id/notes", async (req) => addAlarmNote(db, req.params.id, req.body, now()));
  app.get("/api/audit", async (req) => listAudit(db, req.query));
}
