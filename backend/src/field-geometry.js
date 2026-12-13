// Shared with the editor. Coordinates are local drawing units or metres, never lat/lon.
export const plots = ["rect", "polygon"];
export const paths = ["channel", "drain", "ridge", "road"];
export const markers = ["pump", "inlet", "outlet", "station"];
export function ring({ kind, points }) {
  if (kind !== "rect") return points;
  const [[x, y], [u, v]] = points;
  return [
    [x, y],
    [u, y],
    [u, v],
    [x, v],
  ];
}
export function bounds(points) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function area(poly) {
  return (
    Math.abs(
      poly.reduce((sum, [x, y], i) => {
        const [u, v] = poly[(i + 1) % poly.length];
        return sum + x * v - u * y;
      }, 0),
    ) / 2
  );
}
const edges = (poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
const cross = ([a, b], [c, d], [x, y]) => (c - a) * (y - b) - (d - b) * (x - a);
const on = (a, b, p) =>
  Math.abs(cross(a, b, p)) < 1e-7 &&
  p.every((v, i) => v >= Math.min(a[i], b[i]) && v <= Math.max(a[i], b[i]));
const cuts = (a, b, c, d) =>
  cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
function spans(poly, y) {
  const xs = [];
  for (const [[a, b], [c, d]] of edges(poly)) {
    if (b > y !== d > y) xs.push(a + ((c - a) * (y - b)) / (d - b));
  }
  return xs.sort((a, b) => a - b);
}
export function contains(poly, [x, y]) {
  return (
    edges(poly).some(([a, b]) => on(a, b, [x, y])) ||
    spans(poly, y).filter((u) => u > x).length % 2 === 1
  );
}
export function validPoint(p) {
  return (
    Array.isArray(p) &&
    p.length === 2 &&
    p.every(
      (v) =>
        Number.isFinite(v) &&
        Math.abs(v) <= 100000 &&
        Math.abs(v * 100 - Math.round(v * 100)) < 1e-6,
    )
  );
}
const fixed = (poly) => poly.map((p) => p.map((v) => Math.round(v * 100)));
export function validShape({ kind, points }) {
  if (
    !Array.isArray(points) ||
    !points.length ||
    points.length > 64 ||
    !points.every(validPoint)
  )
    return false;
  if (markers.includes(kind)) return points.length === 1;
  if (paths.includes(kind))
    return (
      points.length >= 2 &&
      points.every((p, i) => !i || String(p) !== String(points[i - 1]))
    );
  if (kind === "rect")
    return points.length === 2 && points[0].every((v, i) => v < points[1][i]);
  if (kind !== "polygon" || points.length < 3) return false;
  const poly = fixed(points),
    segments = edges(poly);
  if (!area(poly) || new Set(poly.map(String)).size !== poly.length)
    return false;
  return !segments.some(
    ([a, b]) =>
      poly.some((p) => p !== a && p !== b && on(a, b, p)) ||
      segments.some(([c, d]) => cuts(a, b, c, d)),
  );
}
// Touching borders are legal. Test proper crossings first, then open horizontal
// intervals between vertex heights for containment or coincident edges.
export function overlaps(one, two) {
  const a = fixed(one),
    b = fixed(two),
    A = bounds(a),
    B = bounds(b);
  if (
    A.x + A.w <= B.x ||
    B.x + B.w <= A.x ||
    A.y + A.h <= B.y ||
    B.y + B.h <= A.y
  )
    return false;
  const second = edges(b);
  if (edges(a).some(([p, q]) => second.some(([u, v]) => cuts(p, q, u, v))))
    return true;
  const levels = [...new Set([...a, ...b].map((p) => p[1]))].sort(
    (x, y) => x - y,
  );
  for (let n = 1; n < levels.length; n++) {
    const y = (levels[n - 1] + levels[n]) / 2,
      xs = spans(a, y),
      ys = spans(b, y);
    for (let i = 0; i < xs.length; i += 2)
      for (let j = 0; j < ys.length; j += 2)
        if (Math.min(xs[i + 1], ys[j + 1]) - Math.max(xs[i], ys[j]) > 1e-7)
          return true;
  }
  return false;
}
