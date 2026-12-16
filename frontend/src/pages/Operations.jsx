import { Link, Navigate } from "react-router-dom";
import { useScope } from "../layouts/Scope.jsx";
import {
  Bell,
  CircleCheck,
  RefreshCw,
  Settings as Gear,
  ScrollText,
  Search,
  ShieldCheck,
  Wrench,
  ChevronRight,
  Database,
  Download,
  Landmark,
  Ruler,
} from "lucide-react";
import { FormDialog, DetailDrawer, MetricCard } from "../components/WorkspaceKit.jsx";
import { displayText, displayName } from "../labels.js";
import React, { useContext, useState } from "react";

import { DemoRainExercise } from "../components/DemoWorkspace.jsx";
import { useSearchParams } from "react-router-dom";
import {
  useData,
  State,
  Panel,
  Empty,
  fmt,
  Status,
  Refresh,
  query,
  post,
  Pagination,
  RuntimeMode,
} from "../shared.jsx";
const alarmKinds = {
  gateway_communication: "网关通信异常",
  low_voltage: "设备低电压",
  sensor_stale: "仪器数据过期",
  sensor_invalid: "仪器数据异常",
};
export function Alarms() {
  const { filters } = useScope();
  const demo = useContext(RuntimeMode) === "demo";
  const [params, setParams] = useSearchParams(),
    [term, find] = useState(""),
    [page, setPage] = useState(0);
  const status = params.get("status") ?? "open";
  const devices = useData("/dashboard/readings", 30000, true);
  const gateways = useData("/gateways", 60000, true);
  const byId = new Map(devices.data?.map((r) => [r.id, r]));
  const data = useData(
    "/alarms?" +
      query({
        ...filters,
        summary: 1,
        status: status === "all" ? "" : status,
        kind: params.get("kind"),
        sensor_id: params.get("sensor_id"),
        gateway_id: params.get("gateway_id"),
      }),
    30000,
    true,
  );
  const summary = data.data?.summary;
  const rows = (data.data?.rows || []).filter((a) =>
    [a.message, a.sensor_id, a.gateway_id, byId.get(a.sensor_id)?.name].some((v) =>
      v?.toLowerCase().includes(term.trim().toLowerCase()),
    ),
  );
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 20) - 1));
  const detail = rows.find((a) => String(a.id) === params.get("detail"));
  function filter(key, value) {
    const next = new URLSearchParams(params);
    next.delete("detail");
    if (value) next.set(key, value);
    else next.delete(key);
    setPage(0);
    setParams(next);
  }
  const [editor, setEditor] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function save(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const note = new FormData(e.currentTarget).get("note");
    try {
      await post("/alarms/" + editor.id + "/" + editor.action, { note });
      setMessage(editor.action === "ack" ? "已确认，等待新的恢复证据。" : "处理备注已保存。");
      setEditor(null);
      data.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="metrics-strip">
        <MetricCard
          icon={Bell}
          label="待确认"
          tone="amber"
          value={summary?.open ?? "—"}
          unit="条"
          onClick={() => filter("status", "open")}
        />
        <MetricCard
          icon={RefreshCw}
          label="等待恢复"
          tone="blue"
          value={summary?.acknowledged ?? "—"}
          unit="条"
          onClick={() => filter("status", "acknowledged")}
        />
        <MetricCard
          icon={CircleCheck}
          label="已恢复（近 7 天）"
          tone="forest"
          value={summary?.recovered ?? "—"}
          unit="条"
        />
      </div>
      {!!Object.keys(filters).length && (
        <p className="scope-text">按当前安装的仪器筛选告警，包含其共用网关的通信告警。</p>
      )}
      {demo && (!params.has("sensor_id") || params.get("sensor_id") === "demo-rain") && (
        <DemoRainExercise onSample={data.reload} />
      )}
      <Panel>
        <div className="filters inventory-filter">
          <div className="search-box">
            <Search size={17} />
            <input
              type="search"
              aria-label="搜索告警"
              placeholder="搜索设备或告警内容"
              value={term}
              onChange={(e) => {
                find(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <select
            aria-label="告警状态"
            name="status"
            value={status}
            onChange={(e) => filter("status", e.target.value)}
          >
            <option value="open">待处理</option>
            <option value="acknowledged">已确认，等待恢复</option>
            <option value="resolved">已恢复</option>
            <option value="all">全部状态</option>
          </select>
          <select
            aria-label="告警类型"
            value={params.get("kind") || ""}
            onChange={(e) => filter("kind", e.target.value)}
          >
            <option value="">全部告警类型</option>
            {Object.entries(alarmKinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {[
            ["sensor_id", "仪器", devices],
            ["gateway_id", "网关", gateways],
          ].map(([key, label, items]) => (
            <select
              key={key}
              aria-label={"告警" + label}
              value={params.get(key) || ""}
              onChange={(e) => filter(key, e.target.value)}
            >
              <option value="">全部{label}</option>
              {(items.data || []).map((item) => (
                <option key={item.id} value={item.id}>
                  {displayName(item)}
                </option>
              ))}
              {params.has(key) && !items.data?.some((item) => item.id === params.get(key)) && (
                <option value={params.get(key)}>{displayText(params.get(key))}</option>
              )}
            </select>
          ))}
          <Refresh onClick={data.reload} />
          <button
            onClick={() => {
              find("");
              setParams({});
              setPage(0);
            }}
          >
            重置
          </button>
        </div>
        {(params.has("sensor_id") || params.has("gateway_id") || Object.keys(filters).length > 0) && (
          <p className="scope-text">
            限定范围 {params.get("sensor_id") || params.get("gateway_id") || "当前安装"} ·{" "}
            <Link to="/alarms">查看全平台</Link>
          </p>
        )}
        {message && (
          <p role="status" className="success">
            {message}
          </p>
        )}
        <State state={data}>
          {() =>
            rows.length ? (
              <>
                <div className="table-wrap mobile-list alert-list">
                  <table>
                    <thead>
                      <tr>
                        {["告警类型", "告警内容", "设备 / 网关", "当前小区", "产生时间", "状态", "操作"].map(
                          (t) => (
                            <th key={t}>{t}</th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(current * 20, (current + 1) * 20).map((a) => {
                        const device = byId.get(a.sensor_id);
                        function edit(action) {
                          setEditor({ ...a, action });
                          setError("");
                          setMessage("");
                        }
                        return (
                          <tr key={a.id} className="alarm-item">
                            <td>{alarmKinds[a.kind] || "历史告警"}</td>
                            <td className="message-cell">{a.message}</td>
                            <td>
                              {device ? (
                                <Link to={"/devices/" + encodeURIComponent(a.sensor_id)}>{device.name}</Link>
                              ) : (
                                a.sensor_id || a.gateway_id || "—"
                              )}
                            </td>
                            <td>{device?.installation?.plot_name || "—"}</td>
                            <td>{fmt(a.raised_at)}</td>
                            <td>
                              <Status value={a.status} />
                            </td>
                            <td>
                              <div className="row-actions compact-actions">
                                {a.status === "open" && (
                                  <button
                                    className="primary"
                                    aria-label="确认并记录处理"
                                    onClick={() => edit("ack")}
                                  >
                                    确认
                                  </button>
                                )}
                                <button onClick={() => edit("notes")}>追加备注</button>
                                <button onClick={() => filter("detail", a.id)}>详情</button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination data={{ total: rows.length, limit: 20 }} page={current} setPage={setPage} />
              </>
            ) : (
              <Empty>
                {term ? "没有匹配的告警" : status === "open" ? "暂无待处理告警" : "当前范围暂无告警"}
              </Empty>
            )
          }
        </State>
        <details className="more-info">
          <summary>告警规则</summary>
          <p>
            按网关超时、仪器时效与解析结果触发。无接收记录或未配置超时时不判离线。电压低于所设阈值时开启预警，须收到同通道的新恢复读数才解除。
          </p>
        </details>
      </Panel>
      {editor && (
        <FormDialog
          title={editor.action === "ack" ? "确认并记录处理" : "追加处理记录"}
          saving={busy}
          close={() => setEditor(null)}
        >
          <form onSubmit={save} className="form-grid">
            <strong className="wide">{editor.message}</strong>
            <label className="wide">
              处理说明 *
              <textarea name="note" required maxLength={2000} rows={3} />
            </label>
            {error && (
              <p className="error wide" role="alert">
                {error}
              </p>
            )}
            <div className="wide">
              <button className="primary" disabled={busy}>
                {busy ? "保存中…" : "保存处理记录"}
              </button>
            </div>
          </form>
        </FormDialog>
      )}
      {detail && (
        <DetailDrawer title="告警详情" close={() => filter("detail", "")}>
          <AlarmDetails a={detail} />
        </DetailDrawer>
      )}
    </>
  );
}

function AlarmDetails({ a }) {
  return (
    <>
      <div className="alarm-head">
        <div>
          <span className="eyebrow">
            {alarmKinds[a.kind] || "历史告警"} · #{a.id}
          </span>
          <h3>{a.message}</h3>
          <p>
            发生于 {fmt(a.raised_at)} · {a.sensor_id || a.gateway_id || "未关联设备"}
          </p>
        </div>
        <Status value={a.status} />
      </div>
      <div className="row-actions">
        {a.sensor_id && <Link to={"/devices/" + encodeURIComponent(a.sensor_id)}>仪器详情 →</Link>}
        <Link
          to={
            "/diagnostics?" +
            query(
              a.raw_id
                ? { raw_id: a.raw_id }
                : {
                    gateway_id: a.gateway_id,
                    sensor_id: a.sensor_id,
                  },
            )
          }
        >
          {a.raw_id ? "查看原始证据 #" + a.raw_id : "查看通信证据"}
        </Link>
      </div>
      <div className="scope">
        <span>确认时间：{fmt(a.acknowledged_at)}</span>
        <span>恢复时间：{fmt(a.resolved_at)}</span>
        {a.event_id && <span>通信事件 #{a.event_id}</span>}
      </div>
      {a.actions?.length > 0 && (
        <details>
          <summary>查看处置时间线（{a.actions.length} 条）</summary>
          <ol className="audit-timeline">
            {a.actions.map((action) => (
              <li key={action.id}>
                <strong>
                  {{
                    opened: "触发告警",
                    acknowledged: "人工确认",
                    note: "处理备注",
                    resolved: "收到恢复证据",
                  }[action.action] || action.action}
                </strong>
                <span>
                  {fmt(action.occurred_at)} · {action.actor === "system" ? "系统规则" : "本地操作员"}
                </span>
                {action.note && <p>{action.note}</p>}
                {action.raw_id && (
                  <Link to={"/diagnostics?raw_id=" + action.raw_id}>原始证据 #{action.raw_id}</Link>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}

export function Settings() {
  const mode = useContext(RuntimeMode);
  const [params] = useSearchParams();
  if (params.has("group"))
    return <Navigate replace to={"/maintenance/mqtt?" + query({ group: params.get("group") })} />;
  const items = [
    [
      Landmark,
      "运行环境",
      mode === "hosted"
        ? "正式平台 · 管理员登录"
        : mode === "demo"
          ? "演示模式 · 内存数据库"
          : "本机开发环境",
    ],
    [Ruler, "单位与显示", "沿用指标档案单位 · 浏览器本地时间"],
    [Bell, "告警规则", "通信超时、数据时效、测量异常与低电压"],
    [Database, "数据保留", "保留原始报文、解析依据与安装履历"],
    [Download, "导出格式", "CSV 或 JSON · 时间使用 UTC"],
  ];
  return (
    <>
      <div className="settings-grid">
        <Panel
          title={
            <>
              <Gear />
              基础配置
            </>
          }
        >
          {items.map(([Icon, title, desc]) => (
            <div className="info-row" key={title}>
              <Icon size={20} />
              <strong>{title}</strong>
              <span>{desc}</span>
            </div>
          ))}
        </Panel>
        <Panel
          title={
            <>
              <Wrench />
              相关维护
            </>
          }
        >
          {[
            [Gear, "网关与通信", "管理独立网关", "/maintenance/gateways"],
            [Database, "MQTT 配置", "查看接收通道", "/maintenance/mqtt"],
            [ScrollText, "协议档案", "管理协议和指标版本", "/maintenance/profiles"],
            [ShieldCheck, "系统检查", "核对配置及归属", "/maintenance/checks"],
            [Wrench, "系统运维", "查看系统状态", "/maintenance/system"],
          ].map(([Icon, title, desc, to]) => (
            <Link key={to} className="info-row" to={to}>
              <Icon size={20} />
              <strong>{title}</strong>
              <span>{desc}</span>
              <ChevronRight size={17} />
            </Link>
          ))}
        </Panel>
      </div>
      <AuditLog />
    </>
  );
}
export function SystemInfo({ checks }) {
  const mode = useContext(RuntimeMode);
  const demo = mode === "demo";
  const hosted = mode === "hosted";
  const gateways = useData("/gateways"),
    sensors = useData("/devices");
  return (
    <>
      {!checks ? (
        <Panel title="系统状态">
          <div className="settings-row">
            <strong>数据环境</strong>
            <span>
              {demo
                ? "演示模式 · 示例操作在进程退出时清空"
                : hosted
                  ? "正式平台 · 服务器独立数据库"
                  : "正式平台 · 本机独立数据库"}
            </span>
          </div>
          {mode === "live" && (
            <details className="demo-entry">
              <summary>使用独立演示平台</summary>
              <p>
                在项目根目录运行 <code>npm run demo --prefix frontend</code>，然后
                <a href="http://127.0.0.1:5182/">打开演示平台 ↗</a>。
              </p>
            </details>
          )}
          <div className="settings-row">
            <strong>网络范围</strong>
            <span>{hosted ? "HTTPS · " + window.location.host : "本机开发服务 · 127.0.0.1"}</span>
          </div>
          <div className="settings-row">
            <strong>HTTP / TCP 设备直连</strong>
            <span>尚未开放</span>
          </div>
          <div className="settings-row">
            <strong>身份认证</strong>
            <span>{hosted ? "管理员登录 · 8 小时会话" : "本地模式 · 未启用登录"}</span>
          </div>
          <div className="settings-row">
            <strong>通信与数据质量告警</strong>
            <span>已启用状态规则 · 确认与恢复分开记录</span>
          </div>
          <div className="settings-row">
            <strong>数据分析</strong>
            <span>完整范围统计 · 双时间口径 · 原文及档案版本追溯</span>
          </div>
        </Panel>
      ) : (
        <>
          <Panel title="配置检查">
            <State state={gateways}>
              {(gs) => (
                <State state={sensors}>
                  {(ss) => (
                    <div className="readiness">
                      <div>
                        <strong>网关通信配置</strong>
                        <p>
                          {gs.length} 台已登记；
                          {gs.filter((g) => !g.timeout_seconds).length} 台尚未配置通信超时。
                        </p>
                        <Link to="/maintenance/gateways">管理网关 →</Link>
                      </div>
                      <div>
                        <strong>仪器指标与时效</strong>
                        <p>
                          {ss.length} 台已关联；
                          {ss.filter((s) => !s.freshness_seconds).length}{" "}
                          台未配置仪器默认时效，指标可单独配置。
                        </p>
                        <Link to="/devices?tab=sensors">管理仪器 →</Link>
                      </div>
                      <div>
                        <strong>试验归属</strong>
                        <p>通过安装履历关联采集时间；未知设备时间不推定试验小区。</p>
                        <Link to="/research">管理试验与安装 →</Link>
                      </div>
                    </div>
                  )}
                </State>
              )}
            </State>
          </Panel>
          <details className="panel more-info">
            <summary>接入前核查</summary>
            <ol className="checklist">
              <li>核对实际网关与仪器型号、固件及串口配置，保留完整说明书版本。</li>
              <li>建立有依据的指标档案：寄存器语义、倍率、单位、时间和校准记录。</li>
              <li>依据 DTU 实际能力选择传输和独立身份认证，设备编号不能代替凭据。</li>
              <li>在隔离联调库验证原文、多指标、异常和重复；通过后再安排真实采集。</li>
            </ol>
          </details>
        </>
      )}
    </>
  );
}
function AuditLog() {
  const [page, setPage] = useState(0),
    data = useData("/audit?" + query({ limit: 10, offset: page * 10 }));
  return (
    <Panel
      title={
        <>
          <ScrollText />
          操作日志
        </>
      }
    >
      <State state={data}>
        {(d) =>
          d.rows.length ? (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>操作</th>
                      <th>对象</th>
                      <th>执行来源</th>
                      <th>详情</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.rows.map((r) => (
                      <tr key={r.id}>
                        <td>{fmt(r.occurred_at || r.created_at)}</td>
                        <td>
                          {{
                            create: "新建",
                            update: "修改",
                            install: "分配仪器",
                            close: "解除关联",
                            open: "触发告警",
                            acknowledge: "确认告警",
                            resolve: "恢复告警",
                            note: "追加备注",
                            assign_site: "关联基地",
                            remove_from_list: "移出设备列表",
                            restore_to_list: "恢复至设备列表",
                          }[r.action] || r.action}
                        </td>
                        <td>
                          {{
                            sensor: "仪器",
                            gateway: "网关",
                            experiment: "试验",
                            plot: "小区",
                            installation: "安装记录",
                            alarm: "告警",
                            site: "基地",
                            protocol_profile: "协议档案",
                          }[r.entity_type] || r.entity_type}
                          <small>{displayText(r.entity_id)}</small>
                        </td>
                        <td>{r.actor === "local_operator" ? "本地操作员（未认证）" : r.actor}</td>
                        <td>
                          <details>
                            <summary>查看修改记录</summary>
                            <pre className="audit-json">
                              {displayText(JSON.stringify(r, null, 2), "系统编号")}
                            </pre>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination data={d} page={page} setPage={setPage} />
            </>
          ) : (
            <Empty hint="档案、安装履历及告警处置操作将保留审计记录。">暂无操作记录</Empty>
          )
        }
      </State>
    </Panel>
  );
}
