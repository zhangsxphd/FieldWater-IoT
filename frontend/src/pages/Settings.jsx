import React, { useContext, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Settings2,
  MapPinned,
  Bell,
  SlidersHorizontal,
  Cable,
  FileDown,
  ShieldCheck,
  ScrollText,
  ArrowUpRight,
  ChevronRight,
  Radio,
  Plus,
  Check,
} from "lucide-react";
import { useScope } from "../layouts/Scope.jsx";
import { RuntimeMode, State, Empty, query, api, useData, post, fmt } from "../shared.jsx";
import { usePreferences, defaults, savePreferences } from "../preferences.js";
import { displayName } from "../labels.js";
import MeterGroups from "../components/MeterGroups.jsx";
import MqttStatus from "../components/MqttStatus.jsx";
import { AuditLog, SystemInfo } from "./Operations.jsx";
import { FormDialog } from "../components/WorkspaceKit.jsx";
import "./settings.css";

const tabs = [
  ["general", "基本设置", Settings2],
  ["sites", "区域与田块", MapPinned],
  ["alerts", "告警阈值", Bell],
  ["collection", "数据采集参数", SlidersHorizontal],
  ["mqtt", "网关与通信", Cable],
  ["reports", "报表设置", FileDown],
  ["security", "运行与安全", ShieldCheck],
  ["audit", "操作日志", ScrollText],
];
const choices = {
  density: ["设备表行距", { normal: "标准", compact: "紧凑" }],
  pageSize: ["每页设备数", { 10: "10 台", 20: "20 台", 50: "50 台" }],
  refresh: ["实时监测刷新间隔", { 5: "5 秒", 15: "15 秒", 30: "30 秒", 60: "60 秒" }],
  basis: ["查询时间依据", { received_at: "服务器接收时间", measured_at: "设备采集时间" }],
  order: ["明细顺序", { desc: "最新在前", asc: "最早在前" }],
};
function PreferenceForm({ reports }) {
  const saved = usePreferences();
  const keys = reports ? ["basis", "order"] : ["density", "pageSize", "refresh"];
  const [draft, set] = useState({});
  const [message, say] = useState("");
  function save(e) {
    e.preventDefault();
    try {
      savePreferences(draft);
      set({});
      say("已保存在此浏览器");
    } catch {
      say("无法保存，请检查浏览器存储权限");
    }
  }
  return (
    <form className="preferences" onSubmit={save}>
      {keys.map((key) => (
        <label key={key}>
          {choices[key][0]}
          <select
            value={draft[key] ?? saved[key]}
            onChange={(e) => {
              say("");
              set({ ...draft, [key]: e.target.value });
            }}
          >
            {Object.entries(choices[key][1]).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <footer>
        <button
          type="button"
          onClick={() => {
            set(Object.fromEntries(keys.map((k) => [k, defaults[k]])));
            say("");
          }}
        >
          恢复默认
        </button>
        <button className="primary">
          <Check size={16} />
          保存设置
        </button>
        {message && <span role="status">{message}</span>}
      </footer>
    </form>
  );
}

function Sites() {
  const { catalog } = useScope();
  const [adding, open] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("/sites", Object.fromEntries(new FormData(e.currentTarget)));
      open(false);
      catalog.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="setting-tools">
        <strong>试验基地</strong>
        <button
          className="primary"
          onClick={() => {
            setError("");
            open(true);
          }}
        >
          <Plus size={16} />
          新建基地
        </button>
      </div>
      {adding && (
        <FormDialog title="新建基地" close={() => open(false)} saving={busy}>
          <form className="form-grid" onSubmit={create}>
            <label>
              基地编号
              <input required name="id" maxLength={100} />
            </label>
            <label>
              基地名称
              <input required name="name" maxLength={200} />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <footer>
              <button type="button" onClick={() => open(false)} disabled={busy}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                保存
              </button>
            </footer>
          </form>
        </FormDialog>
      )}
      <State state={catalog}>
        {({ sites, experiments, plots }) => (
          <>
            {sites.map((site) => (
              <Link className="settings-jump" key={site.id} to={"/research?" + query({ site_id: site.id })}>
                <MapPinned size={18} />
                <strong>{displayName(site)}</strong>
                <span>
                  {experiments.filter((x) => x.site_id === site.id).length} 个试验 ·{" "}
                  {plots.filter((x) => x.site_id === site.id).length} 个田块
                </span>
                <ChevronRight size={16} />
              </Link>
            ))}
            {!sites.length && <Empty>尚未建立基地</Empty>}
            <h3>田块图与位置</h3>
            {experiments.map((x) => (
              <Link className="settings-jump" key={x.id} to={"/research/map/" + encodeURIComponent(x.id)}>
                <strong>{x.name}</strong>
                <span>{x.site_name || "未分类"}</span>编辑田块图 <ArrowUpRight size={16} />
              </Link>
            ))}
            <Link className="settings-jump" to="/research">
              试验与仪器分配 <ArrowUpRight size={16} />
            </Link>
          </>
        )}
      </State>
    </>
  );
}

function AlarmThresholds() {
  const rows = useData("/dashboard/readings", 30000, true);
  const [choice, pick] = useState("");
  const [message, say] = useState("");
  const [busy, working] = useState(false);
  const device = rows.data?.find((r) => r.id === choice) || rows.data?.[0];
  const health = (device?.flow || device?.rain)?.health;
  async function save(e) {
    e.preventDefault();
    working(true);
    say("");
    const value = new FormData(e.currentTarget).get("seconds");
    try {
      await api("/devices/" + encodeURIComponent(device.id), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ freshness_seconds: value || null, registration_key: device.registration_key }),
      });
      rows.reload();
      say("仪器默认时效已保存");
    } catch (e) {
      say(e.message);
    } finally {
      working(false);
    }
  }
  return (
    <State state={rows}>
      {(list) =>
        device ? (
          <div>
            <label className="settings-choice">
              选择仪器
              <select
                value={device.id}
                disabled={busy}
                onChange={(e) => {
                  pick(e.target.value);
                  say("");
                }}
              >
                {list.map((row) => (
                  <option key={row.id} value={row.id}>
                    {displayName(row)}
                  </option>
                ))}
              </select>
            </label>
            <form className="preferences" key={device.registration_key} onSubmit={save}>
              <label>
                仪器默认时效（秒）
                <input
                  type="number"
                  name="seconds"
                  min="1"
                  max="31536000"
                  defaultValue={device.freshness_seconds ?? ""}
                  placeholder="未设置"
                />
              </label>
              <footer>
                <button className="primary" disabled={busy || !!rows.error}>
                  保存时效
                </button>
                <span role="status">{message}</span>
              </footer>
            </form>
            <h3>生效配置</h3>
            {device.metrics.map((m) => (
              <div className="settings-line" key={m.measurement_code + m.unit}>
                <span>
                  {m.measurement_code} · {m.unit}
                </span>
                <b>{m.freshness_seconds ? m.freshness_seconds + " 秒" : "未设置"}</b>
              </div>
            ))}
            <Link className="settings-jump" to={"/maintenance/profiles?" + query({ sensor_id: device.id })}>
              指标档案与独立时效 <ArrowUpRight size={16} />
            </Link>
            <Link
              className="settings-jump"
              to={"/devices/" + encodeURIComponent(device.id) + "?tab=maintenance"}
            >
              设备维护与电压告警
              {health?.threshold && <span>{(health.threshold.minimum_mv / 1000).toFixed(3)} V</span>}
              <ArrowUpRight size={16} />
            </Link>
            <Link className="settings-jump" to="/maintenance/gateways">
              网关通信超时 <ArrowUpRight size={16} />
            </Link>
          </div>
        ) : (
          <Empty to="/devices?add=1" action="添加仪器">
            暂无仪器
          </Empty>
        )
      }
    </State>
  );
}

export default function Settings() {
  const mode = useContext(RuntimeMode);
  const [params, select] = useSearchParams();
  const key = params.get("tab") || (params.has("group") ? "collection" : "general");
  const [tab, label, Icon] = tabs.find((row) => row[0] === key) || tabs[0];
  const channel = useData("/mqtt/status", 30000, true);
  const environment = mode === "demo" ? "演示模式" : mode === "hosted" ? "正式平台" : "本机开发";
  return (
    <div className="system-settings">
      <div className="settings-shell panel">
        <aside className="settings-menu" aria-label="设置分类">
          {tabs.map(([id, title, Symbol]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => select({ tab: id })}>
              <Symbol size={18} />
              {title}
              <ChevronRight size={14} />
            </button>
          ))}
        </aside>
        <section className="settings-body" key={tab}>
          <h2>
            <Icon size={20} />
            {label}
          </h2>
          {tab === "general" && (
            <>
              <h3>界面与刷新</h3>
              <PreferenceForm />
              <h3>平台信息</h3>
              <div className="settings-line">
                平台名称<b>田水智联 FieldWater IoT</b>
              </div>
              <div className="settings-line">
                时区<b>{Intl.DateTimeFormat().resolvedOptions().timeZone}</b>
              </div>
              <div className="settings-line">
                流量精度<b>2 位小数</b>
              </div>
            </>
          )}
          {tab === "reports" && (
            <>
              <h3>查询与导出默认值</h3>
              <PreferenceForm reports />
              <div className="settings-line">
                文件格式<b>CSV / JSON</b>
              </div>
              <div className="settings-line">
                导出时间<b>UTC</b>
              </div>
              <Link className="settings-jump" to="/export">
                数据导出 <ArrowUpRight size={16} />
              </Link>
            </>
          )}
          {tab === "sites" && <Sites />}
          {tab === "alerts" && <AlarmThresholds />}
          {tab === "collection" &&
            (mode === "hosted" ? (
              <MeterGroups />
            ) : (
              <>
                <Empty>当前环境未连接现场采集服务</Empty>
                <Link className="settings-jump" to="/maintenance/profiles">
                  协议档案 <ArrowUpRight size={16} />
                </Link>
              </>
            ))}
          {tab === "mqtt" && (
            <>
              <MqttStatus />
              <Link className="settings-jump" to="/maintenance/gateways">
                管理网关 <ArrowUpRight size={16} />
              </Link>
              <Link className="settings-jump" to="/diagnostics">
                接收诊断 <ArrowUpRight size={16} />
              </Link>
            </>
          )}
          {tab === "security" && (
            <>
              <SystemInfo />
              <Link className="settings-jump" to="/maintenance/checks">
                系统检查 <ArrowUpRight size={16} />
              </Link>
            </>
          )}
          {tab === "audit" && <AuditLog />}
        </section>
      </div>
      <aside className="settings-summary">
        <h3>
          <Radio size={18} />
          运行状态
        </h3>
        <div className="settings-line">
          运行环境<b>{environment}</b>
        </div>
        <State state={channel}>
          {(r) => (
            <>
              <div className="settings-line">
                MQTT
                <b>
                  {{
                    subscribed: "已订阅",
                    connecting: "连接中",
                    disconnected: "连接中断",
                    subscribing: "订阅中",
                    disabled: "未启用",
                  }[r.status] || "未知"}
                </b>
              </div>
              <div className="settings-line">
                MQTT 网关<b>{r.configured_gateways} 台</b>
              </div>
              <div className="settings-line">
                最近接收<b>{fmt(r.last_received_at)}</b>
              </div>
            </>
          )}
        </State>
        <Link to="/maintenance/checks">
          系统检查 <ArrowUpRight size={15} />
        </Link>
      </aside>
    </div>
  );
}
