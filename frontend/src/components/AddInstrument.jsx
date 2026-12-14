import React, { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy } from "lucide-react";
import { Panel, RuntimeMode, post, types } from "../shared.jsx";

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

function useOneTimeAccount() {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!result?.password) return;
    const expire = () => setResult({ state: "issued" });
    const timer = setTimeout(expire, 300000);
    window.addEventListener("pagehide", expire);
    return () => { clearTimeout(timer); window.removeEventListener("pagehide", expire); };
  }, [result]);
  return [result, setResult];
}

export function MqttAccount({ id, state, password }) {
  const [retryResult, setAccount] = useOneTimeAccount();
  const account = retryResult || { state, password };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function retry() {
    setBusy(true);
    setError("");
    try { setAccount(await post("/instruments/" + encodeURIComponent(id) + "/enroll", {})); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (account.password) return <>
    <dl><CopyValue label="MQTT 密码" value={account.password} secret /></dl>
    <p className="note">仅本次显示，5 分钟后或离开页面即隐藏。请及时保存到安全位置。</p>
  </>;
  if (account.state === "issued") return <p>MQTT 账号已签发。密码不再显示，如需找回请联系管理员。</p>;
  if (account.state === "existing") return <p>已有 MQTT 账号，请沿用该设备的田水智联密码。</p>;
  if (!account.state) return <p>此仪器需要管理员单独签发 MQTT 账号。</p>;
  return <div>
    <p>仪器已保存，MQTT 账号尚未确认。无需再次添加仪器。</p>
    <button disabled={busy} onClick={retry}>{busy ? "签发中…" : "重试签发"}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

export default function AddInstrument({ close, reload, shared }) {
  const hosted = useContext(RuntimeMode) === "hosted";
  const [kind, setKind] = useState("flow-01");
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const flow = kind === "flow-01";
  const [credentials, setCredentials] = useOneTimeAccount();
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const values = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const { mqtt, ...result } = await post("/instruments", {
        ...values, type: flow ? "electromagnetic_flow" : kind, template: flow ? kind : null,
      });
      setCredentials(mqtt);
      setSaved(result);
      reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (saved) return <Panel title="仪器已添加" extra={<button onClick={close}>完成</button>}>
    <div className="instrument-setup">
      <p role="status"><strong>{saved.name}</strong>{!saved.name.endsWith(saved.id) && " · " + saved.id} 已关联 IMEI {saved.gateway_id}。</p>
      {saved.template ? <>
        <p>已建立瞬时流量、正向累计量的只读联调档案。请在银尔达单独分组，核对串口和采集任务。收到上报后可在接收诊断中核对读数。</p>
        {credentials && <>
          <dl>
            <CopyValue label="服务器" value="field.lansensecloud.cn" />
            <CopyValue label="端口" value="8885" />
            <CopyValue label="客户端 ID / 用户名" value={saved.gateway_id} />
            <CopyValue label="发布主题" value={"fieldwater/v1/gateways/" + saved.gateway_id + "/telemetry"} />
          </dl>
          <MqttAccount id={saved.id} {...credentials} />
          <p className="note">MQTT 3.1.1 · TLS 证书校验 · QoS 1 · 不保留 · 无订阅</p>
        </>}
        {!credentials && <p>当前环境未启用自动签发。</p>}
      </> : <p>请按仪表的实际协议补充档案并配置通信账号。</p>}
      <div className="instrument-actions">
        <Link to={"/devices/" + encodeURIComponent(saved.id)}>查看仪器详情 →</Link>
        <Link to={"/diagnostics?gateway_id=" + saved.gateway_id}>接收诊断 →</Link>
      </div>
    </div>
  </Panel>;
  return <Panel title="添加仪器" extra={<button disabled={busy} onClick={close}>取消</button>}>
    <form className="form-grid instrument-form" onSubmit={submit}>
      <label>仪器类型<select value={kind} disabled={busy} onChange={e => setKind(e.target.value)}>
        <option value="flow-01">电磁流量计 · 银尔达 D100L1</option>
        {Object.entries(types).map(([key, label]) => <option key={key} value={key}>
          {label + (key === "electromagnetic_flow" ? " · 其他" : "")}
        </option>)}
      </select></label>
      <label>仪器编号<input name="id" required maxLength={100} placeholder="填写表体上的编号" autoComplete="off" /></label>
      <label>设备 IMEI<input name="imei" required inputMode="numeric" pattern="[0-9]{15}" title="请输入 15 位数字"
        placeholder="15 位数字" autoComplete="off" /></label>
      <label>仪器名称（选填）<input name="name" placeholder="留空按编号命名" maxLength={2000} /></label>
      <div className="wide">
        <p className="note">{flow
          ? "适用于一台 DTU 接一台流量计。自动关联设备，建立只读联调档案" + (hosted ? "并申请独立 MQTT 账号。" : "。")
          : "自动关联设备。通信账号和协议档案需另行配置。"}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="instrument-actions">
          <button className="primary" disabled={busy}>{busy ? "添加中…" : "确认添加"}</button>
          {shared && <button type="button" disabled={busy} onClick={shared}>关联已有网关</button>}
        </div>
      </div>
    </form>
  </Panel>;
}
