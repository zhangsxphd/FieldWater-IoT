import { displayReading } from "../labels.js";
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, MapPin, Search } from "lucide-react";
import { fmt } from "../shared.jsx";
import { stationLink } from "./FieldReadings.jsx";

export function PlotPicker({ plots, plot, onPick, children }) {
  const i = plots.indexOf(plot);
  const step = (delta) =>
    onPick(plots[(i < 0 ? (delta > 0 ? 0 : plots.length - 1) : i + delta + plots.length) % plots.length]);
  return (
    <div className="plot-picker">
      <select
        aria-label="查看田块"
        value={plot?.plot_id ?? plot?.key ?? ""}
        onChange={(e) => onPick(plots.find((p) => (p.plot_id ?? p.key) === e.target.value))}
      >
        <option value="">全部田块（{plots.length}）</option>
        {plots.map((p) => (
          <option key={p.key} value={p.plot_id ?? p.key}>
            {p.label}
          </option>
        ))}
      </select>
      {children}
      <button aria-label="上一田块" disabled={!plots.length} onClick={() => step(-1)}>
        <ChevronLeft size={16} />
      </button>
      <button aria-label="下一田块" disabled={!plots.length} onClick={() => step(1)}>
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

function Readings({ rows, experiment }) {
  if (!rows.length) return <span className="plot-none">未安装</span>;
  return rows.map((r) => (
    <Link
      className="plot-measure"
      key={r.installation_id}
      to={stationLink(r, experiment)}
      title={r.name + " · " + fmt(r.sample?.measured_at)}
    >
      {r.sample ? (
        <>
          {r.metric.semantics === "cumulative" && "累计 "}
          {displayReading(r.metric,r.sample.value)} {r.metric.unit}
        </>
      ) : (
        "—"
      )}
      {r.warning && (
        <small>
          {r.sample && "上次有效 · "}
          {r.warning}
        </small>
      )}
      {rows.length > 1 && <small>{r.name}</small>}
    </Link>
  ));
}

export function PlotOverview({ plots, rows, experiment, onPick }) {
  const [search, setSearch] = useState("");
  const [installed, onlyInstalled] = useState(false);
  const byPlot = new Map(plots.map((p) => [p.plot_id, []]));
  for (const r of rows) byPlot.get(r.plot_id)?.push(r);
  const matches = plots.filter(
    (p) =>
      p.label.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!installed || byPlot.get(p.plot_id).length),
  );
  return (
    <div className="plot-comparison">
      <div className="plot-filters">
        <label>
          <Search size={15} />
          <input
            type="search"
            placeholder="查找田块编号"
            aria-label="查找田块编号"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {experiment && (
          <label>
            <input type="checkbox" checked={installed} onChange={(e) => onlyInstalled(e.target.checked)} />
            只看已装仪器
          </label>
        )}
        <span>
          {matches.length} / {plots.length} 块
        </span>
      </div>
      <div className="plot-scroll">
        <table aria-label="田块水位与流量对照">
          <thead>
            <tr>
              <th>田块</th>
              <th>水位</th>
              <th>流量</th>
              <th>地图</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((p) => {
              const devices = byPlot.get(p.plot_id);
              return (
                <tr key={p.key}>
                  <th scope="row">{p.label}</th>
                  <td>
                    {experiment ? (
                      <Readings
                        rows={devices.filter((s) => s.type === "water_level")}
                        experiment={experiment}
                      />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {experiment ? (
                      <Readings
                        rows={devices.filter((s) => s.type === "electromagnetic_flow")}
                        experiment={experiment}
                      />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <button aria-label={"定位田块 " + p.label} onClick={() => onPick(p)}>
                      <MapPin size={15} />
                      <span>定位</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!matches.length && <p className="empty">没有符合条件的田块</p>}
      </div>
    </div>
  );
}
