import { displayReading } from "./labels.js";
import React, { createContext, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api/requests.js";
export { api, useData } from "./api/requests.js";
import { Waves, RefreshCw } from "lucide-react";
export const RuntimeMode = createContext("live");
export const types = {
  water_level: "水位计",
  electromagnetic_flow: "电磁流量计",
  rainfall: "雨量计",
};
export const labels = {
  pending: "待接入",
  online: "在线",
  offline: "离线",
  communication_error: "通信异常",
  timeout_unconfigured: "通信超时未配置",
  no_data: "无有效数据",
  fresh: "数据新鲜",
  stale: "数据已过期",
  invalid_data: "最近数据异常",
  freshness_unconfigured: "时效未配置",
  parsed: "解析完成",
  failed: "解析失败",
  duplicate: "重复报文",
  partial: "部分指标待核实",
  mixed: "指标质量不一致",
  open: "待处理",
  acknowledged: "已确认 · 故障未恢复",
  resolved: "已恢复",
  verified: "已验证",
  valid: "有效",
  invalid: "无效",
  unverified: "待核实",
  missing: "时间缺失",
  future: "未来时间",
  not_checked: "未检查",
  unknown: "未知",
  rejected: "拒绝入测量库",
  conflict: "消息编号冲突",
  legacy_unknown: "历史质量未复核",
};
export const fmt = (v) =>
  v && Number.isFinite(Date.parse(v))
    ? new Date(v).toLocaleString("zh-CN", { hour12: false })
    : "—";
export const query = (o) =>
  new URLSearchParams(
    Object.entries(o).filter(([, v]) => v !== "" && v != null),
  ).toString();
export function State({ state, children }) {
  if (state.loading)
    return (
      <div className="empty" role="status">
        正在读取数据…
      </div>
    );
  if (state.error && state.data != null) return <>
    <div role="alert" className="field-error">刷新失败，当前显示上次结果。<button onClick={state.reload}>重试</button></div>
    {children(state.data)}
  </>;
  if (state.error)
    return (
      <div className="empty error" role="alert">
        {state.error}
        <button onClick={state.reload}>重新加载</button>
      </div>
    );
  return children(state.data);
}
export function Empty({ children = "暂无实测数据", hint, to, action }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Waves size={22} />
      </span>
      <strong>{children}</strong>
      {hint && <p>{hint}</p>}
      {to && (
        <Link className="secondary" to={to}>
          {action || "查看下一步"}
        </Link>
      )}
    </div>
  );
}
export function Panel({ title, extra, children }) {
  return (
    <section className="panel">
      {title && (
        <div className="panel-head">
          <h2>{title}</h2>
          {extra}
        </div>
      )}
      {children}
    </section>
  );
}
export function Status({ value }) {
  return (
    <span className={"status " + value}>{labels[value] || value || "—"}</span>
  );
}
export function Pagination({ data, page, setPage }) {
  return (
    <div className="pagination">
      <span>
        共 {data.total} 条 · 第 {page + 1} 页
      </span>
      <button disabled={!page} onClick={() => setPage(page - 1)}>
        上一页
      </button>
      <button
        disabled={(page + 1) * data.limit >= data.total}
        onClick={() => setPage(page + 1)}
      >
        下一页
      </button>
    </div>
  );
}
export function Refresh({ onClick, label = "刷新", disabled, title }) {
  function refresh(event) {
    if (window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
      event.currentTarget.querySelector("svg").animate(
        [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
        { duration: 480, easing: "cubic-bezier(.22,.75,.24,1)" },
      );
    }
    onClick();
  }
  return (
    <button type="button" className="refresh-control" onClick={refresh} aria-label={label} title={title || label} disabled={disabled}>
      <RefreshCw size={16} />
      <span>{label}</span>
    </button>
  );
}
export function MeasurementTable({ rows, compact=false }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {[
              compact ? "指标" : "仪器 / 指标",
              "测量值",
              "设备时间",
              "接收时间",
              "时间质量",
              ...compact ? [] : ["试验 / 小区"],
              "来源",
              "原始记录",
            ].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                {compact ? r.measurement_code : <>{r.sensor_name}<small>{r.measurement_code}</small></>}
              </td>
              <td>
                {displayReading(r,r.value)} {r.unit}
              </td>
              <td>{fmt(r.measured_at)}</td>
              <td>{fmt(r.received_at)}</td>
              <td>
                <Status value={r.time_quality} />
              </td>
              {!compact && <td>
                {r.experiment_name || "未归属"}
                <small>
                  {r.plot_name ||
                    (r.measured_at ? "该采集时间无安装记录" : "设备时间缺失")}
                </small>
              </td>}
              <td>
                {r.source}
                <small>{r.transport}</small>
              </td>
              <td>
                <Link to={"/diagnostics?raw_id=" + r.raw_id}>
                  查看 #{r.raw_id}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ExportCsv({ href, format = "csv", label }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function download() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(href);
      if (!response.ok) {
        let body = {};
        try {
          body = await response.json();
        } catch {}
        throw Error(body.error || `导出失败 (${response.status})`);
      }
      if (
        !response.headers
          .get("content-type")
          ?.includes(format === "csv" ? "text/csv" : "application/json")
      )
        throw Error("返回格式不符，请重试或检查后端");
      const blob = await response.blob(),
        url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      const file = response.headers.get("content-disposition")?.match(/filename="([a-z0-9.-]+)"/i);
      link.download = file?.[1] || "fieldwater-history." + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="export-control">
      <button onClick={download} disabled={busy}>
        {busy ? "正在导出…" : label || "导出此范围 CSV"}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export const semanticsLabels = {
  unknown: "语义待核实",
  instantaneous: "瞬时值",
  cumulative: "累计读数",
  interval: "时段增量",
};
export const localInput = (value, precise = false) => {
  const d = new Date(value || "");
  if (!Number.isFinite(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString();
  // Match datetime-local's canonical value. React compares it on the next edit.
  if (!precise) return local.slice(0, 16);
  if (d.getMilliseconds()) return local.slice(0, 23).replace(/0+$/, "");
  return local.slice(0, d.getSeconds() ? 19 : 16);
};
export const post = (path, body) =>
  api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
