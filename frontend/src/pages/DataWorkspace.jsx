import { usePreferences } from "../preferences.js";
import { displayReading } from "../labels.js";
import React, { useContext, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Wifi, Clock, ShieldCheck, List, RotateCcw } from "lucide-react";
import { MetricCard } from "../components/WorkspaceKit.jsx";
import { monitorTabs } from "../layouts/AppLayout.jsx";
import { Recent } from "./Overview.jsx";
import { ScopeBar, useScope } from "../layouts/Scope.jsx";
import LiveReadings, { metricTitle } from "../components/LiveReadings.jsx";
import {
  useData,
  RuntimeMode,
  State,
  Panel,
  Empty,
  Status,
  Pagination,
  MeasurementTable,
  ExportCsv,
  query,
  localInput,
  semanticsLabels,
  fmt,
} from "../shared.jsx";
import Trend from "../components/Trend.jsx";
import { demoLevelScope } from "../components/DemoWorkspace.jsx";
import { displayName } from "../labels.js";
import "./data-workspace.css";

const keyOf = (m) => JSON.stringify([m.measurement_code, m.unit]);

function TimeRange({ filters, update }) {
  function preset(days) {
    const now = Date.now();
    update({
      from: days ? new Date(now - days * 86400000).toISOString() : "",
      to: days ? new Date(now).toISOString() : "",
    });
  }
  return (
    <div className="query-time">
      <label>
        时间口径
        <select
          name="time_basis"
          value={filters.time_basis || "received_at"}
          onChange={(e) => update({ time_basis: e.target.value })}
        >
          <option value="received_at">服务器接收时间</option>
          <option value="measured_at">设备采集时间</option>
        </select>
      </label>
      {["from", "to"].map((k) => (
        <label key={k}>
          {k === "from" ? "开始时间（本地）" : "结束时间（本地）"}
          <input
            type="datetime-local"
            name={k}
            step="any"
            value={localInput(filters[k], true)}
            onChange={(e) => update({ [k]: e.target.value ? new Date(e.target.value).toISOString() : "" })}
          />
        </label>
      ))}
      <label>
        排序
        <select
          name="order"
          value={filters.order || "desc"}
          onChange={(e) => update({ order: e.target.value })}
        >
          <option value="desc">最新优先</option>
          <option value="asc">最早优先</option>
        </select>
      </label>
      <div className="range-presets">
        <button onClick={() => preset(1)}>近 24 小时</button>
        <button onClick={() => preset(7)}>近 7 天</button>
        <button onClick={() => preset(0)}>全部时间</button>
      </div>
    </div>
  );
}

function DataFilters({ rows, series, live, filters, update, reset }) {
  const sensor = filters.sensor_id || "";
  const selected = rows.find((r) => r.id === sensor);
  const code = filters.measurement_code;
  const key = code ? keyOf(filters) : "";
  const options = new Map(
    (live
      ? rows.filter((r) => !sensor || r.id === sensor).flatMap((r) => r.metrics)
      : series.filter((m) => !sensor || m.sensor_id === sensor)
    ).map((m) => [keyOf(m), m]),
  );
  function changeDevice(id) {
    const row = rows.find((r) => r.id === id);
    const available = live ? row?.metrics : series.filter((m) => m.sensor_id === id);
    const match = available?.find((m) => keyOf(m) === key);
    const primary =
      live && available?.find((m) => m.measurement_code === (row.rain ? "rainfall" : "flow_rate"));
    const chosen = match || primary || (available?.length === 1 ? available[0] : null);
    update({ sensor_id: id, measurement_code: chosen?.measurement_code, unit: chosen?.unit });
  }
  return (
    <>
      <div className="query-selection live-filters">
        <ScopeBar />
        <select
          name="sensor_id"
          aria-label="选择仪器"
          value={sensor}
          onChange={(e) => changeDevice(e.target.value)}
        >
          <option value="">全部仪器</option>
          {sensor && !selected && <option value={sensor}>{sensor} · 当前范围未安装</option>}
          {rows.map((d) => (
            <option key={d.id} value={d.id}>
              {displayName(d)}
            </option>
          ))}
        </select>
        <select
          name="series"
          aria-label="选择指标"
          value={key}
          onChange={(e) => {
            const m = options.get(e.target.value);
            update({ measurement_code: m?.measurement_code, unit: m?.unit });
          }}
        >
          <option value="">全部指标及单位</option>
          {key && !options.has(key) && (
            <option value={key}>
              {code} ({filters.unit}) · 暂无有效记录
            </option>
          )}
          {[...options].map(([k, m]) => (
            <option key={k} value={k}>
              {metricTitle(m)} ({m.unit})
            </option>
          ))}
        </select>
        <button onClick={reset}>
          <RotateCcw size={15} />
          重置
        </button>
      </div>
      <TimeRange filters={filters} update={update} />
      {selected && !live && (
        <div className="scope">
          <span>
            当前网关通信 <Status value={selected.gateway_status} />
          </span>
          <span>
            当前仪器数据 <Status value={selected.data_status} />
          </span>
          <Link to={"/devices/" + encodeURIComponent(sensor)}>仪器详情 →</Link>
          <Link to={"/diagnostics?sensor_id=" + encodeURIComponent(sensor)}>接收与解析记录 →</Link>
          {selected.type === "rainfall" && <span>这里显示仪表读数。降雨增量和电压见仪器详情。</span>}
        </div>
      )}
    </>
  );
}

function Downloads({ search }) {
  return (
    <div className="query-downloads">
      <ExportCsv href={"/api/telemetry/history.csv?" + search} />
      <ExportCsv href={"/api/telemetry/export.json?" + search} format="json" label="导出数据与查询说明" />
    </div>
  );
}

export default function DataWorkspace({ mode }) {
  const [params, setParams] = useSearchParams();
  const demo = useContext(RuntimeMode) === "demo";
  const live = mode === "monitor";
  const { basis, order, refresh } = usePreferences();
  const { filters: scope, to, search } = useScope();
  const devices = useData(
    to(live ? "/dashboard/readings" : "/devices?history=1"),
    live ? Number(refresh) * 1000 : 30000,
    true,
  );
  const series = useData(live ? null : to("/telemetry/series"), 0);
  // One canonical, linkable query for records, statistics and both export formats.
  // Never carry a table offset or a chart's limit into a download.
  const filters = {
    ...scope,
    ...(basis === "measured_at" && { time_basis: basis }),
    ...(order === "asc" && { order }),
  };
  for (const k of ["sensor_id", "measurement_code", "unit", "time_basis", "from", "to", "order"])
    if (params.get(k)) filters[k] = params.get(k);
  const { sensor_id, measurement_code, unit, from, to: end } = filters;
  const current = query(filters);
  const invalid = [from, end].some((d) => d && !Number.isFinite(Date.parse(d)))
    ? "时间格式错误，请重新选择。"
    : from && end && Date.parse(from) > Date.parse(end)
      ? "开始时间不能晚于结束时间。"
      : !!measurement_code !== !!unit
        ? "请重新选择指标及单位。"
        : null;
  function update(patch) {
    setParams(query({ ...filters, ...patch }), { replace: true });
  }
  if (demo && !params.size && !live) return <Navigate replace to={"?" + demoLevelScope} />;
  return (
    <div className="data-workspace">
      <div className="query-tools">
        <div className="context-tabs">
          {monitorTabs.map(([path, title, Icon]) => (
            <Link
              key={path}
              to={path + "?" + (current || "time_basis=received_at")}
              aria-current={path === "/" + mode ? "page" : undefined}
            >
              <Icon size={17} />
              {title}
            </Link>
          ))}
        </div>
        {!invalid && <Downloads key={current} search={current} />}
      </div>
      <Panel>
        <DataFilters
          rows={devices.data || []}
          series={series.data || []}
          filters={filters}
          live={live}
          update={update}
          reset={() => setParams({ time_basis: basis, order })}
        />
        {invalid && (
          <p role="alert" className="error">
            {invalid}
          </p>
        )}
      </Panel>
      {!invalid && (
        <State state={devices}>
          {(rows) =>
            live ? (
              <>
                {!rows.length && (
                  <Panel>
                    <Empty
                      to={search ? "/research" : "/devices?add=1"}
                      action={search ? "查看安装记录" : "添加仪器"}
                    >
                      {search ? "当前范围暂无在用仪器" : "暂无已登记仪器"}
                    </Empty>
                  </Panel>
                )}
                <LiveDashboard devices={devices} rows={rows} scope={filters} />
              </>
            ) : (
              <State state={series}>
                {() =>
                  !rows.length ? (
                    <Panel>
                      <Empty
                        to={search ? "/research" : "/devices?add=1"}
                        action={search ? "查看安装记录" : "添加仪器"}
                      >
                        暂无已登记仪器
                      </Empty>
                    </Panel>
                  ) : mode !== "analysis" || (sensor_id && measurement_code && unit) ? (
                    <Results key={current + mode} filters={filters} mode={mode} />
                  ) : (
                    <Panel>
                      <Empty
                        hint="选择单台仪器、指标和单位，查看完整范围统计。"
                        to={sensor_id ? "/devices/" + encodeURIComponent(sensor_id) : undefined}
                        action="查看仪器详情"
                      >
                        选择查询范围
                      </Empty>
                    </Panel>
                  )
                }
              </State>
            )
          }
        </State>
      )}
    </div>
  );
}

function Results({ filters, mode }) {
  const [page, setPage] = useState(0),
    limit = mode === "analysis" ? 500 : 25;
  const basis = filters.time_basis || "received_at";
  const data = useData("/telemetry/history?" + query({ ...filters, limit, offset: page * limit }), 0);
  return (
    <>
      {mode === "analysis" && <Statistics filters={filters} />}
      <Panel
        title={mode === "export" ? "导出范围预览" : mode === "history" ? "有效测量记录" : "趋势与测量追溯"}
      >
        <State state={data}>
          {(d) => (
            <>
              <p className="scope-text">
                范围：{filters.from ? fmt(filters.from) : "不限起始时间"} 至{" "}
                {filters.to ? fmt(filters.to) : "不限结束时间"}；按
                {basis === "measured_at" ? "设备采集" : "服务器接收"}时间。匹配 {d.total} 条，本次显示{" "}
                {d.rows.length} 条{d.total > limit ? "；当前图表和明细为截取结果，全范围统计独立计算" : ""}。
              </p>
              {d.rows.length ? (
                <>
                  {mode !== "export" && filters.sensor_id && filters.measurement_code && filters.unit && (
                    <Trend rows={d.rows} timeBasis={basis} />
                  )}
                  <MeasurementTable rows={d.rows} />
                  {mode !== "analysis" && <Pagination data={d} page={page} setPage={setPage} />}
                </>
              ) : (
                <Empty hint="调整查询范围，或进入仪器详情检查接收和质量。">该范围暂无有效测量</Empty>
              )}
            </>
          )}
        </State>
      </Panel>
    </>
  );
}
function Statistics({ filters }) {
  const stats = useData("/telemetry/statistics?" + query(filters), 0);
  const display = (v) =>
    v == null ? "—" : displayReading(filters, v, (n) => Number(n.toPrecision(7))) + " " + filters.unit;
  return (
    <Panel title="完整查询范围统计">
      <State state={stats}>
        {(d) => (
          <>
            <div className="analysis-stats">
              <span>
                有效记录数<strong>{d.count ?? d.total}</strong>
              </span>
              <span>
                最小读数<strong>{display(d.min)}</strong>
              </span>
              <span>
                最大读数<strong>{display(d.max)}</strong>
              </span>
              <span>
                算术均值
                <strong>{d.mean_allowed ? display(d.mean) : "不适用"}</strong>
              </span>
            </div>
            <p className="notice">
              {d.mean_allowed ? "均值按记录等权计算。" : "此范围不计算均值或派生累计量。"} 指标语义：
              {(d.semantics || []).map((v) => semanticsLabels[v] || v).join("、") || "暂无数据"}。
            </p>
            <div className="scope">
              <span>设备时间缺失：{d.missing_device_time_count ?? 0} 条</span>
              <span>质量筛选排除：{d.excluded_count ?? 0} 条</span>
              <span>首条：{fmt(d.first_at)}</span>
              <span>末条：{fmt(d.last_at)}</span>
            </div>
            <details className="more-info">
              <summary>统计口径</summary>
              <p>
                设备时间缺失计数口径：{d.missing_device_time_scope}
                。质量排除口径：{d.exclusion_scope}
                。缺少设备时间的记录无法归属采集时段。
              </p>
            </details>
          </>
        )}
      </State>
    </Panel>
  );
}

function LiveDashboard({ devices, rows, scope }) {
  const sensor = scope.sensor_id;
  const matches = (m) =>
    !scope.measurement_code || (m.measurement_code === scope.measurement_code && m.unit === scope.unit);
  const visible = rows.filter(
    (r) => (!sensor || r.id === sensor) && (!scope.measurement_code || r.metrics.some(matches)),
  );
  const latest = visible
    .flatMap((r) => r.metrics.filter(matches).map((m) => m.last_valid_received_at))
    .filter(Boolean)
    .sort()
    .at(-1);
  const history = useData("/telemetry/history?" + query({ ...scope, limit: 8 }), 5000, true);
  return (
    <>
      {!!rows.length && (
        <>
          <div className="metrics-strip live-summary">
            <MetricCard
              icon={Wifi}
              label="通信在线"
              tone="forest"
              value={visible.filter((r) => r.gateway_status === "online").length}
              unit="台"
            />
            <MetricCard icon={Clock} label="最近有效接收" tone="blue" value={fmt(latest)} />
            <MetricCard
              icon={ShieldCheck}
              label="数据新鲜"
              tone="green"
              value={
                visible.filter((r) =>
                  scope.measurement_code
                    ? r.metrics.some((m) => matches(m) && m.data_status === "fresh")
                    : r.data_status === "fresh",
                ).length
              }
              unit="台"
            />
          </div>
          <div className="dashboard-grid monitor-grid">
            <LiveReadings
              key={JSON.stringify([sensor, scope.measurement_code, scope.unit])}
              rows={rows}
              stale={!!devices.error}
              reload={devices.reload}
              compact
            />
            <Recent rows={rows} monitor />
          </div>
        </>
      )}
      <Panel
        title={
          <>
            <List />
            范围内监测记录
          </>
        }
        extra={<Link to={"/history?" + query(scope)}>查看全部记录 →</Link>}
      >
        <State state={history}>
          {(d) => (d.rows.length ? <MeasurementTable rows={d.rows} /> : <Empty>暂无有效测量记录</Empty>)}
        </State>
      </Panel>
    </>
  );
}
