import { TaskDownload } from "./DtuManagement.jsx";
import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, Copy } from "lucide-react";
import { Panel, post, useData } from "../shared.jsx";

function CopyValue({ label, value, secret = false }) {
  const [visible, show] = useState(!secret);
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("已复制");
    } catch { show(true); setFeedback("请手动复制"); }
  }
  return <div className="setup-value">
    <dt>{label}</dt>
    <dd>
      <code>{visible ? value : "••••••••••••"}</code>
      {secret && <button onClick={() => show(!visible)}>{visible ? "隐藏" : "显示"}</button>}
      <button aria-label={"复制" + label} onClick={copy}>
        {feedback === "已复制" ? <Check size={15} /> : <Copy size={15} />}
        {feedback || "复制"}
      </button>
    </dd>
  </div>;
}

function GroupPassword({ group, label }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!password) return;
    const expire = () => setPassword("");
    const timer = setTimeout(expire, 60000);
    window.addEventListener("pagehide", expire);
    return () => { clearTimeout(timer); window.removeEventListener("pagehide", expire); };
  }, [password]);
  async function request() {
    setBusy(true);
    setError("");
    try { setPassword((await post("/mqtt/groups/" + group + "/password", { confirm: group })).password); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (password) return <>
    <dl><CopyValue label={label + "组密码"} value={password} secret /></dl>
    <p className="note">仅用于本组，60 秒后自动隐藏。请勿截图或发到聊天中。</p>
  </>;
  return <>
    <button disabled={busy} onClick={request}>获取{label}组密码</button>
    {error && <p role="alert" className="error">{error}</p>}
  </>;
}

export default function MeterGroups() {
  const [params, setParams] = useSearchParams();
  const group = params.get("group") === "rain" ? "rain" : "flow";
  return <>
    <div className="tabs" role="group" aria-label="仪器分组">
      {["flow", "rain"].map(code => <button key={code} aria-pressed={group === code}
        className={group === code ? "active" : ""} onClick={() => {
          const next = new URLSearchParams(params);
          next.set("group", code);
          setParams(next);
        }}>{code === "rain" ? "雨量计" : "流量计"}</button>)}
    </div>
    <MeterGroup key={group} group={group} autoOpen={params.has("group")} />
  </>;
}

function MeterGroup({ group, autoOpen }) {
  const rain = group === "rain";
  const label = rain ? "雨量计" : "流量计";
  const base = "/mqtt/groups/" + group;
  const data = useData(base);
  const [minutes, setMinutes] = useState(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(autoOpen);
  const current = data.data;
  async function update(enabled) {
    setBusy(true);
    setError("");
    try {
      const result = await post(base + "/polling", { confirm: group, enabled,
        interval_minutes: enabled ? Number(minutes ?? current.interval_minutes) : current.interval_minutes });
      setMinutes(null);
      setSaved(result.enabled ? "已保存，每 " + result.interval_minutes + " 分钟自动采集一次。" : "已暂停定时采集，仍可单次查询。");
      data.reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Panel title={label + "总组"} extra={<Link to={rain ? "/devices?add=1&group=rain" : "/devices?add=1"}>添加仪器 →</Link>}>
    <div className="instrument-setup">
      {current && <>
        <div className="instrument-actions">
          <strong>已授权 {current.registered} 台</strong>
          <span>{current.enabled ? "每 " + current.interval_minutes + " 分钟采集一次" : "仅手动查询"}</span>
          <Link to="/monitor">查看读数 →</Link>
        </div>
        <form className="filters" onSubmit={e => { e.preventDefault(); update(true); }}>
          <label>采集间隔（分钟）
            <input type="number" min="1" max="1440" step="1" required disabled={busy}
              value={minutes ?? current.interval_minutes}
              onChange={e => { setMinutes(e.target.value); setSaved(""); setError(""); }} />
          </label>
          <button disabled={busy} className="primary">保存定时采集</button>
          {current.enabled && <button type="button" disabled={busy} onClick={() => update(false)}>暂停定时采集</button>}
        </form>
        <p className="note">保存后，本组现在和以后登记的{label}都按此间隔自动读数。单次查询不影响定时采集。</p>
        {saved && !error && <p role="status" className="success">{saved}</p>}
      </>}
      {(error || data.error) && <p className="error" role="alert">{error || data.error}</p>}
      <p>设备已在银尔达归组后，只需登记仪器编号和 IMEI。请勿跨组使用密码或任务。</p>
      <TaskDownload rain={rain}/>
      <details open={expanded} className="more-info flow-connection" onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary>银尔达总组参数 · 仅首次配置</summary>
        {expanded && <>
          <dl>
            <CopyValue label="建议分组名称" value={rain ? "雨量计（MQTT）" : "田水智联（电磁流量计/MQTT）"} />
            <CopyValue label="服务器" value="field.lansensecloud.cn" />
            <CopyValue label="端口" value="8885" />
            <CopyValue label="登录用户名" value={"${IMEI}"} />
            <CopyValue label="订阅消息主题" value={"fieldwater/v1/gateways/${IMEI}/down"} />
            <CopyValue label="发布消息主题" value={"fieldwater/v1/gateways/${IMEI}/up"} />
          </dl>
          <p>客户端 ID 留空，默认使用 IMEI。用户名和主题保留变量，切勿填某一台的号码。</p>
          <GroupPassword group={group} label={label} />
          <p>通道 1 绑定 RS485，MQTT 3.1.1，心跳 60 秒，订阅与发布 QoS 1。离线自动销毁，不保留，不发注册包，不设遗嘱。有证书加密，TLS 1.2 强制校验。</p>
          {rain ? <>
            <p>SN-YL-N01-3006 · 站号 1，4800、8N1，打包超时 80 毫秒，EN 延迟 0。关闭自动轮询和通用远程控制。首次联调用二进制透传，正式采集使用上方雨量任务。</p>
            <p className="note">只读仪表累计雨量（mm）。首条带时间的有效读数用作基线，按差值计算降雨量，不清零。</p>
          </> : <>
          <p>仪表站号 1，串口 9600、8N1，打包超时 80 毫秒，EN 延迟 0。关闭自动轮询和通用远程控制。仅需读表时保留原透传，需要管理时使用上面的专用任务。</p>
          <p className="note">只读查询瞬时流量和正向累计量。读数显示在首页和实时监测中，现场核实前不计入统计。</p>
          </>}
        </>}
      </details>
    </div>
  </Panel>;
}
