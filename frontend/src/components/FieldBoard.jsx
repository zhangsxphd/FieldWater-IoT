import { Link } from "react-router-dom";
import AmapLayer from "./AmapLayer.jsx";
import StartLayout from "./StartLayout.jsx";
import { fieldLayout } from "../../../backend/src/field-layout.js";
import SiteDialog, { markerUrl } from "./SiteDialog.jsx";
import "./site.css";
import React, { useEffect, useState } from "react";
import {
  Map as MapIcon,
  MapPin,
  Layers,
  PencilLine,
  Pause,
  Play,
  RotateCcw,
  Activity,
  X,
  Table2,
  Waves,
  Gauge,
} from "lucide-react";
import { isPlot } from "../map/model.js";
import Canvas from "../map/Canvas.jsx";
import { stationReading, StationPins, StationRow, SharedRain } from "./FieldReadings.jsx";
import { PlotPicker, PlotOverview } from "./PlotOverview.jsx";
import { fmt, query } from "../shared.jsx";
import "../map/map.css";
import "./field-board.css";

const order = ["water_level", "electromagnetic_flow", "rainfall"];
const clock = (t) =>
  new Date(t).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

// Replay only exact, recorded demo frames. A missing sample stays blank.
function useReplay(frames, disabled) {
  const [cursor, set] = useState(null);
  const [playing, play] = useState(false);
  const index = frames.indexOf(cursor);
  const next = frames[index + 1];
  useEffect(() => {
    if (!playing) return;
    if (!next || disabled || index < 0) {
      play(false);
      return;
    }
    const timer = setTimeout(() => set(next), 1500);
    return () => clearTimeout(timer);
  }, [playing, index, next, disabled]);
  return {
    frame: frames[index],
    playing,
    index,
    jump(time) {
      play(false);
      set(time);
    },
    toggle() {
      if (!playing && (index < 0 || !next)) set(frames[0]);
      play(!playing);
    },
  };
}

function Timeline({ frames, replay, disabled }) {
  const { index, playing, toggle, jump, frame } = replay;
  const label = playing ? "暂停回放" : frame && index < frames.length - 1 ? "继续回放" : "回放灌溉";
  return (
    <div className="field-timeline">
      <button className="play-samples" onClick={toggle} disabled={disabled}>
        {playing ? <Pause size={14} /> : <Play size={14} fill="currentColor" />}
        {label}
      </button>
      <span>{clock(frames[0])}</span>
      <input
        type="range"
        min={0}
        max={frames.length - 1}
        value={index < 0 ? frames.length - 1 : index}
        aria-label="演示观测时刻"
        aria-valuetext={frame ? fmt(frame) : "最新示例"}
        disabled={disabled}
        onChange={(e) => jump(frames[Number(e.target.value)])}
      />
      <span>{clock(frames.at(-1))}</span>
      {frame ? (
        <button className="end-replay" onClick={() => jump(null)}>
          <RotateCcw size={14} />
          返回最新
        </button>
      ) : (
        <span className="sample-count">{frames.length} 次观测</span>
      )}
    </div>
  );
}

export default function FieldBoard({ snapshot, demo }) {
  const { data, error, select } = snapshot;
  const { at, experiments, experiment_id: id, stations } = data;
  const preview = !data.map;
  const map = data.map ?? { mode: "plan", items: fieldLayout() };
  const name = experiments.find((e) => e.id === id)?.name;
  const [starting, start] = useState(false);
  const [target, focus] = useState(() => ({
    key: snapshot.initialPlot ? map.items.find(item => item.plot_id === snapshot.initialPlot)?.key : undefined,
  }));
  const [fit, reset] = useState(0);
  const [compare, showComparison] = useState(false);
  const [editingSite, openSite] = useState(false);
  const [basemap, setBase] = useState(null);
  const [mapError, failMap] = useState(false);
  const deviceSites = stations
    .filter((s) => s.reported_position)
    .map((s) => ({
      ...s.reported_position,
      sensor_id: s.sensor_id,
      installation_id: s.installation_id,
      name: s.name,
      plot_label: s.plot_label,
      plot_id: s.plot_id,
    }))
    .sort((a, b) => b.observed_at.localeCompare(a.observed_at));
  const site = map.site || deviceSites[0];
  const automatic = !map.site && !!deviceSites.length;
  const showBase = data.amap_enabled && !mapError && (basemap ?? (!!site?.anchor || automatic));
  function changeSite(next) {
    openSite(false);
    setBase(!!next.site?.anchor);
    failMap(false);
    snapshot.reload();
  }
  const [motion, animate] = useState(true);
  const items = map.items.map((t) => (t.pins ? { ...t, pins: [] } : t));
  const selected = items.find((t) => t.key === target.key);
  const frames =
    demo && id === "demo-irrigation"
      ? (stations
          .find((s) => s.sensor_id === "demo-level")
          ?.metrics.find((m) => m.measurement_code === "田面水位")
          ?.samples.filter((p) => p.source === "demo")
          .map((p) => p.measured_at) ?? [])
      : [];
  const replay = useReplay(frames, !!error);
  const { frame } = replay;
  const readings = stations
    .map((s) => stationReading(s, frame, !!error))
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const shared = (r) => r.display_scope === "experiment" || r.type === "rainfall";
  const gauges = readings.filter(shared);
  const rows = readings.filter((r) => !shared(r));
  const plots = items
    .filter(isPlot)
    .sort((a, b) => a.label.localeCompare(b.label, "zh-CN", { numeric: true }));
  const plot = isPlot(selected) ? selected : null;
  const hits = plot ? rows.filter((r) => r.plot_id === plot.plot_id) : [];
  const visible = plot ? hits : rows;
  const plotScope = { experiment_id: id, plot_id: plot?.plot_id };
  const assignmentLink = "/research?" + query({
    ...plotScope,
    ...(plot?.plot_id ? { assign: 1 } : { tab: "instruments" }),
  });
  function chooseFeature(item) {
    focus({ key: item?.key });
  }
  function pick(p) {
    focus({ key: p?.key });
    if (p && showBase && !site?.anchor) setBase(false);
    showComparison(false);
    reset((v) => v + 1);
  }
  function locate(r) {
    if (showBase && !site?.anchor) setBase(false);
    if (target.pin === r.installation_id) return focus({});
    focus({ key: items.find((t) => t.plot_id === r.plot_id)?.key, pin: r.installation_id });
  }
  const moving = motion && !error && (!frame || replay.playing);
  const demoChannel =
    moving &&
    frame &&
    (map.layout_version ?? map.version) === 1 &&
    rows.some((r) => r.sensor_id === "demo-flow" && r.flowing);
  return (
    <section className="field-board" aria-label={preview ? "田块布局模板" : "田间实况"}>
      <div className="field-head">
        <MapIcon size={20} />
        {preview ? (
          <h2>田块布局</h2>
        ) : experiments.length === 1 ? (
          <h2>{demo ? name.replace(/（演示）$/, "") : name}</h2>
        ) : (
          <select aria-label="选择田块图" value={id} onChange={(e) => select(e.target.value)}>
            {experiments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        )}
        {preview ? (
          <span className="template-label">模板 · 未保存</span>
        ) : (
          <span className="field-sync" data-replay={!!frame} title={fmt(frame || at)}>
            {error
              ? "刷新中断"
              : frame
                ? "演示回放 · " + clock(frame)
                : demo
                  ? "演示数据 · " + clock(at)
                  : "每 5 秒刷新 · " + new Date(at).toLocaleTimeString("zh-CN", { hour12: false })}
          </span>
        )}
        <div className="field-actions">
          {!preview && (
            <button
              onClick={() => openSite(true)}
              className="site-button"
              title={site?.name}
              aria-label={map.site ? "修改场地位置" : "标位置"}
            >
              <MapPin size={15} />
              <span>{automatic ? "设备上报位置" : site?.name || "标位置"}</span>
            </button>
          )}
          {!!rows.length && (
            <button onClick={() => animate(!motion)} aria-pressed={motion}>
              <Activity size={15} />
              {motion ? "关闭动效" : "开启动效"}
            </button>
          )}
          {preview ? (
            <button className="start-layout" onClick={() => start(true)}>
              <PencilLine size={14} />
              编辑田块图
            </button>
          ) : (
            <Link to={"/research/map/" + encodeURIComponent(id)}>
              <PencilLine size={14} />
              编辑田块图
            </Link>
          )}
        </div>
      </div>
      {starting && <StartLayout experiment={id} selected={selected?.key} onClose={() => start(false)} />}
      {editingSite && (
        <SiteDialog
          map={map}
          experiment={id}
          demo={demo}
          enabled={!!data.amap_enabled}
          onClose={() => openSite(false)}
          onSave={changeSite}
        />
      )}
      {error && (
        <div className="field-error" role="alert">
          暂时无法刷新，保留上次结果 · {fmt(at)}
          <button onClick={snapshot.reload}>重试</button>
        </div>
      )}
      <div className="field-context">
        <SharedRain gauges={gauges} demo={demo} experiment={id} />
        <button className="compare-toggle" aria-pressed={compare} onClick={() => showComparison(!compare)}>
          {compare ? (
            <>
              <MapIcon size={15} />
              返回地图
            </>
          ) : (
            <>
              <Table2 size={15} />
              田块对照
            </>
          )}
        </button>
      </div>
      {compare ? (
        <>
          <PlotOverview plots={plots} rows={rows} onPick={pick} experiment={id} />
          {frames.length > 1 && <Timeline frames={frames} disabled={!!error} replay={replay} />}
        </>
      ) : (
        <div className="field-body">
          <div className="field-view">
            <div className="fm field-plan" data-stream={!!demoChannel}>
              {(site || data.amap_enabled) && (
                <div className="site-tools">
                  {data.amap_enabled && (
                    <button
                      aria-pressed={!!showBase}
                      onClick={() => {
                        failMap(false);
                        setBase(!showBase);
                      }}
                    >
                      <Layers size={13} />
                      {showBase ? "田块示意" : !site || site.anchor ? "高德底图" : "查看周边"}
                    </button>
                  )}
                  {site && (
                    <a
                      href={markerUrl(site)}
                      target="_blank"
                      rel="noreferrer"
                      title={
                        (automatic ? "设备上报 · " + site.observed_at + " · " : "") +
                        site.name +
                        " · " +
                        site.lng +
                        "," +
                        site.lat
                      }
                    >
                      高德地图 ↗
                    </a>
                  )}
                </div>
              )}
              {mapError && (
                <div className="site-failed" role="status">
                  高德底图暂不可用，已切回田块图
                </div>
              )}
              {showBase ? (
                <AmapLayer
                  key={[site?.lng, site?.lat, site?.heading].join(",")}
                  site={site}
                  reported={automatic ? deviceSites : []}
                  fitId={fit}
                  onFail={() => failMap(true)}
                  plan={{
                    items,
                    selected,
                    choose: chooseFeature,
                    rows,
                    active: target.pin,
                    locate,
                    moving,
                  }}
                />
              ) : (
                <Canvas
                  items={items}
                  mode={map.mode}
                  selected={selected}
                  select={chooseFeature}
                  editing={false}
                  tool="select"
                  vertices={[]}
                  fitId={map.version + "-" + fit}
                  overlay={(view) => (
                    <StationPins
                      view={view}
                      rows={rows}
                      active={target.pin}
                      select={locate}
                      moving={moving}
                    />
                  )}
                />
              )}
              {selected && (
                <button className="field-selection" onClick={() => focus({})} aria-label="清除选择">
                  {selected.label}
                  {isPlot(selected)
                    ? preview
                      ? " · 模板"
                      : hits.length
                        ? " · " + hits.length + " 台仪器"
                        : " · 暂无在用仪器"
                    : ""}
                  <X size={14} />
                </button>
              )}
            </div>
            {frames.length > 1 && <Timeline frames={frames} disabled={!!error} replay={replay} />}
          </div>
          <div className="field-aside">
            <PlotPicker plots={plots} plot={plot} onPick={pick}>
              {plot?.plot_id && !preview && (
                <Link to={"/research?" + query(plotScope)}>小区详情</Link>
              )}
            </PlotPicker>
            <div className="field-list" data-count={rows.length ? Math.min(2, visible.length) : 2}>
              {visible.length ? (
                visible.map((r) => (
                  <StationRow
                    key={r.installation_id}
                    reading={r}
                    demo={demo}
                    experiment={id}
                    frame={frame}
                    selected={target.pin ? r.installation_id === target.pin : hits.includes(r)}
                    onSelect={() => {
                      locate(r);
                      reset((v) => v + 1);
                    }}
                  />
                ))
              ) : rows.length ? (
                <div className="empty">
                  {plot?.label} 暂无在用水位计或流量计
                  <Link to={assignmentLink}>分配仪器 →</Link>
                </div>
              ) : (
                [
                  [Waves, "田面水位", "water_level"],
                  [Gauge, "瞬时流量", "electromagnetic_flow"],
                ].map(([Icon, label, type]) => (
                  <article key={type} className={"station-row " + type}>
                    <strong className="station-heading">
                      <Icon size={18} />
                      {label}
                      <span>{plot?.label}</span>
                    </strong>
                    <div className="station-measure">
                      <span className="station-number">—</span>
                    </div>
                    <div className="station-meta">
                      {preview ? "待接入" : "未关联仪器"}
                      {!preview && <Link to={assignmentLink}>分配仪器 →</Link>}
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {demo && id === "demo-irrigation" && gauges.length > 0 && (
        <div className="field-notes">
          <span>演示数据 · 雨量周期待核实</span>
          <Link to="/alarms?sensor_id=demo-rain">练习雨量告警处置 →</Link>
        </div>
      )}
    </section>
  );
}
