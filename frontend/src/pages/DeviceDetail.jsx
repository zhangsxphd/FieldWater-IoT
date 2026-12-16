import { displayReading } from "../labels.js";
import {
  Activity,
  FileText,
  Gauge,
  Settings2,
  TrendingUp,
  Wrench,
  Waves,
  PlayCircle,
  Clock,
  Wifi,
  List,
  Link2,
  CloudRain,
} from "lucide-react";
import { MetricCard, FormDialog } from "../components/WorkspaceKit.jsx";
import { PageTools } from "../layouts/AppLayout.jsx";
import DeleteDevice from "../components/DeleteDevice.jsx";
import Trend from "../components/Trend.jsx";
import { Link, useNavigate } from "react-router-dom";
import AddInstrument, { MqttAccount } from "../components/AddInstrument.jsx";
import DtuManagement from "../components/DtuManagement.jsx";
import RainPanel from "../components/RainPanel.jsx";
import FlowConnection from "../components/FlowConnection.jsx";
import { PlateManager } from "./Nameplates.jsx";
import { readInstrument } from "../components/instrumentRead.js";
import React, { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  useData,
  State,
  Panel,
  MeasurementTable,
  Empty,
  Status,
  Refresh,
  fmt,
  types,
  query,
  post,
  semanticsLabels,
} from "../shared.jsx";
export default function DeviceDetail() {
  const { id } = useParams();
  const data = useData("/devices/" + encodeURIComponent(id), 30000, true);
  return <State state={data}>{(d) => <Device key={d.id} d={d} data={data} />}</State>;
}

const tabs = [
  ["overview", "运行概况", Gauge],
  ["history", "历史数据", TrendingUp],
  ["parameters", "参数设置", Settings2],
  ["archive", "设备档案", FileText],
  ["maintenance", "高级维护", Wrench],
];

import { metricTitle } from "../components/LiveReadings.jsx";
function Device({ d, data }) {
  const [params, setParams] = useSearchParams();
  const [editing, edit] = useState(false);
  const navigate = useNavigate();
  const tab = params.get("tab") || "overview";
  const [feedback, setFeedback] = useState(null);
  const busy = feedback?.busy;
  const current = d.installations.find(
    (r) => Date.parse(r.start_at) <= Date.now() && (!r.end_at || Date.parse(r.end_at) > Date.now()),
  );
  const sensor = query({ sensor_id: d.id });
  const Icon = d.type === "rainfall" ? CloudRain : Waves;
  const metric = d.metrics?.find((m) => m.latest_value != null || m.preview);
  const profileLink = "/maintenance/profiles?" + sensor;
  async function read() {
    if (busy) return;
    setFeedback({ busy: true });
    try {
      await readInstrument(d);
      setFeedback({ message: "已收到仪表回复。" });
      data.reload();
    } catch (e) {
      setFeedback({ error: e.message });
    }
  }
  return (
    <div className="device-detail-page">
      <PageTools>
        <Link to={"/devices?" + query({ focus: d.id })}>返回设备管理</Link>
        <Refresh onClick={data.reload} />
      </PageTools>
      <Panel>
        {editing && (
          <AddInstrument
            device={d}
            close={() => edit(false)}
            reload={() => {
              edit(false);
              data.reload();
            }}
          />
        )}
        <div
          className="device-banner"
          onDoubleClick={(event) => {
            if (!event.target.closest("button,a")) edit(true);
          }}
        >
          <span className="kpi-icon forest">
            <Icon size={30} />
          </span>
          <div>
            <h2>
              {d.name} <Status value={d.gateway_status} />
            </h2>
            <div className="scope">
              {types[d.type]} · {d.device_code}　{current?.plot_name || "未安装"}　
              {d.location !== current?.plot_name && d.location}　
              {/^\d{15}$/.test(d.gateway_id) ? "IMEI" : "网关"} {d.gateway_id}
            </div>
          </div>
          <div className="row-actions">
            {(d.flow || d.rain) && (
              <button className="primary" disabled={busy} onClick={read}>
                <PlayCircle size={17} />
                {busy ? "正在读表…" : "立即读取"}
              </button>
            )}
            <Link className="secondary" to={"/monitor?" + sensor}>
              查看监测
            </Link>
            <button onClick={() => edit(true)}>修改仪器</button>
            <DeleteDevice
              device={d}
              disabled={busy || !!data.error}
              onChange={() => navigate("/devices", { replace: true })}
            />
          </div>
        </div>
        {feedback?.error && (
          <p className="error" role="alert">
            {feedback.error}
          </p>
        )}
        {feedback?.message && (
          <p className="success" role="status">
            {feedback.message}
          </p>
        )}
      </Panel>
      <div className="choice-tabs">
        {tabs.map(([key, label, Symbol]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setParams({ tab: key })}>
            <Symbol size={19} />
            {label}
          </button>
        ))}
      </div>
      {tab === "overview" && (
        <div className="dashboard-grid">
          <div>
            <div className="metrics-strip device-metrics">
              {metric && (
                <MetricCard
                  icon={Icon}
                  tone="forest"
                  label={
                    metricTitle(metric) +
                    (metric.preview ? " · 待核实" : metric.data_status === "fresh" ? "" : " · 上次有效")
                  }
                  value={displayReading(metric, metric.preview?.value ?? metric.latest_value)}
                  unit={metric.unit}
                />
              )}
              <MetricCard
                icon={Wifi}
                tone="blue"
                label="网关通信"
                value={<Status value={d.gateway_status} />}
              />
              <MetricCard
                icon={Activity}
                tone="forest"
                label="仪器数据"
                value={<Status value={d.data_status} />}
              />
              <MetricCard
                icon={Clock}
                tone="amber"
                label="定时采集"
                value={
                  (d.flow || d.rain)?.interval_minutes
                    ? (d.flow || d.rain).interval_minutes + " 分钟"
                    : d.flow || d.rain
                      ? "仅手动"
                      : "—"
                }
              />
            </div>
            <DeviceHistory d={d} compact />
          </div>
          <div>
            <Panel
              title={
                <>
                  <Activity />
                  设备状态
                </>
              }
            >
              <dl className="compact-dl">
                <dt>关联网关</dt>
                <dd>{d.gateway?.name || d.gateway_name}</dd>
                <dt>最近通信</dt>
                <dd>{fmt(d.gateway?.last_contact)}</dd>
                <dt>有效接收</dt>
                <dd>{fmt(d.last_valid_received_at)}</dd>
                <dt>通信方式</dt>
                <dd>{d.gateway?.transport || "—"}</dd>
                <dt>协议版本</dt>
                <dd>{d.profiles[0]?.version || "—"}</dd>
              </dl>
            </Panel>
            <Panel
              title={
                <>
                  <Link2 />
                  快捷操作
                </>
              }
            >
              <div className="quick-links">
                <Link to={"/history?" + sensor}>查看历史趋势</Link>
                <Link to={profileLink}>协议档案</Link>
                <Link to={"/diagnostics?" + sensor}>接收诊断</Link>
                <button onClick={() => setParams({ tab: "archive" })}>查看安装履历</button>
              </div>
            </Panel>
            <Panel
              title="告警与处置"
              extra={<Link to={"/alarms?" + query({ sensor_id: d.id })}>处理告警 →</Link>}
            >
              {d.alarms?.length ? (
                <div className="device-list">
                  {d.alarms.slice(0, 5).map((a) => (
                    <div key={a.id}>
                      <span>
                        {a.message}
                        <small>{fmt(a.raised_at)}</small>
                      </span>
                      <Status value={a.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <Empty hint="规则依据真实通信及数据状态判断；没有接收记录不意味着测量正常。">
                  暂无关联告警
                </Empty>
              )}
            </Panel>
          </div>
        </div>
      )}
      {tab === "overview" && <Indicators d={d} />}
      {tab === "history" && <DeviceHistory d={d} />}
      {tab === "parameters" && (
        <>
          <Panel title="仪器参数" extra={<Link to={profileLink}>管理协议档案 →</Link>}>
            <dl className="compact-dl">
              <dt>厂家</dt>
              <dd>{d.manufacturer || "—"}</dd>
              <dt>型号</dt>
              <dd>{d.model || "—"}</dd>
              <dt>默认数据时效</dt>
              <dd>{d.freshness_seconds ? d.freshness_seconds + " 秒" : "未配置"}</dd>
              <dt>安装位置</dt>
              <dd>{d.location || "—"}</dd>
            </dl>
            <Link to={"/devices?edit=" + encodeURIComponent(d.id)}>编辑参数 →</Link>
          </Panel>
          <Indicators d={d} />
        </>
      )}
      {tab === "archive" && (
        <>
          <PlateManager sensor={d} reload={data.reload} />
          <Panel
            title="试验安装履历"
            extra={<Link to={"/research?" + query({ sensor_id: d.id })}>管理安装记录 →</Link>}
          >
            {d.installations?.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>试验 / 小区</th>
                      <th>处理</th>
                      <th>生效起止</th>
                      <th>数据</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.installations.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {r.experiment_name}
                          <small>{r.plot_name}</small>
                        </td>
                        <td>{r.treatment || "未记录"}</td>
                        <td>
                          {fmt(r.start_at)}
                          <small>至 {r.end_at ? fmt(r.end_at) : "尚未结束"}</small>
                        </td>
                        <td>
                          <Link
                            to={
                              "/history?" +
                              query({
                                sensor_id: d.id,
                                experiment_id: r.experiment_id,
                                plot_id: r.plot_id,
                                time_basis: "measured_at",
                                from: r.start_at,
                                to: r.end_at,
                              })
                            }
                          >
                            查看对应数据 →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty hint="仪器迁移时结束旧安装记录，再建立新记录，保留过去数据的归属。">
                暂无试验安装记录
              </Empty>
            )}
          </Panel>
        </>
      )}
      {tab === "maintenance" && (
        <>
          <Panel title="通信与诊断">
            <div className="row-actions">
              <Link to={profileLink}>协议档案</Link>
              <Link to={"/diagnostics?" + sensor}>接收记录</Link>
              <Link to={"/diagnostics?tab=events&" + query({ gateway_id: d.gateway_id })}>通信事件</Link>
            </div>
          </Panel>
          {d.mqtt_group === "flow" && <FlowConnection sensor={d} reload={data.reload} />}
          {(d.rain || d.water_management) && <DtuManagement key={"dtu:" + d.id} sensor={d} />}
          {d.rain && <RainPanel key={d.id} sensor={d} reload={data.reload} />}
          {d.mqtt_group === "rain" && (
            <Panel title="雨量计总组">
              <MqttAccount key={d.id} id={d.id} state={d.mqtt_setup} group="rain" />
              <p>SN-YL-N01-3006 · 站号 1 · RS485 透传 · 4800、8N1</p>
              <p className="note">原始表值长期保留，查询不会清零。无采集时间的透传读数仅供现场比对。</p>
              <Link to="/maintenance/mqtt?group=rain">查看雨量计总组 →</Link>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function DeviceHistory({ d, compact }) {
  const [key, choose] = useState("");
  const metrics = d.metrics.filter((m) => m.latest_value != null);
  const encode = (m) => JSON.stringify([m.measurement_code, m.unit]);
  const metric = metrics.find((m) => encode(m) === key) || metrics[0];
  const basis = metric?.time_basis === "device_timestamp" ? "measured_at" : "received_at";
  const filters = query({
    sensor_id: d.id,
    measurement_code: metric?.measurement_code,
    unit: metric?.unit,
    time_basis: basis,
  });
  const history = useData(metric ? "/telemetry/history?" + filters + "&limit=100" : null, 30000, true);
  return (
    <>
      <Panel
        title={
          <>
            <TrendingUp />
            近期趋势
          </>
        }
        extra={
          metric && (
            <select aria-label="趋势指标" value={encode(metric)} onChange={(e) => choose(e.target.value)}>
              {metrics.map((m) => (
                <option key={encode(m)} value={encode(m)}>
                  {m.measurement_code} ({m.unit})
                </option>
              ))}
            </select>
          )
        }
      >
        {metric ? (
          <State state={history}>{(result) => <Trend rows={result.rows} compact timeBasis={basis} />}</State>
        ) : (
          <Empty hint="待核实读数仅供现场比对">暂无有效测量记录</Empty>
        )}
      </Panel>
      <Panel
        title={
          <>
            <List />
            最近采集记录
          </>
        }
        extra={<Link to={"/history?" + filters}>全部历史 →</Link>}
      >
        {history.data?.rows.length ? (
          <MeasurementTable compact={compact} rows={history.data.rows.slice(0, compact ? 5 : 25)} />
        ) : (
          <Empty>暂无有效测量记录</Empty>
        )}
      </Panel>
    </>
  );
}

function Indicators({ d }) {
  return (
    <Panel title="指标状态">
      {d.metrics?.length ? (
        <div className="indicator-grid">
          {d.metrics.map((m) => (
            <article className="indicator" key={JSON.stringify([m.measurement_code, m.unit])}>
              <div className="indicator-head">
                <strong>{m.measurement_code}</strong>
                <Status value={m.data_status} />
              </div>
              <div className="indicator-value">
                {displayReading(m, m.preview?.value ?? m.latest_value)}
                <span>{m.unit}</span>
              </div>
              <p>
                {m.preview
                  ? "待现场核实，暂不计入统计"
                  : m.latest_value == null
                    ? "暂无有效测量"
                    : "最近有效值；状态异常时不代表当前实测值"}
              </p>
              <dl className="compact-dl">
                <dt>指标语义</dt>
                <dd>{semanticsLabels[m.semantics] || "待核实"}</dd>
                <dt>数据时间</dt>
                <dd>{fmt(m.preview?.received_at ?? m.last_valid_at)}</dd>
                <dt>时效依据</dt>
                <dd>
                  {m.preview
                    ? "服务器接收时间"
                    : m.time_basis === "device_timestamp"
                      ? "设备采集时间"
                      : m.time_basis === "received_at"
                        ? "接收时间（设备时间缺失）"
                        : "暂无有效记录"}
                </dd>
                <dt>有效值档案</dt>
                <dd>{d.profiles.find((p) => p.id === m.latest_profile_id)?.version || "未记录"}</dd>
                <dt>当前时效配置</dt>
                <dd>{d.profiles.find((p) => p.id === m.freshness_profile_id)?.version || "仪器默认配置"}</dd>
                <dt>数据有效期</dt>
                <dd>
                  {m.freshness_seconds ? m.freshness_seconds + " 秒" : "未配置"}
                  {m.required ? " · 必需指标" : ""}
                </dd>
              </dl>
              <div className="row-actions">
                <Link
                  to={
                    "/monitor?" +
                    query({
                      sensor_id: d.id,
                      measurement_code: m.measurement_code,
                      unit: m.unit,
                      time_basis: "received_at",
                    })
                  }
                >
                  趋势与历史 →
                </Link>
                {m.latest_valid_raw_id && (
                  <Link to={"/diagnostics?raw_id=" + m.latest_valid_raw_id}>
                    有效值来源 #{m.latest_valid_raw_id}
                  </Link>
                )}
                {m.last_raw_id && m.last_raw_id !== m.latest_valid_raw_id && (
                  <Link to={"/diagnostics?raw_id=" + m.last_raw_id}>最近解码记录 #{m.last_raw_id}</Link>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty hint="创建有依据的指标档案，或在真实接收后查看各指标状态。没有测量时不生成读数。">
          尚无指标记录
        </Empty>
      )}
    </Panel>
  );
}
export function ProtocolPanel({ d, data }) {
  const [showProfile, setShowProfile] = useState(false),
    [saved, setSaved] = useState("");
  return (
    <>
      {d.type === "electromagnetic_flow" && d.mqtt_group !== "flow" && (
        <FlowConnection sensor={d} reload={data.reload} />
      )}
      <Panel
        title="协议与指标档案"
        extra={
          <button
            onClick={() => {
              setShowProfile(!showProfile);
              setSaved("");
            }}
          >
            {showProfile ? "取消新增" : "新增档案版本"}
          </button>
        }
      >
        {saved && (
          <p role="status" className="success">
            {saved}
          </p>
        )}
        {showProfile && (
          <ProfileForm
            close={() => setShowProfile(false)}
            sensorId={d.id}
            onSaved={() => {
              setShowProfile(false);
              setSaved("档案版本已保存，历史解析结果保持不变。");
              data.reload();
            }}
          />
        )}
        {d.profiles?.length ? (
          <div className="profile-list">
            {d.profiles.map((p) => (
              <details key={p.id}>
                <summary>
                  <strong>版本 {p.version}</strong>
                  <span>
                    {p.protocol_name || "协议待核实"} · {fmt(p.created_at)}
                  </span>
                </summary>
                <dl className="compact-dl">
                  <dt>解析程序版本</dt>
                  <dd>{p.parser_version || "未记录"}</dd>
                  <dt>校准版本</dt>
                  <dd>{p.calibration_version || "未记录"}</dd>
                  <dt>证据说明</dt>
                  <dd>{p.evidence_ref || "尚未提供"}</dd>
                </dl>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>指标</th>
                        <th>单位</th>
                        <th>语义</th>
                        <th>时效</th>
                        <th>必需</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(p.definitions || []).map((m) => (
                        <tr key={JSON.stringify([m.measurement_code, m.unit])}>
                          <td>{m.measurement_code}</td>
                          <td>{m.unit}</td>
                          <td>{semanticsLabels[m.semantics]}</td>
                          <td>{m.freshness_seconds ? m.freshness_seconds + " 秒" : "沿用仪器配置"}</td>
                          <td>{m.required ? "是" : "否"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          </div>
        ) : (
          !showProfile && (
            <Empty hint="未知参数保留空缺。不要用其他型号的寄存器、倍率或单位代替实际依据。">
              暂无版本化档案
            </Empty>
          )
        )}
      </Panel>
      <Indicators d={d} />
      <Link to={"/devices/" + encodeURIComponent(d.id)}>设备详情 →</Link>
    </>
  );
}
function ProfileForm({ sensorId, onSaved, close }) {
  const [count, setCount] = useState(1),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = Object.fromEntries(
      ["version", "protocol_name", "parser_version", "calibration_version", "evidence_ref"].map((k) => [
        k,
        f.get(k) || null,
      ]),
    );
    body.definitions = Array.from({ length: count }, (_, i) => ({
      measurement_code: f.get("code_" + i),
      unit: f.get("unit_" + i),
      semantics: f.get("semantics_" + i),
      required: f.has("required_" + i),
      freshness_seconds: f.get("freshness_" + i) ? Number(f.get("freshness_" + i)) : null,
    }));
    try {
      await post("/devices/" + encodeURIComponent(sensorId) + "/profiles", body);
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormDialog title="新增档案版本" close={close} saving={busy}>
      <form className="profile-form" onSubmit={submit}>
        <p className="form-note">按已核实的协议填写。新版本只用于后续报文，已保存的版本及解析结果将保留。</p>
        <div className="form-grid">
          {[
            ["version", "档案版本 *", true],
            ["protocol_name", "协议名称"],
            ["parser_version", "解析程序版本"],
            ["calibration_version", "校准版本"],
            ["evidence_ref", "依据（说明书名称、页码或校准记录）"],
          ].map(([name, label, required]) => (
            <label key={name}>
              {label}
              <input name={name} required={required} maxLength={name === "evidence_ref" ? 2000 : 100} />
            </label>
          ))}
        </div>
        {Array.from({ length: count }, (_, i) => (
          <fieldset className="definition-row" key={i}>
            <legend>指标 {i + 1}</legend>
            <label>
              指标代码 *<input name={"code_" + i} required maxLength={100} />
            </label>
            <label>
              单位 *<input name={"unit_" + i} required maxLength={64} />
            </label>
            <label>
              指标语义
              <select name={"semantics_" + i} defaultValue="unknown">
                {Object.entries(semanticsLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              有效期（秒）
              <input name={"freshness_" + i} type="number" min={1} max={31536000} step={1} />
            </label>
            <label className="check-label">
              <input type="checkbox" name={"required_" + i} /> 必需指标
            </label>
          </fieldset>
        ))}
        <p className="form-note">
          仅填写已确认的信息。语义未知可保留“待核实”；有效期留空沿用仪器配置。必需指标缺失会显示为无有效数据。
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row-actions">
          <button type="button" disabled={count >= 64 || busy} onClick={() => setCount((v) => v + 1)}>
            增加指标
          </button>
          <button type="button" disabled={count <= 1 || busy} onClick={() => setCount((v) => v - 1)}>
            移除末项
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "保存中…" : "保存新版本"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
