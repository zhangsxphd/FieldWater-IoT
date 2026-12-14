import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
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

function GroupPassword() {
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
    try { setPassword((await post("/mqtt/groups/flow/password", { confirm: "flow" })).password); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (password) return <>
    <dl><CopyValue label="流量计组密码" value={password} secret /></dl>
    <p className="note">仅用于本组，60 秒后自动隐藏。请勿截图或发到聊天中。</p>
  </>;
  return <>
    <button disabled={busy} onClick={request}>获取流量计组密码</button>
    {error && <p role="alert" className="error">{error}</p>}
  </>;
}

export default function FlowGroup() {
  const data = useData("/mqtt/groups/flow");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(new URLSearchParams(location.search).get("group") === "flow");
  const current = data.data;
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await post("/mqtt/groups/flow/polling", { confirm: "flow", enabled: !current.enabled });
      setConfirm(false);
      data.reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Panel title="流量计总组" extra={<Link to="/devices?add=1">添加仪器 →</Link>}>
    <div className="instrument-setup">
      {current && <div className="instrument-actions">
        <strong>已授权 {current.registered} 台</strong>
        <span>每 60 秒只读采集 · {current.enabled ? "已开启" : "未开启"}</span>
        <button disabled={busy} onClick={() => current.enabled ? toggle() : setConfirm(true)}>
          {current.enabled ? "暂停采集" : "开启只读采集"}
        </button>
      </div>}
      {confirm && current && !current.enabled && <div className="flow-confirm">
        <p>确认组内设备均为一台 DTU 连接一台同协议流量计，已完成归组、串口和站号核对。开启后，系统将自动轮询本组现有及以后登记的仪器。</p>
        <button disabled={busy} className="primary" onClick={toggle}>确认开启全组只读采集</button>{" "}
        <button disabled={busy} onClick={() => setConfirm(false)}>取消</button>
      </div>}
      {(error || data.error) && <p className="error" role="alert">{error || data.error}</p>}
      <p>设备已在银尔达归组后，只需登记仪器编号和 IMEI。雨量计等其他设备使用独立分组。</p>
      <details open={expanded} className="more-info flow-connection" onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary>银尔达总组参数 · 仅首次配置</summary>
        {expanded && <>
          <dl>
            <CopyValue label="建议分组名称" value="田水智联（电磁流量计/MQTT）" />
            <CopyValue label="服务器" value="field.lansensecloud.cn" />
            <CopyValue label="端口" value="8885" />
            <CopyValue label="登录用户名" value={"${IMEI}"} />
            <CopyValue label="订阅消息主题" value={"fieldwater/v1/gateways/${IMEI}/down"} />
            <CopyValue label="发布消息主题" value={"fieldwater/v1/gateways/${IMEI}/up"} />
          </dl>
          <p>客户端 ID 留空，默认使用 IMEI。用户名和主题保留变量，切勿填某一台的号码。</p>
          <GroupPassword />
          <p>通道 1 绑定 RS485，MQTT 3.1.1，心跳 60 秒，订阅与发布 QoS 1。离线自动销毁，不保留，不发注册包，不设遗嘱。有证书加密，TLS 1.2 强制校验。</p>
          <p>仪表站号 1，串口 9600、8N1，打包超时 80 毫秒，EN 延迟 0。保持透传，关闭自动轮询，不使用 Lua 任务或 config 订阅。</p>
          <p className="note">只读查询瞬时流量和正向累计量。联调读数在接收诊断中查看，现场核实前不计入统计。</p>
        </>}
      </details>
    </div>
  </Panel>;
}
