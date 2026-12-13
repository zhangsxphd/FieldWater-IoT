import { saveMap } from "../src/field-map.js";

export function seedDemoMap(db) {
  if (!db.memory) throw Error("Demo layout requires an in-memory database");
  const pin = (sensor, point) => ({
    point,
    installation_id: db
      .prepare("SELECT id FROM sensor_installations WHERE sensor_id=?")
      .get("demo-" + sensor).id,
  });
  const items = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      const label = (row ? "B" : "A") + "0" + (col + 1);
      const x = col * 7,
        y = row * 13;
      const item = {
        key: label,
        label,
        kind: "rect",
        points: [
          [x, y],
          [x + 6, y + 10],
        ],
        pins: [],
        treatment: "示例小区",
      };
      if (col === 4) {
        item.kind = "polygon";
        item.points = [
          [x, y],
          [x + 7 - row * 2, y],
          [x + 5 - row * 2, y + 10],
          [x, y + 10],
        ];
      }
      if (label === "A03") {
        item.plot_id = "demo-field";
        item.pins = [pin("level", [15.5, 2]), pin("rain", [18.5, 8])];
      }
      if (label === "B01") {
        item.plot_id = "demo-inlet";
        item.pins = [pin("flow", [1.5, 15])];
      }
      items.push(item);
    }
  }
  function add(kind, label, ...points) {
    items.push({ kind, label, key: kind, points });
  }
  add("channel", "灌溉渠", [-3, -2], [-2, 11.5], [34, 11.5], [36, 10]);
  add("drain", "排水沟", [-3, 24.5], [33, 24.5], [36, 15]);
  add("road", "田间路", [-2, -1.5], [36, -1.5], [37, -0.5]);
  add("ridge", "田埂", [13.5, 0], [13.5, 10]);
  add("pump", "泵站", [-2, 11.5]);
  add("inlet", "进水口", [1.5, 12.4]);
  add("outlet", "排水口", [30, 24.5]);
  saveMap(db, "demo-irrigation", { mode: "metric", version: 0, items });
}
