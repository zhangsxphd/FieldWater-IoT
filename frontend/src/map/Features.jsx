import React from "react";
import { CloudRain, Gauge, Radio, Waves, CornerDownRight, CornerUpRight, Building2 } from "lucide-react";
import { ring, bounds, center, contains, paths, markers, isPlot } from "./model.js";

const inks = { channel: "#187d92", drain: "#529fad", ridge: "#887248", road: "#c9aa78" };
const icons = { station: Radio, inlet: CornerDownRight, outlet: CornerUpRight, pump: Building2 };
const colors = ["#c3d59c", "#cfda9a", "#b3ce98", "#e2d699", "#bad2ac"];
const points = (pts) => pts.map((p) => p.join(",")).join(" ");
export function Patterns({ step, scale }) {
  return (
    <defs>
      <pattern id="map-grid" width={step} height={step} patternUnits="userSpaceOnUse">
        <path
          d={"M 0 " + step + " V 0 H " + step}
          stroke="#788967"
          opacity=".23"
          strokeWidth={1.3 / scale}
          fill="none"
        />
      </pattern>
      <pattern
        id="planting"
        width={6 / scale}
        height={6 / scale}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(18)"
      >
        <path d={"M 0 0 v " + 6 / scale} stroke="#516333" strokeWidth={1.5 / scale} opacity=".32" />
        <path
          d={"M " + 2 / scale + " 0 v " + 6 / scale}
          stroke="#fffce8"
          strokeWidth={1 / scale}
          opacity=".44"
        />
      </pattern>
    </defs>
  );
}
// Keep labels and hit targets readable as the drawing scale changes.
export function Feature({ item, selected, invalid, scale, onStart, onSelect, pinNames, pinType }) {
  const { kind, key, label } = item;
  const outline = ring(item),
    box = bounds(outline);
  let [x, y] = center(box);
  if (isPlot(item) && !contains(outline, [x, y])) [x, y] = outline[0];
  const active = invalid ? "#b34324" : "#11654e";
  const Icon = icons[kind] || Radio;
  const pos = ([a, b]) => "translate(" + a + " " + b + ") scale(" + 1 / scale + ")";
  const fill = colors[Array.from(label).reduce((n, c) => n + c.charCodeAt(0), 0) % colors.length];
  const fs = Math.max(10, Math.min(17, (box.w * scale) / Math.max(3, label.length)));
  const path = paths.includes(kind);
  return (
    <g
      role="button"
      tabIndex="0"
      aria-label={label}
      data-feature={key}
      data-kind={kind}
      onPointerDown={(e) => onStart(e, item, "move")}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(item);
        }
      }}
    >
      <title>{label}</title>
      {path ? (
        <g fill="none" strokeLinejoin="round" strokeLinecap="round">
          <polyline
            points={points(outline)}
            fill="none"
            stroke="transparent"
            strokeWidth={18 / scale}
            pointerEvents="stroke"
          />
          <polyline
            points={points(outline)}
            stroke={selected ? active : inks[kind]}
            strokeWidth={(kind === "ridge" ? 4 : kind === "drain" ? 6 : 10) / scale}
          />
          <polyline
            points={points(outline)}
            stroke={kind === "road" ? "#fff3d4" : "#d4efea"}
            strokeWidth={(kind === "channel" ? 5 : 1.8) / scale}
            strokeDasharray={kind === "channel" ? "none" : 6 / scale + " " + 4 / scale}
          />
        </g>
      ) : markers.includes(kind) ? (
        <g transform={pos([x, y])}>
          <circle r="13" fill={selected ? active : "#fffdf4"} stroke={active} strokeWidth="2" />
          <Icon x={-8} y={-8} size={16} color={selected ? "white" : active} />
        </g>
      ) : (
        <>
          <polygon
            points={points(outline)}
            fill={selected ? "#bedb70" : fill}
            stroke={selected ? active : "#768856"}
            strokeWidth={(selected ? 3.5 : 1.4) / scale}
            strokeLinejoin="round"
          />
          <polygon points={points(outline)} fill="url(#planting)" pointerEvents="none" />
          {(box.w * scale > 28 || selected) && (
            <g transform={pos([x, y])} pointerEvents="none">
              <text className="fm-plot-text" fontSize={fs} fill={selected ? "#063c2d" : "#30462b"}>
                {label.length > 10 ? label.slice(0, 9) + "…" : label}
              </text>
              {selected && <path d="M-12 14H12" stroke={active} strokeWidth="2" />}
            </g>
          )}
          {item.pins.map((pin, i) => {
            const Mark =
              { water_level: Waves, rainfall: CloudRain, electromagnetic_flow: Gauge }[pinType(pin)] ||
              Radio;
            return (
              <g
                key={i}
                data-pin={i}
                aria-label={pinNames(pin)}
                transform={pos(pin.point)}
                onPointerDown={(e) => onStart(e, item, "pin", i)}
              >
                <title>{pinNames(pin)}</title>
                <circle r="10.5" fill="#f8fff7" stroke="#134f49" strokeWidth="1.6" />
                <Mark x={-7} y={-7} size={14} color="#134f49" />
              </g>
            );
          })}
        </>
      )}
    </g>
  );
}
export function Grips({ item, scale, onStart, onInsert }) {
  if (markers.includes(item.kind)) return null;
  const shape = ring(item);
  return shape.map(([x, y], i) => {
    const next = shape[(i + 1) % shape.length],
      dx = next[0] - x,
      dy = next[1] - y;
    const extra =
      item.kind !== "rect" && (isPlot(item) || i + 1 < shape.length) && Math.hypot(dx, dy) * scale > 44;
    return (
      <g key={i}>
        {extra && (
          <g
            transform={"translate(" + (x + dx / 2) + " " + (y + dy / 2) + ") scale(" + 1 / scale + ")"}
            className="fm-insert"
            onPointerDown={(e) => {
              e.stopPropagation();
              onInsert(i, [x + dx / 2, y + dy / 2]);
            }}
          >
            <circle r={7} fill="white" stroke="#376e57" />
            <path d="M-3 0h6 M0 -3v6" stroke="#376e57" />
          </g>
        )}
        <g
          className="fm-grip"
          transform={"translate(" + x + " " + y + ") scale(" + 1 / scale + ")"}
          data-vertex={i}
          style={{ cursor: item.kind === "rect" ? (i % 2 ? "nesw-resize" : "nwse-resize") : "move" }}
          onPointerDown={(e) => onStart(e, item, "vertex", i)}
        >
          <rect x="-11" y="-11" width="22" height="22" fill="transparent" />
          <rect
            x="-5"
            y="-5"
            width="10"
            height="10"
            rx="2"
            fill="white"
            stroke="#125743"
            strokeWidth="2"
          />
        </g>
      </g>
    );
  });
}
