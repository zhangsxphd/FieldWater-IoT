import { displayReading } from "../labels.js";
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { Waves, Gauge, CloudRain, Radio, TriangleAlert, ArrowUpRight } from "lucide-react";
import { fmt, labels, query, types } from "../shared.jsx";

const icons = { water_level: Waves, electromagnetic_flow: Gauge, rainfall: CloudRain };

export function stationReading(station, frame, failed) {
  const { metrics, sensor_status, gateway_status } = station;
  const metric =
    metrics.find((m) => m.semantics === "instantaneous" && m.samples.length) ||
    metrics.find((m) => m.samples.length) ||
    metrics[0];
  const sampleAt = (m) =>
    frame
      ? m?.samples.findLast((s) => s.source === "demo" && s.measured_at === frame)
      : m?.samples.at(-1);
  const sample = sampleAt(metric);
  const total = metrics.find((m) => m !== metric && m.semantics === "cumulative");
  const warning = [];
  if (failed) warning.push("刷新中断");
  else if (frame) {
    if (!sample) warning.push("本时刻无读数");
  } else {
    if (gateway_status !== "online") warning.push("网关" + labels[gateway_status]);
    if (metric && metric.state !== "fresh") warning.push(labels[metric.state]);
    else if (sensor_status !== "fresh") warning.push(labels[sensor_status]);
  }
  return {
    ...station,
    metric,
    sample,
    total,
    totalSample: sampleAt(total),
    warning: warning.join(" · "),
    Icon: icons[station.type] || Radio,
    flowing:
      !warning.length &&
      station.type === "electromagnetic_flow" &&
      sample?.semantics === "instantaneous" &&
      sample.value > 0,
  };
}

// Points follow actual collection times. Only the authored demo has a known ten-minute cadence.
function Trace({ metric, sample, demo }) {
  const rows = metric.samples;
  if (rows.length < 2) return null;
  const start = Date.parse(rows[0].measured_at),
    span = Date.parse(rows.at(-1).measured_at) - start;
  if (!span) return null;
  const values = rows.map((r) => r.value),
    lo = Math.min(...values),
    hi = Math.max(...values);
  const points = rows.map((r) => ({
    ...r,
    x: 5 + (110 * (Date.parse(r.measured_at) - start)) / span,
    y: hi === lo ? 22 : 38 - (32 * (r.value - lo)) / (hi - lo),
  }));
  return (
    <svg
      viewBox="0 0 120 46"
      className="field-trace"
      role="img"
      aria-label={metric.measurement_code + " · 最近 " + points.length + " 次有效采集"}
    >
      <path d="M4 42H116" stroke="#dde6e1" />
      {points.map((p, i) => {
        const prev = points[i - 1];
        const line =
          demo &&
          prev &&
          p.source === "demo" &&
          prev.source === "demo" &&
          Date.parse(p.measured_at) - Date.parse(prev.measured_at) <= 600000;
        return (
          <g key={p.raw_id} opacity={sample && p.measured_at > sample.measured_at ? 0.25 : 1}>
            {line && (
              <line x1={prev.x} y1={prev.y} x2={p.x} y2={p.y} stroke="currentColor" strokeWidth="1.8" />
            )}
            <circle cx={p.x} cy={p.y} r={p.raw_id === sample?.raw_id ? 3.6 : 1.65} fill="currentColor">
              <title>
                {fmt(p.measured_at)} · {displayReading(metric,p.value)} {metric.unit}
              </title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}

export function stationLink(r, experiment) {
  if (!r.sample) return "/devices/" + encodeURIComponent(r.sensor_id);
  return (
    "/monitor?" +
    query({
      sensor_id: r.sensor_id,
      measurement_code: r.metric.measurement_code,
      unit: r.metric.unit,
      experiment_id: experiment,
      plot_id: r.type === "rainfall" ? null : r.plot_id,
      time_basis: "measured_at",
    })
  );
}

export function SharedRain({ gauges, demo, experiment }) {
  const [choice, setChoice] = useState("");
  const r = gauges.find((g) => g.sensor_id === choice) || gauges[0];
  if (!r)
    return (
      <div className="site-rain">
        <strong><CloudRain size={18} />全场雨量</strong>
        <span className="station-number">—</span>
        <span>{experiment ? "未关联雨量计" : "待接入"}</span>
        {experiment && <Link to={"/research?"+query({experiment_id:experiment,tab:"instruments"})}>分配仪器 →</Link>}
      </div>
    );
  const { metric, sample, warning } = r;
  return (
    <article className="site-rain rainfall" data-station={r.sensor_id}>
      <strong title={r.name + " · 安装位置 " + r.plot_label}>
        <CloudRain size={19} />
        全场雨量
      </strong>
      {gauges.length > 1 && (
        <select
          aria-label="全场参考雨量计"
          value={r.sensor_id}
          onChange={(e) => setChoice(e.target.value)}
        >
          {gauges.map((g) => (
            <option value={g.sensor_id} key={g.sensor_id}>
              {g.name} · {g.device_code ?? g.sensor_id}
            </option>
          ))}
        </select>
      )}
      <span className="station-number">
        {warning && sample && <span className="station-prior">上次有效</span>}
        {displayReading(metric,sample?.value)} <small>{metric?.unit}</small>
      </span>
      {metric && <Trace metric={metric} sample={sample} demo={demo} />}
      {warning && (
        <span className="station-warning">
          <TriangleAlert size={13} />
          {warning}
        </span>
      )}
      {sample && (
        <Link
          className="rain-time"
          title={r.name + " · 查看原始报文"}
          to={"/diagnostics?raw_id=" + sample.raw_id}
        >
          <time dateTime={sample.measured_at}>{fmt(sample.measured_at)}</time>
        </Link>
      )}
      <Link
        className="rain-link"
        to={stationLink(r, experiment)}
        aria-label={sample ? "查看指标趋势 →" : "查看仪器"}
      >
        {sample ? "趋势" : "仪器"}
        <ArrowUpRight size={14} />
      </Link>
    </article>
  );
}

export function StationRow({ reading: r, selected, onSelect, demo, frame, experiment }) {
  const { metric, sample, total, totalSample, Icon, warning, plot_label, name } = r;
  return (
    <article className={"station-row " + r.type} data-active={selected} data-station={r.sensor_id}>
      <button
        className="station-focus"
        onClick={onSelect}
        aria-pressed={selected}
        aria-label={
          "定位 " +
          plot_label +
          " " +
          name +
          " " +
          (sample ? displayReading(metric,sample.value) + " " + metric.unit : "无读数") +
          " " +
          warning
        }
      >
        <span className="station-heading">
          <Icon size={18} />
          <strong>{metric?.measurement_code || types[r.type]}</strong>
          <span>
            {plot_label}
            {!r.point && " · 未标点"}
          </span>
        </span>
        <span className="station-measure">
          <span className="station-number">
            {warning && sample && <span className="station-prior">上次有效</span>}
            {displayReading(metric,sample?.value)} <small>{metric?.unit}</small>
          </span>
          {metric && <Trace metric={metric} sample={sample} demo={demo} />}
        </span>
        {warning && (
          <span className="station-warning">
            <TriangleAlert size={14} />
            {warning}
          </span>
        )}
        {totalSample && (
          <span className="station-extra">
            {total.measurement_code} {displayReading(total,totalSample.value)} {total.unit}
            {!frame && total.state !== "fresh" && " · " + labels[total.state]}
          </span>
        )}
      </button>
      <div className="station-meta">
        <span title={name + " · " + fmt(sample?.measured_at)}>
          {sample ? (
            <Link to={"/diagnostics?raw_id=" + sample.raw_id}>
              <time dateTime={sample.measured_at}>{fmt(sample.measured_at)}</time>
            </Link>
          ) : (
            name
          )}
        </span>
        <Link to={stationLink(r, experiment)} aria-label={sample ? "查看指标趋势 →" : "查看仪器"}>
          {sample ? "趋势" : "仪器"}
          <ArrowUpRight size={14} />
        </Link>
      </div>
    </article>
  );
}

// Badges stay anchored in screen pixels while the plan pans and zooms.
export function StationPins({ view, rows, active, select, moving }) {
  const { tx, ty, scale, W, H } = view;
  const points = rows
    .filter((r) => r.point)
    .map((r) => ({ ...r, x: tx + r.point[0] * scale, y: ty + r.point[1] * scale }))
    .filter((p) => p.x >= 0 && p.y >= 0 && p.x <= W && p.y <= H);
  const occupied = points.map((p) => [p.x - 14, p.x + 14, p.y]);
  return points.map((r) => {
    const { Icon, warning, x, y, sample, metric } = r;
    const current = active === r.installation_id;
    const text = sample ? displayReading(metric,sample.value) + " " + metric.unit : "—";
    const width = (warning ? 106 : 22) + text.length * 8;
    const side = [1, -1].find((sign) => {
      const left = sign === 1 ? x + 15 : x - 15 - width;
      return (
        W > 475 &&
        left > 0 &&
        left + width < W &&
        !occupied.some(([a, b, cy]) => Math.abs(y - cy) < 34 && left < b && left + width > a)
      );
    });
    if (side)
      occupied.push([side === 1 ? x + 15 : x - 15 - width, side === 1 ? x + 15 + width : x - 15, y]);
    const label =
      r.plot_label +
      " " +
      r.name +
      " · " +
      (warning ? warning + " · " : "") +
      (sample && warning ? "上次有效 " : "") +
      text;
    return (
      <button
        className={"station-pin " + r.type}
        key={r.installation_id}
        style={{ left: x, top: y }}
        onClick={() => select(r)}
        aria-label={label}
        title={label}
        data-selected={current}
        data-warning={!!warning}
        data-pulse={moving && !!sample && !warning && (r.type === "water_level" || r.flowing)}
      >
        <span className="station-dot">
          <Icon />
          {moving && sample && !warning && <i key={sample.raw_id} />}
        </span>
        {side && (
          <span className="station-label" data-left={side === -1}>
            {warning && <TriangleAlert size={13} />}
            {warning && sample ? "上次有效 " : ""}
            {text}
          </span>
        )}
      </button>
    );
  });
}
