import React, { useState, useRef, useLayoutEffect, useEffect } from "react";
import { Plus, Minus, Scan, Check, Undo2, X } from "lucide-react";
import {
  bounds,
  point,
  snap,
  markers,
  isPlot,
  ring,
  move,
  resize,
  sortedBox,
  check,
  contains,
  names,
  round,
} from "./model.js";
import { Feature, Grips, Patterns } from "./Features.jsx";

const nice = (n) => {
  const power = 10 ** Math.floor(Math.log10(n));
  return power * (n / power >= 5 ? 5 : n / power >= 2 ? 2 : 1);
};
function frame(items, W, H) {
  const { x, y, w, h } = items.length
    ? bounds(items.flatMap((p) => p.points))
    : { x: 0, y: 0, w: 35, h: 24 };
  return {
    cx: x + w / 2,
    cy: y + h / 2,
    scale: Math.min((W - 78) / Math.max(1, w), (H - 95) / Math.max(1, h), 150),
  };
}
function preview(d, p, items, scale, enabled) {
  const { item, action, index, start } = d;
  const rest = items.filter((t) => t.key !== item.key);
  if (action === "pin")
    return {
      ...item,
      pins: item.pins.map((pin, i) => (i === index ? { ...pin, point: point(p) } : pin)),
    };
  if (action === "move") {
    const [dx, dy] = snap([p[0] - start[0], p[1] - start[1]], rest, scale, enabled, item.points);
    return move(item, dx, dy);
  }
  const target = snap(p, rest, scale, enabled);
  if (action === "new") return { ...item, points: sortedBox(start, target) };
  if (item.kind === "rect") {
    const opposite = ring(item)[(index + 2) % 4];
    return resize(item, bounds([opposite, target]));
  }
  return { ...item, points: item.points.map((q, i) => (index === i ? target : q)) };
}

export default function Canvas({
  items,
  selected,
  select,
  tool,
  editing,
  snapping,
  mode,
  fitId,
  change,
  add,
  notify,
  choose,
  placePin,
  pinNames,
  pinType,
  vertices,
  setVertices,
  insert,
  overlay,
}) {
  const svg = useRef(null),
    drag = useRef(null);
  const [[W, H], setSize] = useState([800, 540]);
  const [camera, setCamera] = useState(null),
    [ghost, setGhost] = useState(null),
    [cursor, setCursor] = useState(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 100 && height > 100) setSize([width, height]);
    });
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setCamera(null);
  }, [fitId]);
  useEffect(() => {
    drag.current = null;
    setGhost(null);
    setCursor(null);
  }, [tool, editing]);
  const view = camera || frame(items, W, H);
  const { cx, cy, scale } = view;
  const tx = W / 2 - cx * scale,
    ty = H / 2 - cy * scale;
  const step = nice(54 / scale),
    unit = mode === "metric" ? "m" : "格";
  const drawing = editing && tool !== "select";
  const displayed = ghost && ghost.key === selected?.key ? ghost : selected;
  const warning = ghost ? check(ghost, items) : "";
  const position = (e) => {
    const r = svg.current.getBoundingClientRect();
    return [(e.clientX - r.left - tx) / scale, (e.clientY - r.top - ty) / scale];
  };
  function zoom(ratio, at = [cx, cy]) {
    const s = Math.max(0.002, Math.min(600, scale * ratio));
    setCamera({
      scale: s,
      cx: at[0] + ((cx - at[0]) * scale) / s,
      cy: at[1] + ((cy - at[1]) * scale) / s,
    });
  }
  function start(e, item, action, index) {
    if (e.button !== 0 || !e.isPrimary) return;
    if (drawing && item) return;
    if (e.pointerType === "mouse") e.preventDefault();
    e.stopPropagation();
    const p = position(e);
    const pt = snap(p, items, scale, snapping && !e.altKey);
    if (drawing) {
      if (tool === "pin") {
        if (!contains(ring(selected), point(p))) return notify("请在所选田块内放置仪器。");
        placePin(point(p));
        return;
      }
      if (markers.includes(tool)) {
        add(tool, [pt]);
        return;
      }
      if (tool !== "rect") {
        if (
          vertices.length > 2 &&
          tool === "polygon" &&
          Math.hypot(p[0] - vertices[0][0], p[1] - vertices[0][1]) * scale < 11
        ) {
          finish();
          return;
        }
        if (vertices.length >= 64) return notify("最多 64 个顶点，请完成绘制。");
        if (String(vertices.at(-1)) !== String(pt)) setVertices([...vertices, pt]);
        return;
      }
      action = "new";
      item = { kind: "rect", key: "", pins: [], points: [pt, pt] };
    } else if (item) select(item);
    if (!editing) action = "pan";
    if (item) e.currentTarget.focus({ preventScroll: true });
    setCamera(view);
    svg.current.setPointerCapture(e.pointerId);
    drag.current = {
      action,
      item,
      index,
      start: action === "new" ? pt : p,
      ox: e.clientX,
      oy: e.clientY,
      view,
      id: e.pointerId,
    };
  }
  function update(e) {
    const d = drag.current;
    if (!d) {
      if (drawing && vertices.length) setCursor(snap(position(e), items, scale, snapping && !e.altKey));
      return;
    }
    if (d.id !== e.pointerId) return;
    const dx = e.clientX - d.ox,
      dy = e.clientY - d.oy;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.action === "pan") {
      setCamera({ ...d.view, cx: d.view.cx - dx / scale, cy: d.view.cy - dy / scale });
      return;
    }
    const next = preview(d, position(e), items, scale, snapping && !e.altKey);
    setGhost(next);
    return next;
  }
  function release(e) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const next = update(e);
    drag.current = null;
    setGhost(null);
    if (d.action === "new") {
      const [x, y] = d.start;
      add("rect", next?.points || [d.start, point([x + 5, y + 8])]);
    } else if (next) change(next);
    else if (!d.item && !d.moved) select(null);
  }
  function finish() {
    add(tool, vertices);
  }
  const order = (i) => (isPlot(i) ? 0 : markers.includes(i.kind) ? 2 : 1);
  return (
    <div className={"fm-canvas " + (drawing ? "drawing" : editing ? "editing" : "")}>
      <svg
        ref={svg}
        className="fm-paper"
        aria-label="田块平面图"
        onPointerDown={(e) => start(e, null, "pan")}
        onPointerMove={update}
        onPointerUp={release}
        onPointerCancel={() => {
          drag.current = null;
          setGhost(null);
        }}
        onDoubleClick={() => {
          if (vertices.length >= (tool === "polygon" ? 3 : 2)) finish();
        }}
      >
        <Patterns scale={scale} step={step} />
        <g transform={"translate(" + tx + " " + ty + ") scale(" + scale + ")"}>
          <rect
            x={-tx / scale}
            y={-ty / scale}
            width={W / scale}
            height={H / scale}
            fill="url(#map-grid)"
          />
          {[...items]
            .sort((a, b) => order(a) - order(b))
            .map((t) => (
              <Feature
                key={t.key}
                item={ghost?.key === t.key ? ghost : t}
                scale={scale}
                selected={t.key === selected?.key}
                invalid={!!warning && ghost?.key === t.key}
                onStart={start}
                onSelect={(i) => !drawing && select(i)}
                pinNames={pinNames}
                pinType={pinType}
              />
            ))}
          {editing && displayed && !drawing && (
            <Grips item={displayed} scale={scale} onStart={start} onInsert={insert} />
          )}
          {ghost?.key === "" && (
            <polygon
              fill="#62ad7850"
              stroke={warning ? "#c44928" : "#11654e"}
              strokeWidth={2 / scale}
              points={ring(ghost).join(" ")}
            />
          )}
          {vertices.length > 0 && (
            <g pointerEvents="none">
              <polyline
                points={[...vertices, ...(cursor ? [cursor] : [])].join(" ")}
                stroke="#126854"
                strokeWidth={2 / scale}
                fill={tool === "polygon" ? "#67a45055" : "none"}
              />
              {vertices.map(([x, y], i) => (
                <circle
                  key={i}
                  cx={x}
                  cy={y}
                  r={(i === 0 ? 6 : 4) / scale}
                  fill="white"
                  stroke="#126854"
                  strokeWidth={2 / scale}
                />
              ))}
            </g>
          )}
        </g>
      </svg>
      {overlay?.({ tx, ty, scale, W, H })}
      {!items.length && !drawing && (
        <div className="fm-blank">
          {editing ? "选择矩形、多边形或批量阵列开始绘制" : "尚未绘制田块，点击「编辑田块」开始"}
        </div>
      )}
      <div className="fm-zoom">
        <button aria-label="放大" onClick={() => zoom(1.4)}>
          <Plus />
        </button>
        <button aria-label="缩小" onClick={() => zoom(1 / 1.4)}>
          <Minus />
        </button>
        <button aria-label="显示全图" title="显示全图" onClick={() => setCamera(null)}>
          <Scan />
        </button>
      </div>
      <div className="fm-scale">
        <span style={{ width: nice(110 / scale) * scale }} />
        {Number(nice(110 / scale).toPrecision(4))} {unit}
      </div>
      {drawing && (
        <div className="fm-drawing-controls">
          <span>
            {tool === "pin"
              ? "点一下安装位置"
              : tool === "rect"
                ? "拖出矩形"
                : markers.includes(tool)
                  ? "放置" + names[tool]
                  : "逐点绘制" + names[tool]}
          </span>
          {vertices.length > 0 && (
            <>
              <button aria-label="撤回顶点" onClick={() => setVertices(vertices.slice(0, -1))}>
                <Undo2 />
              </button>
              <button disabled={vertices.length < (tool === "polygon" ? 3 : 2)} onClick={finish}>
                <Check />
                完成
              </button>
            </>
          )}
          <button aria-label="取消绘制" onClick={() => choose("select")}>
            <X />
          </button>
        </div>
      )}
      {ghost && (
        <span className="fm-ghost">
          {warning ||
            (isPlot(ghost)
              ? round(bounds(ghost.points).w) + " × " + round(bounds(ghost.points).h) + " " + unit
              : ghost.label)}
        </span>
      )}
    </div>
  );
}
