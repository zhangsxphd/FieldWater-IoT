import React, { useContext, useState } from "react";
import { Link } from "react-router-dom";
import { CloudRain, Gauge, Pencil, Play, TrendingUp, Waves, X } from "lucide-react";
import { RuntimeMode, State, Status, fmt, query, types, useData } from "../shared.jsx";
import { useScope } from "../layouts/Scope.jsx";
import { metricTitle, Reading } from "./LiveReadings.jsx";
import { readCode, readInstrument } from "./instrumentRead.js";
import { DetailDrawer } from "./WorkspaceKit.jsx";
import DeviceListingAction from "./DeviceListingAction.jsx";
import Trend from "./Trend.jsx";

const icons = { electromagnetic_flow: Gauge, rainfall: CloudRain, water_level: Waves };
const keyOf = (m) => JSON.stringify([m.measurement_code, m.unit]);

export function InstrumentRows({ rows, selected, pick }) {
  return (
    <div className="instrument-list">
      <table>
        <thead>
          <tr>
            {["设备名称", "试验与小区", "最新读数", "通信与数据"].map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const Icon = icons[row.type] || Gauge;
            const active = row.id === selected;
            return (
              <tr key={row.id} data-selected={active} onClick={() => pick(row.id)}>
                <td>
                  <button className="link" aria-pressed={active} aria-label={"选择 " + row.id}>
                    <Icon size={21} />
                    <span>
                      {row.name}
                      <small>
                        {row.name.endsWith(" " + row.id) ? types[row.type] : types[row.type] + " · " + row.id}
                      </small>
                    </span>
                  </button>
                </td>
                <td>
                  <div className="experiment-name" title={row.installation?.experiment_name}>
                    {row.installation?.experiment_name || "未安装"}
                  </div>
                  <small>{row.installation?.plot_name || row.location}</small>
                </td>
                <td>
                  {row.metrics.slice(0, 2).map((m) => (
                    <div key={keyOf(m)} title={m.measurement_code}>
                      {metricTitle(m)}{" "}
                      <b>
                        {m.preview?.value ?? m.latest_value ?? "—"} {m.unit}
                      </b>
                      {!m.preview && m.latest_value != null && m.data_status !== "fresh" && (
                        <small>上次有效</small>
                      )}
                      {m.preview && <small>待核实{m.preview.stale && " · 已过期"}</small>}
                    </div>
                  ))}
                  {!row.metrics.length && "—"}
                  {row.metrics.length > 2 && <small>另有 {row.metrics.length - 2} 项</small>}
                </td>
                <td>
                  <Status value={row.gateway_status} />
                  <Status value={row.data_status} />
                  {row.last_valid_received_at && <small>有效接收 {fmt(row.last_valid_received_at)}</small>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DayTrend({ filters }) {
  const [end] = useState(Date.now);
  const state = useData(
    "/telemetry/history?" +
      query({
        ...filters,
        from: new Date(end - 86400000).toISOString(),
        to: new Date(end).toISOString(),
        limit: 500,
      }),
    0,
  );
  return (
    <State state={state}>
      {(result) => (
        <>
          <Trend compact rows={result.rows} timeBasis={filters.time_basis} />
          {result.total > result.rows.length && (
            <small>
              共 {result.total} 条，仅绘制最近 {result.rows.length} 条。
            </small>
          )}
        </>
      )}
    </State>
  );
}

export default function InstrumentPanel({ row, gateway, close, edit, listingChanged, reload, mobile, stale }) {
  const mode = useContext(RuntimeMode);
  const hosted = mode === "hosted";
  const { filters } = useScope();
  const [choice, choose] = useState("");
  const [feedback, setFeedback] = useState(null);
  const { metrics, installation, id } = row;
  const metric =
    metrics.find((m) => keyOf(m) === choice) ?? metrics.find((m) => m.latest_value != null) ?? metrics[0];
  const basis = metric?.time_basis === "device_timestamp" ? "measured_at" : "received_at";
  const selection = { ...filters, sensor_id: id };
  const series = {
    ...selection,
    measurement_code: metric?.measurement_code,
    unit: metric?.unit,
    time_basis: basis,
  };
  const group = row.rain ? "rain" : row.flow ? "flow" : null;
  const code = hosted && readCode(row, metric?.measurement_code);
  const schedule = row.flow || row.rain;
  const detail = "/devices/" + encodeURIComponent(id);
  const returned =
    feedback?.raw_id && metrics.some((m) => (m.preview?.raw_id ?? m.latest_valid_raw_id) === feedback.raw_id);
  async function read() {
    if (!code || feedback?.busy) return;
    setFeedback({ busy: true });
    try {
      const result = await readInstrument(row, code);
      setFeedback({ raw_id: result.raw_id });
      reload();
    } catch (e) {
      setFeedback({ error: e.message });
    }
  }
  const body = (
    <div className="instrument-body">
      {mobile && mode === "demo" && <span className="demo-badge">演示模式</span>}
      <h3>{row.name}</h3>
      <div className="instrument-meta">
        <span>设备编号 {id}</span>
        <Status value={row.gateway_status} />
        <Status value={row.data_status} />
      </div>
      <div className="row-actions">
        {code && (
          <button className="primary" disabled={feedback?.busy || stale} onClick={read}>
            <Play size={16} />
            {feedback?.busy ? "正在读表…" : "立即读取"}
          </button>
        )}
        <button className="secondary" onClick={edit}>
          <Pencil size={15} />
          修改
        </button>
        <Link to={"/history?" + query(series)}>
          <TrendingUp size={17} />
          历史趋势
        </Link>
        <DeviceListingAction device={row} disabled={stale || feedback?.busy} onChange={listingChanged} />
      </div>
      {row.removed_from_list_at && <p className="note">已从设备列表移除 · 采集配置保留</p>}
      {stale && <p role="alert">刷新失败，显示上次结果。</p>}
      {feedback?.error && (
        <p role="alert" className="error">
          {feedback.error}。本次没有取得新读数。
        </p>
      )}
      {feedback?.busy && <p role="status">正在等仪表回复，已有数值为上次读数。</p>}
      {feedback?.raw_id && (
        <p role="status">
          {returned ? "已收到本次读取的仪表回复。" : "已收到回复，当前显示值请以接收记录为准。"}
          <Link to={"/diagnostics?raw_id=" + feedback.raw_id}>查看 #{feedback.raw_id}</Link>
        </p>
      )}
      {metrics.length > 0 && (
        <div className="instrument-values">
          {metrics.map((m) => (
            <Reading
              key={keyOf(m)}
              metric={m}
              previous={stale || feedback?.busy || feedback?.error || row.data_status === "invalid_data"}
            />
          ))}
        </div>
      )}
      {metrics.some((m) => m.preview) && (
        <p className="note">待核实表显仅供现场比对，不计入统计和小区历史。</p>
      )}
      <div className="instrument-trend">
        <div>
          <h4>最近 24 小时</h4>
          {metric && (
            <select aria-label="设备趋势指标" value={keyOf(metric)} onChange={(e) => choose(e.target.value)}>
              {metrics.map((m) => (
                <option key={keyOf(m)} value={keyOf(m)}>
                  {metricTitle(m)} ({m.unit})
                </option>
              ))}
            </select>
          )}
        </div>
        {metric?.latest_value != null ? (
          <DayTrend
            key={JSON.stringify([series, metric.latest_valid_raw_id, Math.floor(Date.now() / 60000)])}
            filters={series}
          />
        ) : (
          <p className="note">暂无有效测量记录</p>
        )}
      </div>
      <div className="instrument-info">
        <div>
          <h4>安装信息</h4>
          <dl>
            <dt>试验</dt>
            <dd>{installation?.experiment_name || "未安装"}</dd>
            <dt>小区</dt>
            <dd>{installation?.plot_name || "—"}</dd>
            <dt>位置</dt>
            <dd>{row.location || "—"}</dd>
            <dt>开始</dt>
            <dd>{fmt(installation?.start_at)}</dd>
          </dl>
          <Link to={"/research?" + query({ sensor_id: id, experiment_id: installation?.experiment_id })}>
            安装履历与分配
          </Link>
        </div>
        <div>
          <h4>网关与通信</h4>
          <dl>
            <dt>网关</dt>
            <dd>
              <Link title={row.gateway_name} to="/maintenance/gateways">
                {row.gateway_id}
              </Link>
            </dd>
            <dt>方式</dt>
            <dd>{gateway?.transport || "—"}</dd>
            <dt>通信</dt>
            <dd>{fmt(gateway?.last_contact)}</dd>
            <dt>采集</dt>
            <dd>
              {schedule
                ? schedule.interval_minutes
                  ? "每 " + schedule.interval_minutes + " 分钟"
                  : "仅手动读取"
                : "—"}
            </dd>
          </dl>
          {hosted && group ? (
            <Link to={"/maintenance/mqtt?group=" + group}>{row.rain ? "雨量计" : "流量计"}整组采集设置</Link>
          ) : (
            <Link to={detail + "?tab=parameters"}>参数设置</Link>
          )}
        </div>
      </div>
      <footer>
        <Link to={"/monitor?" + query(selection)}>监测</Link>
        <Link to={"/diagnostics?" + query({ sensor_id: id })}>接收记录</Link>
        <Link to={detail}>完整详情</Link>
      </footer>
    </div>
  );
  return mobile ? (
    <DetailDrawer title="设备详情" close={close}>
      {body}
    </DetailDrawer>
  ) : (
    <aside className="panel instrument-panel" aria-label="设备详情">
      <div className="panel-head">
        <h2>设备详情</h2>
        <button className="link" aria-label="关闭设备详情" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {body}
    </aside>
  );
}
