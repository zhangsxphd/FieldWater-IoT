import { fieldLayout } from "../src/field-layout.js";
import { saveMap } from "../src/field-map.js";

export function seedDemoMap(db) {
  if (!db.memory) throw Error("Demo layout requires an in-memory database");
  const pin = (sensor, point) => ({
    point,
    installation_id: db
      .prepare("SELECT id FROM sensor_installations WHERE sensor_id=?")
      .get("demo-" + sensor).id,
  });
  const items = fieldLayout();
  for (const item of items) {
    if (!item.pins) continue;
    item.treatment = "示例小区";
    if (item.label === "A03") {
      item.plot_id = "demo-field";
      item.pins = [pin("level", [15.5, 2]), pin("rain", [18.5, 8])];
    }
    if (item.label === "B01") {
      item.plot_id = "demo-inlet";
      item.pins = [pin("flow", [1.5, 15])];
    }
  }
  saveMap(db, "demo-irrigation", { mode: "metric", version: 0, items });
}
