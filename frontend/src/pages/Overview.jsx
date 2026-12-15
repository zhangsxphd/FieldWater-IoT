import React, { useContext, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bell, CircleCheck, Map, RefreshCw, Server, Wifi } from "lucide-react";
import FieldBoard from "../components/FieldBoard.jsx";
import LiveReadings from "../components/LiveReadings.jsx";
import Trend from "../components/Trend.jsx";
import { PageHeader, MetricCard, DetailDrawer } from "../components/WorkspaceKit.jsx";
import { useFieldSnapshot } from "../components/useFieldSnapshot.js";
import { ScopeLink as Link, useScope } from "../layouts/Scope.jsx";
import { useData, State, Panel, Empty, Status, fmt, RuntimeMode, query } from "../shared.jsx";

function Metrics({ data }) {
  const [drawer, show] = useState(null);
  const { sensors, gateways, last_received_at } = data.summary;
  return <>
    <div className="metrics-strip">
      <MetricCard icon={Server} label="已登记仪器" tone="forest" value={sensors.total} to="/devices" />
      <MetricCard icon={Wifi} label="通信在线" tone="blue" value={data.communicating}
        hint="按关联网关在线的仪器数统计，点击查看网关" onClick={() => show("网关通信")} />
      <MetricCard icon={CircleCheck} label="数据正常" tone="green" value={sensors.fresh}
        hint="仪器有有效且未过期的读数" onClick={() => show("仪器数据检查")} />
      <MetricCard icon={Bell} label="待处理告警" tone="amber" value={data.pending} to="/alarms?status=open" />
    </div>
    {drawer && <DetailDrawer title={drawer} close={() => show(null)}>
      {drawer === "网关通信" ? <>
        <p>通信在线按仪器计数。共用同一网关的仪器分别计数。</p>
        <p>在线网关 {gateways.online} / {gateways.total} · 网关在线率 {gateways.online_rate == null ? "—" : (gateways.online_rate * 100).toFixed(1) + "%"}</p>
        <div className="device-list">{data.network.map(g => <div key={g.id}>
          <Link to={"/devices?tab=sensors&gateway_id=" + encodeURIComponent(g.id)}>{g.name}
            <small>{g.id} · {g.sensor_count} 台仪器 · {fmt(g.last_contact)}</small></Link><Status value={g.status} />
        </div>)}</div>
        {!data.network.length && <Empty>暂无网关通信记录</Empty>}
      </> : <>
        <p>{sensors.fresh} 台数据新鲜 · {sensors.no_data} 台无有效数据 · {sensors.stale} 台过期 · {sensors.invalid_data} 台异常 · {sensors.unverified} 台待核实 · {sensors.freshness_unconfigured} 台时效未配置</p>
        <p>范围内最近有效接收 {fmt(last_received_at)}</p>
        <div className="device-list">{data.rows.map(r => <div key={r.id}>
          <Link to={"/devices/" + encodeURIComponent(r.id)}>{r.name}<small>{r.id} · {fmt(r.last_valid_received_at)}</small></Link>
          <Status value={r.data_status} />
        </div>)}</div>
        <Link to="/diagnostics">接收诊断 →</Link>
      </>}
    </DetailDrawer>}
  </>;
}

function Recent({ rows }) {
  const { filters } = useScope();
  const [params] = useSearchParams();
  const [choice, select] = useState("");
  const options = rows.filter(r => !params.get("sensor_id") || r.id === params.get("sensor_id"))
    .flatMap(r => r.metrics.filter(m => m.latest_value != null && (!params.get("measurement_code") ||
      (m.measurement_code === params.get("measurement_code") && m.unit === params.get("unit")))).map(m => ({
    key: JSON.stringify([r.id, m.measurement_code, m.unit]), r, m,
  })));
  const selected = options.find(o => o.key === choice) ?? options[0];
  const time_basis = selected?.m.time_basis === "device_timestamp" ? "measured_at" : "received_at";
  const search = selected && query({ ...filters, sensor_id: selected.r.id, measurement_code: selected.m.measurement_code,
    unit: selected.m.unit, time_basis });
  const history = useData(search ? "/telemetry/history?" + search + "&limit=24" : null, 30000);
  return <Panel title="近期趋势" extra={search && <Link to={"/analysis?" + search}>数据分析 →</Link>}>
    {selected ? <>
      <select aria-label="趋势仪器及指标" className="trend-select" value={selected.key} onChange={e => select(e.target.value)}>
        {options.map(({key,r,m}) => <option key={key} value={key}>{r.name} · {r.id} / {m.measurement_code} ({m.unit})</option>)}
      </select>
      <State state={history}>{result => <>
        <Trend compact rows={result.rows} timeBasis={time_basis} />
        <small>按{time_basis === "measured_at" ? "设备采集" : "服务器接收"}时间 · 最近 {result.rows.length} 条有效测量</small>
      </>}</State>
    </> : <Empty hint="待核实的表显只用于现场比对">暂无可绘制的有效测量</Empty>}
  </Panel>;
}

function Attention({ rows }) {
  const needs = rows.filter(r => r.data_status !== "fresh" || r.gateway_status !== "online");
  return <Panel title="需要关注" extra={<Link to="/alarms?status=open">待处理告警 →</Link>}>
    <div className="attention-list">{needs.map(r => (
      <Link key={r.id} to={"/devices/" + encodeURIComponent(r.id)}>
        <span><strong>{r.name}</strong><small>{r.id} · {r.data_status === "unverified" ? "核对单位与现场表显" :
          r.gateway_status !== "online" ? "检查网关通信" : r.data_status === "freshness_unconfigured" ?
            "核实数据有效期" : "检查指标与接收记录"}</small></span>
        <Status value={r.gateway_status !== "online" ? r.gateway_status : r.data_status} />
      </Link>
    ))}</div>
    {!needs.length && <Empty>{rows.length ? "当前仪器通信和数据正常" : "当前范围内暂无仪器"}</Empty>}
  </Panel>;
}

function Space({ field, demo }) {
  const { data } = field;
  const { filters, search } = useScope();
  const [preview, toggle] = useState(false);
  if (data.map && filters.plot_id && !data.map.items.some(item => item.plot_id === filters.plot_id))
    return <Panel title="田块监测">所选小区尚未标在田块图上。<Link to={"/research/map/" + encodeURIComponent(data.experiment_id)}>编辑田块图 →</Link></Panel>;
  if (!data.map && data.experiments.length) return <Panel title={<><Map size={17} />田块监测</>}>
    {data.experiment_id ? <div className="space-options">
      <span>这个试验还没有绘制田块图，已安装仪器仍可查看。</span>
      <Link to={"/research/map/" + encodeURIComponent(data.experiment_id)}>编辑田块图 →</Link>
    </div> : <div className="space-options">
      <span>当前范围包括 {data.experiments.length} 个试验，请选择要查看的田块图。</span>
      <select aria-label="选择田块图" value="" onChange={e => field.select(e.target.value)}>
        <option value="">选择试验</option>
        {data.experiments.map(e => <option key={e.id} value={e.id}>{e.name} · {e.id}</option>)}
      </select>
    </div>}
  </Panel>;
  if (!data.map && !preview && (data.rows.length || filters.site_id)) return <div className="space-options blank-space">
    <Map size={18} /><span>当前范围尚未建立试验</span><Link to="/research">管理试验 →</Link>
    <button onClick={() => toggle(true)}>查看田块布局模板</button>
  </div>;
  return <>
    {data.map && !data.scope.experiment_id && data.rows.some(r => !r.installation) && <div className="map-caption">田块图仅显示当前范围内唯一的试验，仪器统计包含未安装仪器。</div>}
    <FieldBoard key={search + ":" + data.experiment_id} snapshot={field} demo={demo} />
  </>;
}

export default function Overview() {
  const mode = useContext(RuntimeMode);
  const demo = mode === "demo";
  const { search, change } = useScope();
  const field = useFieldSnapshot();
  const { data, error } = field;
  if (!data) return <><State state={field}>{() => null}</State>
    {search && error && <button onClick={() => change({})}>返回全部范围</button>}</>;
  const { rows, network } = data;
  const hasField = !!data.map && (data.stations.length > 0 || !rows.length);
  const space = <Space field={field} demo={demo} key={search} />;
  return <div className="overview" key={search}>
    <PageHeader title="首页总览">
      <span className="snapshot-time">{error ? "上次更新" : "更新于"} {fmt(data.at)}</span>
      <button onClick={field.reload} aria-label="刷新"><RefreshCw size={15}/>刷新</button>
    </PageHeader>
    {error && (!data.map || (data.scope.plot_id && !data.map.items.some(i => i.plot_id === data.scope.plot_id))) && <div role="alert" className="field-error">暂时无法刷新，保留上次结果 · {fmt(data.at)}<button onClick={field.reload}>重试</button></div>}
    <Metrics data={data} />
    {hasField && space}
    {!rows.length && <div className="field-connections">
      <Link to="/devices?tab=gateways">在线网关 <b>{data.summary.gateways.online} / {network.length}</b></Link>
      {search ? <><Link to="/research">登记安装记录 →</Link><button onClick={() => change({})}>查看全部范围</button></> :
        <Link to="/devices?add=1">添加仪器 →</Link>}
      <Link to="/diagnostics">接收诊断 →</Link>
      {mode === "live" && <details className="demo-entry"><summary>本地演示</summary>
        <p>运行 <code>npm run demo --prefix frontend</code> 后，<a href="http://127.0.0.1:5182/">打开演示平台 ↗</a></p>
      </details>}
    </div>}
    {(!demo || !data.map) && <LiveReadings rows={rows} reload={field.reload} stale={!!error} />}
    {!hasField && space}
    {!!rows.length && <div className="dashboard-grid"><Recent rows={rows} /><Attention rows={rows} /></div>}
  </div>;
}
