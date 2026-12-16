import DtuManagement from "./DtuManagement.jsx";
import { MqttAccount } from "./AddInstrument.jsx";
import React, { useContext, useState } from "react";
import { Link } from "react-router-dom";
import { Panel, RuntimeMode, post } from "../shared.jsx";

const parser = "fieldwater-flow-rtu-v1";
const version = "flow-01";
const definitions = [
  { measurement_code: "flow_rate", unit: "m³/h", semantics: "instantaneous", required: true },
  { measurement_code: "forward_volume", unit: "m³", semantics: "cumulative", required: true },
];

export default function FlowConnection({ sensor, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mode = useContext(RuntimeMode);
  if (mode !== "hosted") return null;
  const gateway = sensor.gateway_id;
  const ready = sensor.gateway?.transport === "MQTT" && /^\d{15}$/.test(gateway);
  const active = sensor.profiles[0];
  if (sensor.mqtt_group === "flow") return <>
    {sensor.flow && <DtuManagement key={sensor.id} sensor={sensor} />}
    <Panel title="流量计总组">
    <MqttAccount key={sensor.id} id={sensor.id} state={sensor.mqtt_setup} />
    <p>银尔达 D100L1 · RS485 透传 · 站号 1 · 瞬时流量与正向累计量</p>
    <p className="note">只读联调数据待现场核实，暂不计入统计。</p>
    <div className="instrument-actions">
      <Link to="/maintenance/mqtt?group=flow">查看流量计总组 →</Link>
      <Link to={"/diagnostics?gateway_id=" + encodeURIComponent(gateway)}>接收诊断 →</Link>
    </div>
  </Panel></>;
  async function save(e) {
    e.preventDefault();
    const evidence = new FormData(e.currentTarget).get("evidence").trim();
    if (!evidence) return setError("请填写核对依据。");
    setBusy(true);
    try {
      await post("/devices/" + encodeURIComponent(sensor.id) + "/profiles", {
        version, parser_version: parser, protocol_name: "Modbus RTU 03 / MQTT",
        evidence_ref: evidence, definitions,
      });
      reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Panel title="银尔达 DTU 接入">
    <details className="more-info flow-connection">
      <summary>查看 MQTT 参数与流量计只读联调档案</summary>
      <p>仅适用于单表独占的 D100L1 候选任务。先备份原配置并单独分组，勿修改共享分组。单纯透传不能产生平台需要的报文。</p>
      <dl className="detail-grid">
        <div><dt>服务器 / 端口</dt><dd>field.lansensecloud.cn · 8885</dd></div>
        <div><dt>协议 / 心跳</dt><dd>MQTT 3.1.1 · 60 秒</dd></div>
        <div><dt>客户端 ID / 用户名</dt><dd>{gateway}</dd></div>
        <div><dt>证书校验</dt><dd>TLS 1.2 · 强制校验</dd></div>
        <div><dt>发布</dt><dd>QoS 1 · 不保留 · 无下行订阅</dd></div>
        <div><dt>仪器编号</dt><dd>{sensor.device_code}</dd></div>
      </dl>
      <p>发布主题</p><code>fieldwater/v1/gateways/{gateway}/telemetry</code>
      <p>站号 1，03 只读，寄存器 0 和 4 各读两个字，高字在前。串口与仪表一致，核对 9600、8N1、打包超时 80 ms、EN 延迟 0。</p>
      <p>档案 {version} · {parser}。两项均为必需指标，仅供核对仪表显示，暂不计入正常监测和统计。</p>
      <ul>{definitions.map(d => <li key={d.measurement_code}>
        {d.semantics === "instantaneous" ? "瞬时流量" : "正向累计量"} · {d.measurement_code} · {d.unit}
      </li>)}</ul>
      {!ready ? <p>请核对已关联的网关是否为 15 位 IMEI，通信方式应为 MQTT。</p>
        : active ? <p>当前档案 {active.version} · {active.parser_version || "未指定解析器"}。已有版本不会自动更改。</p>
        : <form onSubmit={save}>
          <label>核对依据<input name="evidence" maxLength={500} placeholder="说明书页码及现场核对记录" required /></label>
          <label><input type="checkbox" required /> 已核对站号、接线、寄存器和仪表显示单位，确认建立不可覆盖的档案</label>
          <button disabled={busy}>建立只读联调档案</button>
          {error && <p role="alert" className="error">{error}</p>}
        </form>}
      {ready && active && <p>手动接入的设备由管理员单独开户。</p>}
      <p>检查 8885 入站和任务兼容性。网站密码不能用于设备。单击下方链接查看原文和解码结果。</p>
      <Link to={"/diagnostics?gateway_id=" + encodeURIComponent(gateway)}>查看该网关接收诊断 →</Link>
    </details>
  </Panel>;
}
