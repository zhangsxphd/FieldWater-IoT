import {
  bounds,
  plots,
  ring,
  contains,
  validShape,
  overlaps,
} from "../../../backend/src/field-geometry.js";
export { bounds, ring, contains, paths, markers, area } from "../../../backend/src/field-geometry.js";

export const names = {
  rect: "矩形",
  polygon: "多边形",
  channel: "灌溉渠",
  drain: "排水沟",
  ridge: "田埂",
  road: "道路",
  inlet: "进水口",
  outlet: "出水口",
  pump: "泵站",
  station: "仪器安装点",
};
export const isPlot = (item) => plots.includes(item?.kind);
export const round = (n) => Math.round(n * 100) / 100;
export const key = () => crypto.randomUUID();
export const point = (p) => p.map(round);
export const sortedBox = ([x, y], [u, v]) => [
  [Math.min(x, u), Math.min(y, v)],
  [Math.max(x, u), Math.max(y, v)],
];
export const center = ({ x, y, w, h }) => [x + w / 2, y + h / 2];
export const nextLabel = (items, prefix = "A") => {
  const labels = new Set(items.map((p) => p.label));
  let i = 1;
  while (labels.has(prefix + String(i).padStart(2, "0"))) i++;
  return prefix + String(i).padStart(2, "0");
};
export function transform(item, fn) {
  const apply = (p) => point(fn(p));
  const result = { ...item, points: item.points.map(apply) };
  if (item.pins) result.pins = item.pins.map((pin) => ({ ...pin, point: apply(pin.point) }));
  return result;
}
export const move = (item, dx, dy) => transform(item, ([x, y]) => [x + dx, y + dy]);
export function resize(item, box) {
  const { x, y, w, h } = bounds(item.points);
  return transform(item, ([u, v]) => [box.x + ((u - x) * box.w) / w, box.y + ((v - y) * box.h) / h]);
}
export function check(item, items) {
  if (!validShape(item)) return "请检查尺寸和顶点。边不可自交，坐标精确到 0.01。";
  if (!isPlot(item)) return "";
  const poly = ring(item);
  if (item.pins.some((pin) => !contains(poly, pin.point))) return "仪器点位须在田块内，请先调整点位。";
  const other = items.find((p) => isPlot(p) && item.key !== p.key && overlaps(poly, ring(p)));
  return other ? "与 " + other.label + " 重叠，可贴边摆放。" : "";
}
// Match vertices and shared edges at the current zoom, then fall back to a grid.
export function snap(p, items, scale, enabled, offsets = [[0, 0]]) {
  if (!enabled) return point(p);
  const targets = items.flatMap((i) => i.points);
  return p.map((value, axis) => {
    let best = 7 / scale,
      result = value;
    for (const target of targets)
      for (const offset of offsets) {
        const v = target[axis] - offset[axis];
        if (Math.abs(v - value) < best) {
          best = Math.abs(v - value);
          result = v;
        }
      }
    if (best === 7 / scale) {
      const step = scale > 55 ? 0.1 : scale > 12 ? 0.5 : 1;
      result = Math.round(value / step) * step;
    }
    return round(result);
  });
}
export function arrayItems(items, { rows, cols, w, h, gap, prefix }) {
  const list = [];
  const box = items.length ? bounds(items.flatMap((i) => i.points)) : { x: 0, y: 0, h: 0 };
  const y0 = items.length ? box.y + box.h + Math.max(gap, 1) : 0;
  for (let i = 0; i < rows * cols; i++) {
    const x = box.x + (i % cols) * (w + gap),
      y = y0 + Math.floor(i / cols) * (h + gap);
    list.push({
      kind: "rect",
      key: key(),
      label: nextLabel([...items, ...list], prefix),
      points: [point([x, y]), point([x + w, y + h])],
      pins: [],
    });
  }
  return list;
}
export function copyPlot(item, items) {
  const { w } = bounds(item.points);
  const copy = {
    ...item,
    key: key(),
    label: nextLabel(items, item.label.replace(/\d+$/, "") || "A"),
    pins: [],
    plot_id: undefined,
  };
  const right = bounds(items.flatMap((p) => p.points));
  const { x } = bounds(item.points);
  for (let offset = w + 0.5; offset < right.x + right.w - x; offset += w + 0.5) {
    const target = move(copy, offset, 0);
    if (!check(target, items)) return target;
  }
  return move(copy, right.x + right.w - x + 0.5, 0);
}
export function history(state, action) {
  const { past, current, future } = state;
  switch (action.type) {
    case "reset":
      return { past: [], current: action.map, future: [] };
    case "undo":
      return !past.length
        ? state
        : { past: past.slice(0, -1), current: past.at(-1), future: [current, ...future] };
    case "redo":
      return !future.length
        ? state
        : { past: [...past, current], current: future[0], future: future.slice(1) };
    case "change":
      return { past: [...past.slice(-59), current], current: action.map, future: [] };
    default:
      throw Error("未知田块操作");
  }
}
