import { MetricCard } from "../components/WorkspaceKit.jsx";
import { monitorTabs } from "../layouts/AppLayout.jsx";
import { Recent } from "./Overview.jsx";
import { Wifi, Clock, ShieldCheck, List } from "lucide-react";
import { Link } from "react-router-dom";
import { ScopeBar, useScope } from "../layouts/Scope.jsx";
import LiveReadings from "../components/LiveReadings.jsx";
import React, { useContext, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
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
  types,
  query,
  localInput,
  semanticsLabels,
  fmt,
} from "../shared.jsx";
import Trend from "../components/Trend.jsx";
import { demoLevelScope } from "../components/DemoWorkspace.jsx";
export default function DataWorkspace({ mode }) {
  const [params, setParams] = useSearchParams();
  const demo = useContext(RuntimeMode) === "demo";
  const live = mode === "monitor";
  const { filters, to, search } = useScope();
  const devices = useData(to(live ? "/dashboard/readings" : "/devices?history=1"), live ? 5000 : 30000, true);
  const series = useData(live ? null : to("/telemetry/series"), 0);
  const sensor = params.get("sensor_id") || "",
    code = params.get("measurement_code") || "",
    unit = params.get("unit") || "";
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [draft, setDraft] = useState(null);
  const pending = draft === params;
  const options = series.data?.filter((r) => r.sensor_id === sensor) || [],
    selected = devices.data?.find((r) => r.id === sensor);
  function apply(e) {
    e.preventDefault();
    setError("");
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (mode === "analysis" && (!v.sensor_id || !v.series)) {
      setError("请选择仪器及其已有的有效指标。");
      return;
    }
    const [measurement_code, unit] = v.series ? JSON.parse(v.series) : [];
    for (const k of ["from", "to"]) if (v[k]) v[k] = new Date(v[k]).toISOString();
    if (v.from && v.to && v.from > v.to) {
      setError("开始时间不能晚于结束时间。");
      return;
    }
    delete v.series;
    const next = query({ ...filters, ...v, measurement_code, unit });
    setDraft(null);
    if (next === params.toString()) refresh((n) => n + 1);
    else setParams(next);
  }
  if (demo && !params.size && !live) return <Navigate replace to={"?" + demoLevelScope} />;
  return (
    <>
      <div className="choice-tabs context-tabs">
        {monitorTabs.map(([path, title, Icon]) => (
          <Link
            key={path}
            to={path + "?" + params.toString()}
            aria-current={path === "/" + mode ? "page" : undefined}
          >
            <Icon size={18} />
            {title}
          </Link>
        ))}
      </div>
      <div className="local-range">
        <ScopeBar />
      </div>
      <State state={devices}>
        {(rows) =>
          live && !rows.length ? (
            <Panel>
              <Empty
                to={search ? "/research" : "/devices?add=1"}
                action={search ? "查看安装记录" : "添加仪器"}
              >
                {search ? "当前范围暂无在用仪器" : "暂无已登记仪器"}
              </Empty>
            </Panel>
          ) : live ? (
            <>
              <LiveDashboard key={search} devices={devices} rows={rows} params={params} />
            </>
          ) : (
            <State state={series}>
              {() =>
                rows.length ? (
                  <>
                    <Panel
                      title="查询范围"
                      extra={
                        <details className="more-info inline-help">
                          <summary>时间口径</summary>
                          <p>
                            输入按本地时间，导出使用 UTC。缺少设备时间的记录不参与采集时间查询和试验归属。
                          </p>
                        </details>
                      }
                    >
                      <form
                        onSubmit={apply}
                        onChange={(e) => {
                          if (e.target.name !== "sensor_id") setDraft(params);
                        }}
                        className="filters measurement-filters"
                        key={params.toString()}
                      >
                        <label>
                          仪器
                          <select
                            name="sensor_id"
                            required={mode === "analysis"}
                            value={sensor}
                            onChange={(e) => {
                              const next = new URLSearchParams(params);
                              next.set("sensor_id", e.target.value);
                              next.delete("measurement_code");
                              next.delete("unit");
                              setParams(next);
                            }}
                          >
                            <option value="">{mode === "analysis" ? "选择仪器" : "全部仪器"}</option>
                            {rows.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name} · {types[d.type]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          指标及单位
                          <select
                            name="series"
                            required={mode === "analysis"}
                            defaultValue={code ? JSON.stringify([code, unit]) : ""}
                          >
                            <option value="">
                              {mode !== "analysis"
                                ? "全部指标"
                                : options.length
                                  ? "选择指标"
                                  : "尚无有效指标"}
                            </option>
                            {options.map((r) => (
                              <option
                                key={JSON.stringify([r.measurement_code, r.unit])}
                                value={JSON.stringify([r.measurement_code, r.unit])}
                              >
                                {r.measurement_code} ({r.unit})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          时间口径
                          <select name="time_basis" defaultValue={params.get("time_basis") || "received_at"}>
                            <option value="received_at">服务器接收时间</option>
                            <option value="measured_at">设备采集时间</option>
                          </select>
                        </label>
                        <label>
                          开始时间（本地）
                          <input
                            name="from"
                            type="datetime-local"
                            defaultValue={localInput(params.get("from"))}
                          />
                        </label>
                        <label>
                          结束时间（本地）
                          <input
                            name="to"
                            type="datetime-local"
                            defaultValue={localInput(params.get("to"))}
                          />
                        </label>
                        <label>
                          排序
                          <select name="order" defaultValue={params.get("order") || "desc"}>
                            <option value="desc">最新优先</option>
                            <option value="asc">最早优先</option>
                          </select>
                        </label>
                        <button className="primary">查询</button>
                      </form>
                      {error && (
                        <p role="alert" className="error">
                          {error}
                        </p>
                      )}
                      {selected && (
                        <div className="scope">
                          <span>
                            当前网关通信 <Status value={selected.gateway_status} />
                          </span>
                          <span>
                            当前仪器数据 <Status value={selected.data_status} />
                          </span>
                          <Link to={"/devices/" + encodeURIComponent(sensor)}>仪器详情 →</Link>
                          <Link to={"/diagnostics?sensor_id=" + encodeURIComponent(sensor)}>
                            接收与解析记录 →
                          </Link>
                        </div>
                      )}
                      {selected?.type === "rainfall" && (
                        <p className="notice">
                          这里显示仪表读数。带时间的雨量计总组读数可在
                          <Link to={"/devices/" + encodeURIComponent(sensor)}>仪器详情</Link>
                          查看降雨增量和电压。
                        </p>
                      )}
                    </Panel>
                    {pending ? (
                      <p role="status" className="notice">
                        查询条件已更改，点击「查询」更新结果及导出范围。
                      </p>
                    ) : mode !== "analysis" || (sensor && code) ? (
                      <Results key={params.toString() + mode + revision} params={params} mode={mode} />
                    ) : (
                      <Panel>
                        <Empty
                          hint={
                            sensor && !options.length
                              ? "尚无通过验证的测量，可先检查原始接收记录和失败原因。"
                              : "选择仪器、指标与单位后开始查询。"
                          }
                          to={sensor ? "/devices/" + encodeURIComponent(sensor) : undefined}
                          action="查看仪器详情"
                        >
                          {sensor && !options.length ? "暂无有效测量记录" : "选择查询范围"}
                        </Empty>
                      </Panel>
                    )}
                  </>
                ) : (
                  <Panel>
                    <Empty
                      to={search ? "/research" : "/devices?add=1"}
                      action={search ? "查看安装记录" : "添加仪器"}
                      hint={search ? "历史数据按采集时的安装记录查询。" : "登记仪器后即可查看接收记录。"}
                    >
                      暂无已登记仪器
                    </Empty>
                  </Panel>
                )
              }
            </State>
          )
        }
      </State>
    </>
  );
}
function Results({ params, mode }) {
  const [page, setPage] = useState(0),
    limit = mode === "analysis" ? 500 : 25;
  const filters = Object.fromEntries(params),
    basis = filters.time_basis || "received_at";
  const data = useData("/telemetry/history?" + query({ ...filters, limit, offset: page * limit }), 0);
  return (
    <>
      {mode === "analysis" && <Statistics filters={filters} />}
      <Panel
        title={mode === "export" ? "导出范围预览" : mode === "history" ? "有效测量记录" : "趋势与测量追溯"}
        extra={
          <div className="row-actions">
            <ExportCsv href={"/api/telemetry/history.csv?" + query(filters)} />
            <ExportCsv
              href={"/api/telemetry/export.json?" + query(filters)}
              format="json"
              label="导出数据与查询说明"
            />
          </div>
        }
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
  const display = (v) => (v == null ? "—" : Number(v.toPrecision(7)) + " " + filters.unit);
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

function LiveDashboard({ devices, rows, params }) {
  const sensor = params.get("sensor_id");
  const visible = rows.filter(
    (r) =>
      (!sensor || r.id === sensor) &&
      (!params.get("measurement_code") ||
        r.metrics.some(
          (m) => m.measurement_code === params.get("measurement_code") && m.unit === params.get("unit"),
        )),
  );
  const latest = visible
    .map((r) => r.last_valid_received_at)
    .filter(Boolean)
    .sort()
    .at(-1);
  const { filters } = useScope();
  const scope = {
    ...filters,
    sensor_id: sensor,
    measurement_code: params.get("measurement_code"),
    unit: params.get("unit"),
  };
  const history = useData("/telemetry/history?" + query({ ...scope, limit: 8 }), 5000, true);
  return (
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
          value={visible.filter((r) => r.data_status === "fresh").length}
          unit="台"
        />
      </div>
      <div className="dashboard-grid monitor-grid">
        <LiveReadings rows={rows} stale={!!devices.error} reload={devices.reload} compact />
        <Recent rows={rows} monitor />
      </div>
      <Panel
        title={
          <>
            <List />
            最近监测记录
          </>
        }
        extra={<Link to={"/export?" + query(scope)}>数据导出 →</Link>}
      >
        <State state={history}>
          {(d) => (d.rows.length ? <MeasurementTable rows={d.rows} /> : <Empty>暂无有效测量记录</Empty>)}
        </State>
      </Panel>
    </>
  );
}
