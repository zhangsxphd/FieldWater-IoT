import { displayReading } from "../labels.js";
import { Link } from "react-router-dom";
import { useScope } from "../layouts/Scope.jsx";
import React, { useContext, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Activity, CloudRain, Gauge, Waves } from "lucide-react";
import { Panel, RuntimeMode, Status, fmt, query, types, Refresh } from "../shared.jsx";
import { RainVoltage } from "./RainPanel.jsx";
import "./live-readings.css";
import { readCode, readInstrument } from "./instrumentRead.js";

const names = {
  flow_rate: "瞬时流量",
  forward_volume: "正向累计量",
  water_level: "水位",
  water_level_mm: "水位",
  rainfall: "雨量",
  rainfall_mm: "雨量",
};
const icons = { electromagnetic_flow: Gauge, water_level: Waves, rainfall: CloudRain };
const keyOf = (m) => JSON.stringify([m.measurement_code, m.unit]);
export const metricTitle = (m) =>
  m.measurement_code === "rainfall" && m.configured_semantics === "cumulative"
    ? "仪表累计雨量"
    : names[m.measurement_code] || m.measurement_code;
const number = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 7, useGrouping: false });
const instrument = (row) =>
  row.name.endsWith(" " + row.device_code) || row.name === row.device_code ? row.name : row.name + " · " + row.device_code;

export function Reading({ metric, previous }) {
  const { preview, latest_value: valid, data_status: status } = metric;
  const value = preview?.value ?? valid;
  const received = preview?.received_at ?? metric.last_valid_received_at;
  return (
    <div className="live-metric">
      <div>
        <span>{metricTitle(metric)}</span>
        {preview && (
          <Link className="live-review" to={"/diagnostics?raw_id=" + preview.raw_id}>
            待核实
          </Link>
        )}
        {preview?.stale && <Status value="stale" />}
        {!preview && !["no_data", "fresh"].includes(status) && <Status value={status} />}
      </div>
      <strong>
        {displayReading(metric,value,number.format)} <small>{metric.unit}</small>
      </strong>
      <small>
        {received
          ? (previous || status === "invalid_data" ? "上次接收 " : "接收 ") + fmt(received)
          : status === "invalid_data"
            ? "暂无可用读数"
            : "等待首次读数"}
      </small>
      {!preview && metric.time_basis === "device_timestamp" && (
        <small>采集 {fmt(metric.last_valid_at)}</small>
      )}
    </div>
  );
}

export default function LiveReadings({ rows, reload, stale = false, compact = false }) {
  const { search } = useScope();
  const hosted = useContext(RuntimeMode) === "hosted";
  const [params, setParams] = useSearchParams();
  const [request, setRequest] = useState(null);
  const sensor = params.get("sensor_id") || "";
  const selected = rows.find((r) => r.id === sensor);
  const active = sensor ? rows.filter((r) => r.id === sensor) : rows;
  const options = new Map(active.flatMap((r) => r.metrics.map((m) => [keyOf(m), m])));
  const code = params.get("measurement_code"),
    unit = params.get("unit");
  const chosen = code ? JSON.stringify([code, unit]) : "";
  const matches = (m) => !chosen || keyOf(m) === chosen;
  const hasValue = (row) => row.metrics.some((m) => matches(m) && (m.preview || m.latest_value != null));
  const visible = active
    .filter((row) => !chosen || row.metrics.some(matches))
    .sort((a, b) => Number(hasValue(b)) - Number(hasValue(a)));
  const flow = hosted && rows.find((r) => r.flow)?.flow;
  const rain = hosted && rows.find((r) => r.rain)?.rain;
  const direct = hosted && readCode(selected, code);
  const rainLink = selected ? selected.rain : !flow && rain;
  const schedule = rainLink || (selected ? selected.flow : flow);
  const busy = request?.busy;
  const scope = JSON.stringify([search, sensor, chosen]);
  const feedback = request?.scope === scope ? request : null;
  function pick(row) {
    const match = row?.metrics.find((m) => keyOf(m) === chosen);
    const primary = row?.metrics.find((m) => m.measurement_code === (row.rain ? "rainfall" : "flow_rate"));
    const metric = match || primary || (row?.metrics.length === 1 && row.metrics[0]);
    change(row?.id || "", metric ? keyOf(metric) : "");
  }
  function change(id, key) {
    const [measurement_code, unit] = key ? JSON.parse(key) : [];
    setRequest(null);
    setParams(query({ ...Object.fromEntries(params), sensor_id: id, measurement_code, unit }), {
      replace: true,
    });
  }
  async function read() {
    if (busy || !direct) return;
    setRequest({ scope, busy: true });
    try {
      const result = await readInstrument(selected, code);
      setRequest({ scope, result });
      reload();
    } catch (e) {
      setRequest({ scope, error: e.message });
    }
  }
  if (!rows.length) return null;
  const returned =
    feedback?.result &&
    visible[0]?.metrics.some(
      (m) =>
        (!chosen || keyOf(m) === chosen) &&
        (m.preview?.raw_id ?? m.latest_valid_raw_id) === feedback.result.raw_id,
    );
  return (
    <Panel
      title={
        <>
          <Activity size={18} /> {compact ? "实时监测列表" : "仪器读数"}{" "}
          <span className="live-count">
            {visible.length} / {rows.length} 台
          </span>
        </>
      }
      extra={
        <div className="live-tools">
          {schedule && (
            <Link to={"/maintenance/mqtt?group=" + (rainLink ? "rain" : "flow")}>
              {rainLink ? "雨量计整组" : "流量计整组"}
              {schedule.interval_minutes ? "每 " + schedule.interval_minutes + " 分钟采集" : "采集设置"} →
            </Link>
          )}
          <Refresh label="刷新列表" disabled={busy} onClick={reload} />
        </div>
      }
    >
      {(!compact || direct || sensor || chosen) && (
        <div className="filters live-filters">
          {!compact && (
            <>
              <label>
                仪器
                <select
                  aria-label="选择仪器"
                  disabled={busy}
                  value={sensor}
                  onChange={(e) => pick(rows.find((r) => r.id === e.target.value))}
                >
                  <option value="">全部仪器</option>
                  {rows.map((r) => (
                    <option key={r.id} value={r.id}>
                      {instrument(r)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                指标及单位
                <select
                  aria-label="选择指标"
                  disabled={busy}
                  value={chosen}
                  onChange={(e) => change(sensor, e.target.value)}
                >
                  <option value="">全部指标</option>
                  {[...options].map(([key, m]) => (
                    <option key={key} value={key}>
                      {metricTitle(m)} ({m.unit})
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {direct && (
            <button
              type="button"
              className="primary"
              disabled={busy || stale || !visible.length}
              onClick={read}
            >
              {busy ? "正在读表…" : "立即读取"}
            </button>
          )}
          {(sensor || chosen) && (
            <button type="button" disabled={busy} onClick={() => change("", "")}>
              查看全部
            </button>
          )}
        </div>
      )}
      {stale && <p className="scope-warning">刷新中断，以下为上次结果。</p>}
      <div className="live-note" role="status">
        {feedback?.error ? (
          <span role="alert" className="error">
            {feedback.error}。本次没有取得新读数。
          </span>
        ) : feedback?.busy ? (
          "正在等仪表回复，已有数值为上次读数。"
        ) : returned ? (
          "已收到本次读取的仪表回复。"
        ) : direct ? (
          "立即读取会向当前仪器发送一次读表请求。"
        ) : schedule ? (
          "选择一台已授权的仪器，即可立即读取。"
        ) : (
          "显示各仪器最近收到的读数。"
        )}
      </div>
      {!visible.length && <p>没有匹配的仪器或指标，请查看全部。</p>}
      {compact && !sensor && visible.length > 0 ? (
        <div className="live-rows live-matrix">
          <div className="live-heading">
            <span>设备 / 小区</span>
            <span>最新读数</span>
            <span>接收时间</span>
            <span>网关通信</span>
            <span>操作</span>
          </div>
          {visible.map((row) => {
            const metrics = row.metrics.filter(matches);
            const m =
              metrics.find(
                (item) =>
                  (item.preview || item.latest_value != null) &&
                  item.configured_semantics === "instantaneous",
              ) ??
              metrics.find((item) => item.preview || item.latest_value != null) ??
              metrics[0];
            const value = m?.preview?.value ?? m?.latest_value;
            const time = m?.preview?.received_at ?? m?.last_valid_received_at;
            return (
              <article className="live-row" key={row.id} aria-label={row.id}>
                <div className="live-id">
                  <Link title={instrument(row)} to={"/devices/" + encodeURIComponent(row.id)}>
                    {row.name}
                  </Link>
                  <small>{row.installation?.plot_name ?? "未安装"}</small>
                </div>
                <div className="live-metric">
                  <strong>{value == null ? "—" : displayReading(m,value,number.format) + " " + m.unit}</strong>
                  {m && <small>{metricTitle(m)}</small>}
                  {m?.preview ? (
                    <Link className="live-review" to={"/diagnostics?raw_id=" + m.preview.raw_id}>
                      待核实{m.preview.stale && " · 过期"}
                    </Link>
                  ) : (
                    row.data_status !== "fresh" && <Status value={row.data_status} />
                  )}
                </div>
                <time dateTime={time || undefined}>{fmt(time)}</time>
                <div>
                  <Status value={row.gateway_status} />
                </div>
                <button
                  className="link"
                  type="button"
                  aria-label={"选择 " + row.id}
                  onClick={() => pick(row)}
                >
                  选择 →
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="live-rows">
          {visible.map((row) => {
            const Icon = icons[row.type] || Activity;
            return (
              <article key={row.id} className="live-row" aria-label={row.id}>
                <div className="live-id">
                  <span className={"metric-icon " + row.type}>
                    <Icon size={20} />
                  </span>
                  <div>
                    <Link to={"/devices/" + encodeURIComponent(row.id)}>{instrument(row)}</Link>
                    <small>
                      {row.flow || row.rain
                        ? "IMEI 尾号 " + row.gateway_id.slice(-4)
                        : row.location || types[row.type]}
                    </small>
                    {row.rain?.health && (
                      <small>
                        <RainVoltage rain={row.rain} />
                        {row.rain.health.report?.csq != null && " · CSQ " + row.rain.health.report.csq}
                      </small>
                    )}
                    {row.flow?.health?.report && (
                      <small>
                        {row.flow.health.fresh ? "" : "上次状态 · "}
                        模块{" "}
                        {row.flow.health.report.module_mv != null
                          ? row.flow.health.report.module_mv / 1000 + " V"
                          : "—"}{" "}
                        · CSQ {row.flow.health.report.csq ?? "—"}
                      </small>
                    )}
                    <div className="live-state">
                      <Status value={row.gateway_status} />
                      <Status value={row.data_status} />
                    </div>
                    {row.data_status === "invalid_data" && row.last_raw_id && (
                      <small>
                        <Link to={"/diagnostics?raw_id=" + row.last_raw_id}>
                          检查最近报文 #{row.last_raw_id} →
                        </Link>
                      </small>
                    )}
                    {row.installation && (
                      <small>
                        {row.installation.experiment_name} · {row.installation.plot_name}
                      </small>
                    )}
                  </div>
                </div>
                <div className="live-values">
                  {row.metrics.filter(matches).map((m) => (
                    <Reading
                      key={keyOf(m)}
                      metric={m}
                      previous={
                        stale || feedback?.busy || feedback?.error || row.data_status === "invalid_data"
                      }
                    />
                  ))}
                  {!row.metrics.length && <small>尚无指标定义或读数</small>}
                </div>
                {!sensor && (
                  <button
                    className="link"
                    type="button"
                    aria-label={"选择 " + row.id}
                    onClick={() => pick(row)}
                  >
                    选择 →
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
      {visible.some((r) => r.metrics.some((m) => m.preview)) && (
        <p className="live-foot">
          待核实读数仅供现场比对，暂不计入统计。时间为服务器接收时间。
          {search && "无设备采集时间的表显仅随当前仪器展示，不归入小区历史。"}
        </p>
      )}
    </Panel>
  );
}
