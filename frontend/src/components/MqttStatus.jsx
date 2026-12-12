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
                {["telemetry", "status", "up"].map(suffix =>
                  <code key={suffix}>fieldwater/v1/gateways/{g.id}/{suffix}</code>)}
              </div>)}
              <p>telemetry 用于通用 JSON，status 用于心跳和遗嘱，up 仅用于已核准的纯水位任务。设备需单独开通 Broker 凭据。</p>
            </details>
          ) : <p className="form-note">先登记网关，通信方式选择 MQTT，关联仪器并建立指标档案。<Link to="/devices?tab=gateways">管理网关 →</Link></p>}</State>
        </>
      )}</State>
    </Panel>
  );
}
