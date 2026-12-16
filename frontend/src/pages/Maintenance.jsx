import React, { useContext } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Activity, FileText, Layers, Settings, ShieldCheck, Wifi } from "lucide-react";
import { RuntimeMode, useData, State, Empty, Panel } from "../shared.jsx";
import MqttStatus from "../components/MqttStatus.jsx";
import MeterGroups from "../components/MeterGroups.jsx";
import { SystemInfo } from "./Operations.jsx";
import { ProtocolPanel } from "./DeviceDetail.jsx";
import Equipment from "./Equipment.jsx";
import Diagnostics from "./Diagnostics.jsx";

const sections = [
  ["gateways", "网关与通信", Wifi],
  ["mqtt", "MQTT 配置", Layers],
  ["profiles", "协议档案", FileText],
  ["diagnostics", "接收诊断", Activity],
  ["checks", "系统检查", ShieldCheck],
  ["system", "系统运维", Settings],
];

function Profiles() {
  const [params, setParams] = useSearchParams();
  const devices = useData("/devices", 30000, true);
  const id = params.get("sensor_id") || "";
  const device = useData(id ? "/devices/" + encodeURIComponent(id) : null, 30000, true);
  return (
    <>
      <Panel title="协议档案">
        <State state={devices}>
          {(rows) =>
            rows.length ? (
              <select
                aria-label="档案仪器"
                value={id}
                onChange={(e) => setParams({ sensor_id: e.target.value })}
              >
                <option value="">请选择仪器</option>
                {rows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.device_code ?? r.id}
                  </option>
                ))}
              </select>
            ) : (
              <Empty to="/devices?add=1" action="添加仪器">
                尚未登记仪器
              </Empty>
            )
          }
        </State>
      </Panel>
      {id && <State state={device}>{(d) => <ProtocolPanel key={d.id} d={d} data={device} />}</State>}
    </>
  );
}
export default function Maintenance() {
  const { section = "diagnostics" } = useParams();
  const mode = useContext(RuntimeMode);
  return (
    <>
      <div className="maintenance-tabs">
        {sections.map(([key, title, Icon]) => (
          <Link
            key={key}
            to={key === "diagnostics" ? "/diagnostics" : "/maintenance/" + key}
            aria-current={section === key ? "page" : undefined}
          >
            <Icon />
            {title}
          </Link>
        ))}
      </div>
      {section === "gateways" && <Equipment gateway />}
      {section === "profiles" && <Profiles />}
      {section === "mqtt" &&
        (mode === "demo" ? (
          <Panel>
            <Empty>演示模式未连接 MQTT 服务</Empty>
          </Panel>
        ) : (
          <>
            {mode === "hosted" && (
              <>
                <h2>采集策略</h2>
                <MeterGroups />
              </>
            )}
            <MqttStatus />
          </>
        ))}
      {section === "diagnostics" && <Diagnostics />}
      {["system", "checks"].includes(section) && <SystemInfo checks={section === "checks"} />}
      {!sections.some(([id]) => id === section) && (
        <Empty to="/diagnostics" action="接收诊断">
          维护页面不存在
        </Empty>
      )}
    </>
  );
}
