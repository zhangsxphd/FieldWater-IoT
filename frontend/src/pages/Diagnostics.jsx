import { displayReading } from "../labels.js";
import { Link } from "react-router-dom";
import { Activity, Mail, CircleCheck, CircleX, TriangleAlert, Server } from "lucide-react";
import React, { useState } from "react";
import { DetailDrawer, MetricCard } from "../components/WorkspaceKit.jsx";
import { useSearchParams } from "react-router-dom";
import {
  useData,
  State,
  Panel,
  Empty,
  Status,
  Pagination,
  labels,
  semanticsLabels,
  fmt,
  query,
} from "../shared.jsx";
export default function Diagnostics() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "records";
  const events = tab === "events";
  const [page, setPage] = useState(0);
  const devices = useData("/devices", 30000, true);
  const gateways = useData("/gateways", 30000, true);
  const filters = Object.fromEntries(
    ["gateway_id", "sensor_id", "parse_status", "value_quality"].map((k) => [k, params.get(k)]),
  );
  const raw = useData(
    events
      ? null
      : "/telemetry/raw?" +
          query({
            ...filters,
            summary: 1,
            exceptions: tab === "exceptions" ? 1 : null,
            limit: 20,
            offset: page * 20,
          }),
    30000,
    true,
  );
  const stats = raw.data?.summary;
  function change(key, value) {
    setPage(0);
    const next = new URLSearchParams(params);
    next.delete("raw_id");
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "tab") {
      next.delete("parse_status");
      next.delete("value_quality");
    }
    setParams(next);
  }
  return (
    <>
      <Panel
        title={
          <>
            <Activity />
            接收诊断
          </>
        }
      >
        <div className="choice-tabs">
          {[
            ["records", "接收记录"],
            ["exceptions", "异常报文"],
            ["events", "通信事件"],
          ].map(([value, title]) => (
            <button key={value} aria-pressed={value === tab} onClick={() => change("tab", value)}>
              {title}
            </button>
          ))}
        </div>
        <div className="filters">
          {[
            [gateways, "gateway_id", "网关"],
            [devices, "sensor_id", "仪器"],
          ].map(([state, key, title]) => (
            <State key={key} state={state}>
              {(rows) => (
                <select
                  aria-label={title}
                  value={filters[key] || ""}
                  onChange={(e) => change(key, e.target.value)}
                >
                  <option value="">全部{title}</option>
                  {rows.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.device_code ?? r.id}
                    </option>
                  ))}
                </select>
              )}
            </State>
          ))}
          {!events &&
            [
              [
                "parse_status",
                "解析状态",
                ["parsed", "failed", "duplicate", "conflict", "rejected", "pending"],
              ],
              [
                "value_quality",
                "测量质量",
                ["valid", "invalid", "unverified", "not_checked", "legacy_unknown"],
              ],
            ].map(([key, title, options]) => (
              <select
                key={key}
                aria-label={title}
                value={filters[key] || ""}
                onChange={(e) => change(key, e.target.value)}
              >
                <option value="">全部{title}</option>
                {options.map((k) => (
                  <option key={k} value={k}>
                    {k === "pending" ? "待解析" : labels[k]}
                  </option>
                ))}
              </select>
            ))}
          <button
            onClick={() => {
              setPage(0);
              setParams({ tab });
            }}
          >
            重置
          </button>
        </div>
        {tab === "exceptions" && (
          <p className="scope-text">
            包含未成功解析、重复、冲突、拒绝、质量待核实以及设备时间缺失或异常的报文。
          </p>
        )}
      </Panel>
      {!events && (
        <div className="metrics-strip diagnostic-counts">
          {[
            [Mail, "接收报文", "total", "forest"],
            [CircleCheck, "解析完成", "parsed", "green"],
            [TriangleAlert, "异常报文", "exceptions", "amber"],
            [CircleX, "解析失败", "failed", "red"],
            [Server, "关联仪器", "sensors", "blue"],
          ].map(([icon, label, key, tone]) => (
            <MetricCard
              key={key}
              icon={icon}
              tone={tone}
              label={label}
              value={stats?.[key] ?? "—"}
              unit={key === "sensors" ? "台" : "条"}
            />
          ))}
        </div>
      )}
      {params.get("raw_id") && (
        <RawDetail
          id={params.get("raw_id")}
          close={() => {
            const next = new URLSearchParams(params);
            next.delete("raw_id");
            setParams(next);
          }}
        />
      )}
      {!events ? (
        <Panel>
          <State state={raw}>
            {(d) =>
              d.rows.length ? (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          {[
                            "接收时间",
                            "网关 / 仪器",
                            "解析",
                            "通信",
                            "测量",
                            "设备时间",
                            "来源",
                            "详情",
                          ].map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {d.rows.map((r) => (
                          <tr key={r.id}>
                            <td>{fmt(r.received_at)}</td>
                            <td>
                              {devices.data?.find((d) => d.id === r.sensor_id)?.name ||
                                r.sensor_id ||
                                "未绑定仪器"}
                              <small>{r.gateway_id}</small>
                            </td>
                            <td>
                              {r.parse_status === "pending" ? "待解析" : <Status value={r.parse_status} />}
                            </td>
                            <td>
                              <Status value={r.communication_quality} />
                            </td>
                            <td>
                              <Status value={r.value_quality} />
                            </td>
                            <td>
                              <Status value={r.time_quality} />
                            </td>
                            <td>{r.source}</td>
                            <td>
                              <button
                                onClick={() => {
                                  const next = new URLSearchParams(params);
                                  next.set("raw_id", r.id);
                                  setParams(next);
                                }}
                              >
                                查看 #{r.id}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination data={d} page={page} setPage={setPage} />
                </>
              ) : (
                <Empty
                  hint="当前没有符合条件的接收记录。登记设备后需完成身份授权并收到网关上报。"
                  to="/maintenance/checks"
                  action="查看接入待办"
                >
                  暂无接收记录
                </Empty>
              )
            }
          </State>
        </Panel>
      ) : (
        <CommunicationEvents
          key={(filters.gateway_id || "") + "|" + (filters.sensor_id || "")}
          gateway={filters.gateway_id}
          sensor={filters.sensor_id}
        />
      )}
    </>
  );
}
function CommunicationEvents({ gateway, sensor }) {
  const [page, setPage] = useState(0);
  const data = useData(
    "/events?" +
      query({
        gateway_id: gateway,
        sensor_id: sensor,
        limit: 25,
        offset: page * 25,
      }),
  );
  return (
    <Panel title="通信事件">
      <State state={data}>
        {(d) =>
          d.rows.length ? (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>网关</th>
                      <th>仪器</th>
                      <th>事件</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.rows.map((e) => (
                      <tr key={e.id}>
                        <td>{fmt(e.occurred_at)}</td>
                        <td>{e.gateway_id}</td>
                        <td>{e.sensor_id || "网关级事件"}</td>
                        <td>
                          {{
                            heartbeat: "有效心跳",
                            telemetry_received: "已验证通信收到报文",
                            communication_error: "通信错误",
                          }[e.event_type] || e.event_type}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination data={d} page={page} setPage={setPage} />
            </>
          ) : (
            <Empty>暂无通信事件</Empty>
          )
        }
      </State>
    </Panel>
  );
}
function RawDetail({ id, close }) {
  const data = useData("/telemetry/raw/" + encodeURIComponent(id));
  return (
    <DetailDrawer title={"原始记录 #" + id} close={close}>
      <State state={data}>
        {(r) => (
          <>
            <dl className="detail-grid">
              {[
                ["网关", r.gateway_id],
                ["仪器", r.sensor_id],
                ["服务器接收时间", fmt(r.received_at)],
                ["设备原始时间", r.device_timestamp],
                ["来源", r.source],
                ["传输方式", r.transport],
                ["消息编号", r.message_id],
                ...(r.mqtt_topic
                  ? [
                      ["MQTT 主题", r.mqtt_topic],
                      ["服务质量", "QoS " + r.mqtt_qos],
                      ["保留报文", r.mqtt_retained ? "是" : "否"],
                      ["上报序号", r.report_sequence == null ? "—" : String(r.report_sequence)],
                      ["去重依据", r.message_id ? "网关和消息编号" : "无稳定编号，逐条保留"],
                    ]
                  : []),
                ["重复引用", r.duplicate_of ? "#" + r.duplicate_of : "—"],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || "—"}</dd>
                </div>
              ))}
            </dl>
            <div className="quality-grid">
              {[
                ["通信", r.communication_quality],
                ["协议", r.protocol_quality],
                ["测量值", r.value_quality],
                ["时间", r.time_quality],
              ].map(([k, v]) => (
                <span key={k}>
                  {k} <Status value={v} />
                </span>
              ))}
            </div>
            {r.parse_error && (
              <p className="error" role="status">
                处理原因：{r.parse_error}
              </p>
            )}
            {(r.rain_request || r.flow_request) && (
              <p className="scope-text">
                只读请求 <code>{r.rain_request || r.flow_request}</code>
                {r.flow_first_raw_id && " · 同轮瞬时流量原文 #" + r.flow_first_raw_id}
              </p>
            )}
            <p className="scope-text">原始字节（十六进制）</p>
            <pre className="raw-bytes">{r.raw_payload}</pre>
            {r.profile_snapshot ? (
              <details className="raw-profile">
                <summary>查看本次解析使用的档案快照（#{r.profile_id}）</summary>
                <pre className="audit-json">{JSON.stringify(JSON.parse(r.profile_snapshot), null, 2)}</pre>
              </details>
            ) : (
              <p className="form-note">本报文未记录协议档案版本，不能推定解析或校准依据。</p>
            )}
            {r.measurements?.length > 0 && (
              <>
                <h3>此报文的解码结果</h3>
                <p className="notice">未通过质量核验的记录不计入监测和统计。</p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>指标</th>
                        <th>解码数值</th>
                        <th>指标语义</th>
                        <th>测量质量</th>
                        <th>时间质量</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.measurements.map((m) => (
                        <tr key={m.id}>
                          <td>{m.measurement_code}</td>
                          <td>
                            {displayReading(m,m.value)} {m.unit}
                          </td>
                          <td>{semanticsLabels[m.semantics] || "待核实"}</td>
                          <td>
                            <Status value={m.value_quality} />
                          </td>
                          <td>
                            <Status value={m.time_quality} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {r.sensor_id && (
              <Link to={"/monitor?sensor_id=" + encodeURIComponent(r.sensor_id)}>查看该仪器有效测量 →</Link>
            )}
          </>
        )}
      </State>
    </DetailDrawer>
  );
}
