import LiveReadings from "../components/LiveReadings.jsx";
import React, { useContext } from "react";
import FieldBoard from "../components/FieldBoard.jsx";
import { useFieldSnapshot } from "../components/useFieldSnapshot.js";
import { Link } from "react-router-dom";
import { Waves, Droplets, CloudRain } from "lucide-react";
import {
  useData,
  State,
  Panel,
  Empty,
  Status,
  fmt,
  RuntimeMode,
  query,
} from "../shared.jsx";
export default function Overview() {
  const mode = useContext(RuntimeMode);
  const demo = mode === "demo";
  const field = useFieldSnapshot();
  const summary = useData("/dashboard/summary"),
    sensors = useData(demo ? "/devices" : "/dashboard/readings", demo ? 30000 : 5000, !demo),
    gateways = useData("/gateways");
  function refresh() {
    field.reload();
    summary.reload();
    sensors.reload();
    gateways.reload();
  }
  return (
    <>
      {!demo && <State state={sensors}>
        {rows => <LiveReadings rows={rows} reload={sensors.reload} />}
      </State>}
      {field.data ? (
        <FieldBoard key={field.data.experiment_id} snapshot={field} demo={demo} refresh={refresh} />
      ) : field.error ? (
        <p className="field-error" role="alert">田块图暂不可用。<button onClick={field.reload}>重试</button></p>
      ) : <p role="status">正在读取田块图…</p>}
      <State state={summary}>
        {(d) => !d.gateways.total && !d.sensors.total ? (
          <div className="field-connections">
            <Link to="/devices?tab=gateways">在线网关 <b>{d.gateways.online} / {d.gateways.total}</b></Link>
            <Link to="/devices?tab=sensors">已登记仪器 <b>{d.sensors.total}</b></Link>
            <Link to="/devices?add=1">添加仪器 →</Link>
            <Link to="/diagnostics">接收诊断 →</Link>
            {mode === "live" && <details className="demo-entry">
              <summary>本地演示</summary>
              <p>运行 <code>npm run demo --prefix frontend</code> 后，<a href="http://127.0.0.1:5182/">打开演示平台 ↗</a></p>
            </details>}
          </div>
        ) : (
          <>
            <Panel>
              <div className="stats-grid">
                {[
                  ["在线网关", d.gateways.online],
                  ["网关总数", d.gateways.total],
                  [
                    "网关在线率",
                    d.gateways.online_rate == null
                      ? "—"
                      : (100 * d.gateways.online_rate).toFixed(1) + "%",
                  ],
                  ["已登记仪器", d.sensors.total],
                ].map(([label, value]) => (
                  <div className="stat" key={label}>
                    <span>{label}</span>
                    <b>{value}</b>
                  </div>
                ))}
              </div>
              <div className="summary-foot">
                仪器：{d.sensors.fresh} 台数据新鲜 · {d.sensors.no_data}{" "}
                台无有效数据 · {d.sensors.stale} 台过期 ·{" "}
                {d.sensors.invalid_data} 台数据异常 · {d.sensors.unverified} 台待核实 ·{" "}
                {d.sensors.freshness_unconfigured} 台时效未配置
              </div>
            </Panel>
            <p className="scope-text">
              最后有效数据接收：
              {d.last_received_at ? fmt(d.last_received_at) : "暂无已核实数据"}
            </p>
          </>
        )}
      </State>
      {demo && !field.data?.map && sensors.data?.length > 0 && <State state={sensors}>
        {(rows) => (
          <div className="measure-grid" aria-label="独立仪器读数">
            {[
              ["water_level", "水位监测", Waves],
              ["electromagnetic_flow", "流量监测", Droplets],
              ["rainfall", "雨量监测", CloudRain],
            ].map(([type, title, Icon]) => {
              const found = rows.filter((r) => r.type === type);
              const device = found.filter(s => s.last_valid_at).sort((a, b) => b.last_valid_at.localeCompare(a.last_valid_at))[0] || found[0];
              if (!device) return null;
              const metrics = device.metrics.filter(m => m.latest_value != null);
              const metric = metrics.find(m => m.semantics === "instantaneous") || metrics[0];
              const total = metrics.find(m => m !== metric && m.semantics === "cumulative");
              const scope = metric && query({ sensor_id: device.id, measurement_code: metric.measurement_code,
                unit: metric.unit, time_basis: metric.time_basis === "device_timestamp" ? "measured_at" : "received_at" });
              return (
                <section className="metric" key={type}>
                  <span className={"metric-icon " + type}><Icon /></span>
                  <div>
                    <h2>{title}</h2>
                    {metric ? <>
                      <div className="metric-value">{metric.latest_value} <small>{metric.unit}</small></div>
                      <p>{device.name} · 最近有效{metric.measurement_code}</p>
                      {total && <p>最近有效{total.measurement_code} {total.latest_value} {total.unit}
                        {total.data_status !== "fresh" && <Status value={total.data_status} />}</p>}
                      {metric.data_status !== "fresh" && <Status value={metric.data_status} />}
                    </> : <div className="no-value">暂无有效读数</div>}
                    <Link to={scope ? "/monitor?" + scope : "/devices/" + encodeURIComponent(device.id)}>
                      {scope ? "查看指标趋势 →" : "查看仪器 →"}
                    </Link>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </State>}
      {(sensors.data?.length > 0 || sensors.error) && <Panel
        title="需要关注"
        extra={<Link to="/alarms?status=open">待处理告警 →</Link>}
      >
        <State state={sensors}>
          {(rows) => {
            const needs = rows.filter((r) => r.data_status !== "fresh");
            return needs.length ? (
              <div className="attention-list">
                {needs.map((s) => (
                  <Link key={s.id} to={"/devices/" + encodeURIComponent(s.id)}>
                    <span>
                      <strong>{s.name}</strong>
                      <small>
                        {s.data_status === "unverified" ? "核对单位与现场表显" : s.data_status === "no_data"
                          ? "查看指标定义与接收证据"
                          : s.data_status === "freshness_unconfigured"
                            ? "核实并配置数据有效期"
                            : "查看异常指标及原始记录"}
                      </small>
                    </span>
                    <Status value={s.data_status} />
                    <span aria-hidden="true">→</span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="scope-text">
                {rows.length
                  ? "仪器数据状态正常"
                  : "暂无已登记仪器"}
              </p>
            );
          }}
        </State>
      </Panel>}
      {(gateways.data?.length > 0 || gateways.error || sensors.data?.length > 0) && <div className="dashboard-grid">
        <Panel title="网关通信">
          <State state={gateways}>
            {(rows) =>
              rows.length ? (
                <div className="device-list">
                  {rows.map((g) => (
                    <div key={g.id}>
                      <span>
                        <Link
                          to={
                            "/devices?tab=sensors&gateway_id=" +
                            encodeURIComponent(g.id)
                          }
                        >
                          {g.name}
                        </Link>
                        <small>
                          {g.id} · {g.sensor_count} 台仪器
                        </small>
                      </span>
                      <Status value={g.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <Empty to="/devices?add=1" action="添加仪器">
                  暂无网关通信记录
                </Empty>
              )
            }
          </State>
        </Panel>
        <Panel
          title="仪器数据检查"
          extra={<Link to="/diagnostics">接收诊断 →</Link>}
        >
          <State state={sensors}>
            {(rows) =>
              rows.length ? (
                <div className="device-list">
                  {rows.map((s) => (
                    <div key={s.id}>
                      <span>
                        <Link to={"/devices/" + encodeURIComponent(s.id)}>
                          {s.name}
                        </Link>
                        <small>
                          最近有效接收 {fmt(s.last_valid_received_at)}
                        </small>
                      </span>
                      <Status value={s.data_status} />
                    </div>
                  ))}
                </div>
              ) : (
                <Empty hint="同网关内每台仪器分别判断，不会共享数据状态。">
                  暂无已登记仪器
                </Empty>
              )
            }
          </State>
        </Panel>
      </div>}
    </>
  );
}
