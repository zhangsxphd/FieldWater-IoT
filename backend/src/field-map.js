import { randomUUID } from "node:crypto";
import { id, text, fail } from "./validation.js";
import {
  objectBody,
  positiveId,
  createPlot,
  createInstallation,
} from "./research.js";
import { recordAudit } from "./audit.js";
import {
  plots,
  validShape,
  ring,
  validPoint,
  contains,
  overlaps,
} from "./field-geometry.js";

export function readMap(db, experiment) {
  if (!db.prepare("SELECT 1 FROM experiments WHERE id=?").get(experiment))
    fail("试验不存在", 404);
  const row = db
    .prepare("SELECT version,content FROM field_maps WHERE experiment_id=?")
    .get(experiment);
  return row
    ? { ...JSON.parse(row.content), version: row.version }
    : { version: 0, mode: "plan", items: [] };
}

export function saveMap(db, experiment, input) {
  const { mode, version, items } = objectBody(input);
  if (
    !["plan", "metric"].includes(mode) ||
    !Array.isArray(items) ||
    items.length > 200
  )
    fail("比例模式不正确或图元超过 200 个");
  return db
    .transaction(() => {
      const before = readMap(db, experiment);
      if (version !== before.version)
        fail("田块图已更新，请重新加载后再编辑，未覆盖其他人的修改", 409);
      const keys = new Set(),
        labels = new Set(),
        linked = new Set(),
        pins = new Set(),
        polygons = [];
      const content = items.map((value) => {
        const b = objectBody(value);
        const key = id(b.key, "图元编号"),
          label = text(b.label, "图上名称", true);
        if (label.length > 40 || keys.has(key))
          fail("图上名称限 40 字，图元编号不可重复");
        keys.add(key);
        if (!validShape(b))
          fail(label + " 的形状无效，请检查顶点、交叉边和尺寸");
        const item = { key, label, kind: b.kind, points: b.points };
        if (!plots.includes(item.kind)) {
          if (b.plot_id || b.pins?.length) fail("设施不能绑定小区或安装记录");
          return item;
        }
        if (labels.has(label)) fail("田块编号重复：" + label);
        labels.add(label);
        const poly = ring(item);
        const other = polygons.find((p) => overlaps(p.poly, poly));
        if (other) fail(label + " 与 " + other.label + " 重叠，请移开后保存");
        polygons.push({ label, poly });
        if (b.plot_id !== undefined) {
          item.plot_id = id(b.plot_id, "小区编号");
          if (
            !db
              .prepare("SELECT 1 FROM plots WHERE id=? AND experiment_id=?")
              .get(item.plot_id, experiment)
          )
            fail("仅可关联当前试验的小区");
        } else {
          // Editable display numbers can recur in different experiments. Never use them as foreign keys.
          item.plot_id = createPlot(db, {
            id: "field-" + randomUUID(),
            name: label,
            experiment_id: experiment,
            treatment: b.treatment,
          }).id;
        }
        if (linked.has(item.plot_id)) fail("同一小区不能在图中重复放置");
        linked.add(item.plot_id);
        if (!Array.isArray(b.pins) || b.pins.length > 32)
          fail("请检查仪器点位，单个田块最多 32 个");
        item.pins = b.pins.map((value) => {
          const pin = objectBody(value);
          if (!validPoint(pin.point) || !contains(poly, pin.point))
            fail(label + " 的仪器点位超出田块");
          let installation_id;
          if (pin.installation_id !== undefined) {
            installation_id = positiveId(pin.installation_id);
            if (
              !db
                .prepare(
                  "SELECT 1 FROM sensor_installations WHERE id=? AND plot_id=?",
                )
                .get(installation_id, item.plot_id)
            )
              fail("安装记录不属于这个小区");
          } else {
            installation_id = createInstallation(db, {
              plot_id: item.plot_id,
              sensor_id: pin.sensor_id,
              start_at: pin.start_at,
            }).id;
          }
          if (pins.has(installation_id)) fail("同一安装记录只能标记一次");
          pins.add(installation_id);
          return { point: pin.point, installation_id };
        });
        return item;
      });
      const after = { version: before.version + 1, mode, items: content };
      if (Buffer.byteLength(JSON.stringify(after)) > 65536)
        fail("田块图超过 64 KiB，请精简图元后再保存", 413);
      db.prepare(
        `INSERT INTO field_maps(experiment_id,version,content) VALUES (?,?,?)
      ON CONFLICT(experiment_id) DO UPDATE SET version=excluded.version, content=excluded.content`,
      ).run(
        experiment,
        after.version,
        JSON.stringify({ mode, items: content }),
      );
      recordAudit(db, {
        action: "save",
        entityType: "field_map",
        entityId: experiment,
        before,
        after,
        source: "/api/experiments/:id/map",
      });
      return after;
    })
    .immediate();
}
