import React from "react";
import { Link } from "react-router-dom";
import { useData, State, Panel, fmt, Refresh } from "../shared.jsx";

const labels = { disabled: "未启用", connecting: "正在连接", subscribing: "正在订阅",
  subscribed: "已订阅", disconnected: "连接中断" };

export default function MqttStatus() {
  const state = useData("/mqtt/status");
  const gateways = useData("/gateways");
  const configured = gateways.data?.filter(g => g.transport === "MQTT") || [];
  return (
    <Panel title="MQTT 接收通道" extra={<Refresh onClick={() => { state.reload(); gateways.reload(); }} />}>
      <State state={state}>{d => (
        <>
          <div className="mqtt-summary">
            <div><small>订阅服务</small><strong className={d.status === "subscribed" ? "connected" : ""}>{labels[d.status] || "未知"}</strong></div>
            <div><small>已配置 MQTT 的网关</small><strong>{d.configured_gateways} 台</strong></div>
            <div><small>最近收到报文</small><strong>{d.last_received_at ? fmt(d.last_received_at) : "尚无报文"}</strong></div>
          </div>
          {d.last_error && <p role="alert" className="error">{d.last_error}</p>}
          <State state={gateways}>{() => configured.length ? (
            <details className="mqtt-topics">
              <summary>查看网关上行主题</summary>
              {configured.map(g => <div key={g.id}>
                <Link to={"/devices?tab=sensors&gateway_id=" + encodeURIComponent(g.id)}>{g.name} →</Link>
                {(["flow", "rain"].includes(g.mqtt_group) ? ["up", "down"] : ["telemetry", "status", "up"]).map(suffix =>
                  <code key={suffix}>fieldwater/v1/gateways/{g.id}/{suffix}</code>)}
              </div>)}
              <p>雨量计与流量计总组使用 up 返回仪表原文，down 接收查询。其他设备沿用各自档案。</p>
            </details>
          ) : <p className="form-note"><Link to="/maintenance/gateways">管理网关 →</Link></p>}</State>
        </>
      )}</State>
    </Panel>
  );
}
