import React, { useContext, useState } from "react";
import { Link } from "react-router-dom";
import {
  BatteryMedium,
  Radio,
  Clock,
  Leaf,
  CloudRain,
  Gauge,
  Pencil,
  Play,
  TrendingUp,
  Waves,
  X,
} from "lucide-react";
import { RuntimeMode, State, Status, fmt, query, types, useData } from "../shared.jsx";
import { useScope } from "../layouts/Scope.jsx";
import { metricTitle, Reading } from "./LiveReadings.jsx";
import { readCode, readInstrument } from "./instrumentRead.js";
import { DetailDrawer } from "./WorkspaceKit.jsx";
import DeleteDevice from "./DeleteDevice.jsx";
import Trend from "./Trend.jsx";

const icons = { electromagnetic_flow: Gauge, rainfall: CloudRain, water_level: Waves };
const keyOf = (m) => JSON.stringify([m.measurement_code, m.unit]);

function vitals(row) {
  const health = (row.flow || row.rain)?.health ?? row.health;
  const report = health?.report;
  return {
    signal: report?.csq == null ? "—" : report.csq + " / 31",
    battery: report?.module_mv == null ? "—" : (report.module_mv / 1000).toFixed(3) + " V",
    time: report?.received_at,
    fresh: health?.fresh,
    map: health?.map,
  };
}

function area(row) {
  const { map } = vitals(row);
  return (
    [row.province, row.city].filter(Boolean).join(" / ") ||
    (map ? [map.longitude, map.latitude].map((v) => v.toFixed(4)).join(", ") : "—")
  );
}

export function InstrumentRows({ rows, selected, pick, edit, deleted, gateways, stale }) {
  const columns = [
    "站点名称",
    "设备编号",
    "坐标所在地",
    "安装位置/田块",
    "监测配置",
    "通信状态",
    "电池电压",
    "最近上线时间",
    "操作",
  ];
  return (
    <div className="instrument-list">
      <table>
        <thead>
          <tr>
            {columns.map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const Icon = icons[row.type] || Gauge;
            const active = row.id === selected;
            const gateway = gateways?.find((g) => g.id === row.gateway_id);
            const { battery, fresh, time } = vitals(row);
            const station = row.station_name || row.installation?.site_name || row.name;
            const place = row.location || row.installation?.plot_name;
            const group = row.flow || row.rain;
            return (
              <tr
                key={row.id}
                data-selected={active}
                onClick={(event) => {
                  if (!event.target.closest(".inventory-actions,dialog")) pick(row.id);
                }}
                onDoubleClick={(event) => {
                  if (!event.target.closest(".inventory-actions,dialog")) edit(row);
                }}
              >
                <td>
                  <button className="link" aria-pressed={active} aria-label={"选择 " + row.device_code}>
                    <Icon size={18} />
                    <span>{station}</span>
                  </button>
                  {station !== row.name && <small>{row.name}</small>}
                </td>
                <td data-title={columns[1]}>
                  <b>{row.device_code}</b>
                  <small>{row.gateway_id}</small>
                </td>
                <td data-title={columns[2]}>{area(row)}</td>
                <td data-title={columns[3]}>
                  {place || "未安装"}
                  {row.installation && (
                    <small>
                      {[
                        row.installation.experiment_name,
                        row.location !== row.installation.plot_name &&
                          row.location &&
                          row.installation.plot_name,
                      ]
                        .filter(Boolean)
                        .join(" / ")}
                    </small>
                  )}
                </td>
                <td data-title={columns[4]}>
                  {types[row.type]}
                  <small>
                    {group
                      ? group.interval_minutes
                        ? "每 " + group.interval_minutes + " 分钟"
                        : "手动读取"
                      : row.metrics.map(metricTitle).join(" / ") || "未配置"}
                  </small>
                </td>
                <td data-title={columns[5]}>
                  <Status value={row.gateway_status} />
                  <Status value={row.data_status} />
                </td>
                <td data-title={columns[6]} title={time ? fmt(time) : undefined}>
                  {battery}
                  {!fresh && time && <small>上次上报</small>}
                </td>
                <td data-title={columns[7]}>{fmt(gateway?.last_contact)}</td>
                <td className="inventory-actions">
                  <div>
                    <button title="修改" aria-label={"修改 " + row.device_code} onClick={() => edit(row)}>
                      <Pencil size={15} />
                    </button>
                    <DeleteDevice compact device={row} disabled={stale} onChange={deleted} />
                  </div>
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

export default function InstrumentPanel({
  row,
  gateway,
  close,
  edit,
  listingChanged,
  reload,
  mobile,
  stale,
}) {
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
  const Icon = icons[row.type] || Gauge;
  const { signal, battery, time, fresh } = vitals(row);
  const body = (
    <div className="instrument-body">
      {mobile && mode === "demo" && <span className="demo-badge">演示模式</span>}
      <div className="device-identity" onDoubleClick={edit}>
        <span>
          <Icon size={25} />
        </span>
        <div>
          <h3>
            <span className="sr-only">设备编号 </span>
            {row.device_code}
          </h3>
          <div>{row.name}</div>
        </div>
        <Status value={row.gateway_status} />
      </div>
      <div className="device-vitals">
        <div>
          <span>
            <Radio size={16} />
            通信信号
          </span>
          <b>{signal}</b>
        </div>
        <div>
          <span>
            <BatteryMedium size={16} />
            电池电压
          </span>
          <b>{battery}</b>
        </div>
        <div>
          <span>
            <Clock size={16} />
            最近上报
          </span>
          <strong>{fmt(time || row.last_received_at)}</strong>
        </div>
      </div>
      {time && !fresh && <small className="note">信号与电压为上次上报值</small>}
      <h4 className="section-key">
        实时监测 <Status value={row.data_status} />
      </h4>
      {metrics.length ? (
        <div className={"instrument-values " + row.type}>
          {metrics.map((m) => (
            <Reading
              key={keyOf(m)}
              metric={m}
              previous={stale || feedback?.busy || feedback?.error || row.data_status === "invalid_data"}
            />
          ))}
        </div>
      ) : (
        <p className="note">等待首次上报</p>
      )}
      <h4 className="section-key">常用操作</h4>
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
        <DeleteDevice device={row} disabled={stale || feedback?.busy} onChange={listingChanged} />
      </div>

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
      <details className="device-fold" open>
        <summary>设备信息</summary>
        <div className="instrument-info">
          <div>
            <h4>安装信息</h4>
            <dl onDoubleClick={edit}>
              <dt>站点</dt>
              <dd>{row.station_name || installation?.site_name || "—"}</dd>
              <dt>地区</dt>
              <dd>{area(row)}</dd>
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
              <Link to={"/maintenance/mqtt?group=" + group}>
                {row.rain ? "雨量计" : "流量计"}整组采集设置
              </Link>
            ) : (
              <Link to={detail + "?tab=parameters"}>参数设置</Link>
            )}
          </div>
        </div>
      </details>
      <details className="device-fold">
        <summary>配置与诊断</summary>
        <dl className="compact-dl">
          <dt>设备型号</dt>
          <dd>{row.model || "—"}</dd>
          <dt>生产厂家</dt>
          <dd>{row.manufacturer || "—"}</dd>
          <dt>数据时效</dt>
          <dd>{row.freshness_seconds ? row.freshness_seconds + " 秒" : "—"}</dd>
        </dl>
        <div className="row-actions">
          <Link to={detail + "?tab=parameters"}>监测参数</Link>
          <Link to={detail + "?tab=maintenance"}>通信诊断</Link>
          <Link to={"/alarms?" + query(selection)}>告警记录</Link>
        </div>
      </details>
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
        <h2>
          <Leaf size={18} />
          田水智联 <span>设备详情</span>
        </h2>
        <button className="link" aria-label="关闭设备详情" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {body}
    </aside>
  );
}
