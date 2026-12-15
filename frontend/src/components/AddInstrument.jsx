import React, { useContext, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Panel, RuntimeMode, post, types } from "../shared.jsx";

export function MqttAccount({ id, state, group = "flow" }) {
  const [retryResult, setAccount] = useState(null);
  const account = retryResult || { state };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function retry() {
    setBusy(true);
    setError("");
    try { setAccount(await post("/instruments/" + encodeURIComponent(id) + "/enroll", {})); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (["issued", "existing"].includes(account.state))
    return <p className="success">{group === "rain" ? "雨量计" : "流量计"}总组已授权，沿用全组配置。无需单独设置密码或主题。</p>;
  if (!account.state) return <p>此仪器需要管理员单独签发 MQTT 账号。</p>;
  return <div>
    <p>仪器已保存，MQTT 账号尚未确认。无需再次添加仪器。</p>
    <button disabled={busy} onClick={retry}>{busy ? "签发中…" : "重试签发"}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

export default function AddInstrument({ close, reload, shared }) {
  const hosted = useContext(RuntimeMode) === "hosted";
  const [params] = useSearchParams();
  const [kind, setKind] = useState(params.get("group") === "rain" ? "rain-01" : "flow-01");
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const flow = kind === "flow-01", rain = kind === "rain-01";
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const values = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await post("/instruments", {
        ...values, type: flow ? "electromagnetic_flow" : rain ? "rainfall" : kind, template: flow || rain ? kind : null,
      });
      setSaved(result);
      reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (saved) return <Panel title="仪器已添加" extra={<button onClick={close}>完成</button>}>
    <div className="instrument-setup">
      <p role="status"><strong>{saved.name}</strong>{!saved.name.endsWith(saved.id) && " · " + saved.id} 已关联 IMEI {saved.gateway_id}。</p>
      {saved.template ? <>
        {saved.mqtt && <MqttAccount id={saved.id} state={saved.mqtt.state} group={saved.mqtt.group} />}
        <p>{rain ? "仪表累计雨量（mm）" : "瞬时流量和正向累计量"}已建档。可在首页查看读数或选择仪器立即查询。</p>
        {hosted && <Link to={"/devices?tab=groups&group=" + (rain ? "rain" : "flow")}>查看{rain ? "雨量计" : "流量计"}总组 →</Link>}
      </> : <p>请按仪表的实际协议补充档案并配置通信账号。</p>}
      <div className="instrument-actions">
        <Link to={"/devices/" + encodeURIComponent(saved.id)}>查看仪器详情 →</Link>
        <Link to={"/diagnostics?gateway_id=" + saved.gateway_id}>接收诊断 →</Link>
      </div>
    </div>
  </Panel>;
  return <Panel title="添加仪器" extra={<button disabled={busy} onClick={close}>取消</button>}>
    <form className="form-grid instrument-form" onSubmit={submit}>
      <label className="wide">仪器类型<select value={kind} disabled={busy} onChange={e => setKind(e.target.value)}>
        <option value="flow-01">电磁流量计 · 流量计总组（银尔达 D100L1）</option>
        <option value="rain-01">雨量计 · 雨量计总组（SN-YL-N01-3006）</option>
        {Object.entries(types).map(([key, label]) => <option key={key} value={key}>
          {label + (key === "electromagnetic_flow" || key === "rainfall" ? " · 其他" : "")}
        </option>)}
      </select></label>
      <label>仪器编号<input name="id" required maxLength={100} placeholder="填写表体上的编号" autoComplete="off" /></label>
      <label>设备 IMEI<input name="imei" required inputMode="numeric" pattern="[0-9]{15}" title="请输入 15 位数字"
        placeholder="15 位数字" autoComplete="off" /></label>
      {!flow && !rain && <label>仪器名称（选填）<input name="name" placeholder="留空按编号命名" maxLength={2000} /></label>}
      <div className="wide">
        <p className="note">{rain ? "一台 DTU 接一台雨量计，站号 1，4800、8N1。自动建立累计雨量只读档案，关闭 DTU 自动轮询。" : flow
          ? "银尔达已归组的流量计只需填写这两项。系统按 IMEI 匹配设备，自动建立只读联调档案。"
          : "此类型独立接入。通信账号和协议档案需另行配置。"}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="instrument-actions">
          <button className="primary" disabled={busy}>{busy ? "添加中…" : "确认添加"}</button>
          {shared && <button type="button" disabled={busy} onClick={shared}>关联已有网关</button>}
        </div>
      </div>
    </form>
  </Panel>;
}
