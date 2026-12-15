import { ScopeLink as Link, useScope } from "../layouts/Scope.jsx";
import MeterGroups from "../components/MeterGroups.jsx";
import AddInstrument from "../components/AddInstrument.jsx";
import React, { useContext, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import {
  api,
  RuntimeMode,
  useData,
  State,
  Panel,
  Empty,
  Status,
  fmt,
  types,
  Refresh,
} from "../shared.jsx";
const gatewayFields = [
  ["id", "网关编号", true],
  ["name", "网关名称", true],
  ["manufacturer", "厂家"],
  ["model", "型号"],
  ["firmware_version", "固件版本"],
  ["transport", "通信方式"],
  ["timeout_seconds", "通信超时（秒）"],
  ["location", "安装位置"],
  ["notes", "备注"],
];
const sensorFields = [
  ["id", "仪器编号", true],
  ["name", "仪器名称", true],
  ["manufacturer", "厂家"],
  ["model", "型号"],
  ["unit", "输出单位"],
  ["freshness_seconds", "有效数据时效（秒）"],
  ["location", "安装位置"],
  ["notes", "备注"],
];
function EquipmentDialog({ title, saving, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="equipment-dialog" ref={ref} aria-label={title}
      onCancel={event => saving ? event.preventDefault() : close()}>
      <header>
        <h2>{title}</h2>
        <button type="button" aria-label="关闭" disabled={saving} onClick={close}><X size={18} /></button>
      </header>
      {children}
    </dialog>
  );
}

function DeleteFlow({ target, close, done }) {
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { id, imei } = target;
  async function remove(event) {
    event.preventDefault();
    if (saving || confirm !== imei.slice(-4)) return;
    setSaving(true);
    try {
      await api("/instruments/" + encodeURIComponent(id), {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imei, confirm }),
      });
      done();
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }
  return (
    <EquipmentDialog title="删除流量计" saving={saving} close={close}>
      <form className="withdraw-flow" onSubmit={remove}>
        <strong>{id} · IMEI {imei}</strong>
        <p>将删除这台流量计和它独占的网关，撤销田水智联的接入权限。已收到报文或已关联业务记录的设备不能删除。</p>
        <label>输入 IMEI 末四位确认
          <input inputMode="numeric" autoComplete="off" maxLength={4} value={confirm}
            onChange={event => setConfirm(event.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={saving} onClick={close}>取消</button>
          <button className="danger" disabled={saving || confirm !== imei.slice(-4)}>{saving ? "删除中…" : "确认删除"}</button>
        </footer>
      </form>
    </EquipmentDialog>
  );
}

export default function Equipment() {
  const { filters, to, search } = useScope();
  const hosted = useContext(RuntimeMode) === "hosted";
  const [keyword, find] = useState("");
  const [category, choose] = useState("");
  const [params, setParams] = useSearchParams(),
    tab = hosted && params.get("tab") === "groups" ? "groups" : params.get("tab") === "gateways" ? "gateways" : "sensors";
  const gateways = useData(tab === "groups" ? null : to("/gateways"), 30000, true),
    sensors = useData(tab === "sensors" ? to("/dashboard/readings") : null, 30000, true);
  // Registration can use any existing gateway. Never limit the form to those already installed here.
  const registration = useData(search && tab === "sensors" ? "/gateways" : null);
  const choices = search ? registration : gateways;
  const adding = tab === "sensors" && params.get("add") === "1";
  const data = tab === "gateways" ? gateways : sensors;
  const [removal, setRemoval] = useState(null);
  const [editor, setEditor] = useState(null),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState("");
  function changeTab(next) {
    setParams({ ...filters, tab: next, ...(next === "groups" && { group:"flow" }) });
    find("");
    choose("");
    setEditor(null);
    setError("");
    setNotice("");
  }
  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const values = Object.fromEntries(new FormData(e.currentTarget)),
      editing = Boolean(editor.id);
    try {
      await api(
        (tab === "gateways" ? "/gateways" : "/devices") +
          (editing ? "/" + encodeURIComponent(editor.id) : ""),
        {
          method: editing ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(values),
        },
      );
      setEditor(null);
      setNotice(
        editing
          ? "信息已更新"
          : "登记成功。",
      );
      gateways.reload();
      sensors.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="equipment-tools">
        <div className="tabs">
          <button
            className={tab === "sensors" ? "active" : ""}
            onClick={() => changeTab("sensors")}
          >
            传感器管理
          </button>
          <button
            className={tab === "gateways" ? "active" : ""}
            onClick={() => changeTab("gateways")}
          >
            网关管理
          </button>
          {hosted && <button className={tab === "groups" ? "active" : ""} onClick={() => changeTab("groups")}>分组与采集</button>}
        </div>
        {!adding && tab !== "groups" && <button className="primary" onClick={() => {
          setNotice("");
          setError("");
          if (tab === "gateways") setEditor({});
          else { setEditor(null); setParams({ ...filters, add: "1" }); }
        }}>
          {tab === "gateways" ? "登记网关" : "添加仪器"}
        </button>}
      </div>
      {tab === "groups" && <><p className="scope-text">通信组配置适用于组内全部仪器，切换基地和试验不会改变采集设置。</p><MeterGroups /></>}
      {adding && <AddInstrument close={() => changeTab("sensors")}
        reload={() => { gateways.reload(); sensors.reload(); }}
        shared={choices.data?.length ? () => { changeTab("sensors"); setEditor({}); } : null} />}
      {removal && <DeleteFlow target={removal} close={() => setRemoval(null)} done={() => {
        setRemoval(null);
        setNotice("已删除流量计 " + removal.id + " 和独占网关，本站接入权限已撤销。");
        gateways.reload();
        sensors.reload();
      }} />}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      {!adding && tab !== "groups" && editor && (
        <EquipmentDialog
          title={
            (editor.id ? "修改" : "登记") +
            (tab === "gateways" ? "网关" : "仪器")
          }
          close={() => setEditor(null)}
          saving={saving}
        >
          <form
            className="form-grid"
            key={tab + (editor.id || "new")}
            onSubmit={submit}
          >
            {tab === "sensors" && (
              <>
                <label>
                  关联网关 *
                  <select
                    name="gateway_id"
                    required
                    defaultValue={
                      editor.gateway_id || params.get("gateway_id") || ""
                    }
                    disabled={Boolean(editor.id)}
                  >
                    <option value="">选择已登记网关</option>
                    {choices.data?.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {g.id}
                      </option>
                    ))}
                  </select>
                  {editor.id && (
                    <input
                      type="hidden"
                      name="gateway_id"
                      value={editor.gateway_id}
                    />
                  )}
                </label>
                <label>
                  仪器类型 *
                  <select
                    name="type"
                    required
                    defaultValue={editor.type || ""}
                    disabled={Boolean(editor.id)}
                  >
                    <option value="">请选择</option>
                    {Object.entries(types).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  {editor.id && (
                    <input type="hidden" name="type" value={editor.type} />
                  )}
                </label>
              </>
            )}
            {(tab === "gateways" ? gatewayFields : sensorFields).map(
              ([name, label, required]) => (
                <label key={name}>
                  {label}
                  {required ? " *" : ""}
                  {name === "transport" && <datalist id="transports"><option value="MQTT" /></datalist>}
                  <input
                    list={name === "transport" ? "transports" : undefined}
                    name={name}
                    defaultValue={editor[name] ?? ""}
                    required={required}
                    readOnly={name === "id" && Boolean(editor.id)}
                    maxLength={name === "notes" ? 2000 : 200}
                    type={name.endsWith("_seconds") ? "number" : "text"}
                    min={name.endsWith("_seconds") ? 1 : undefined}
                    step={name.endsWith("_seconds") ? 1 : undefined}
                  />
                </label>
              ),
            )}
            <p className="form-note">
              {tab === "gateways"
                ? "MQTT 需要独立的设备凭据。"
                : "保存后，关联网关、编号和类型不可直接更改。"}{" "}
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <footer>
              <button type="button" disabled={saving} onClick={() => setEditor(null)}>取消</button>
              <button className="primary" disabled={saving}>{saving ? "保存中…" : "保存"}</button>
            </footer>
          </form>
        </EquipmentDialog>
      )}
      {!adding && tab !== "groups" && <Panel
        title={tab === "gateways" ? "已登记网关" : "已登记仪器"}
        extra={<Refresh onClick={data.reload} />}
      >
        <div className="filters inventory-filter">
          <input type="search" aria-label="搜索设备" placeholder="搜索名称、型号、编号或 IMEI" value={keyword} onChange={e => find(e.target.value)} />
          {tab === "sensors" && <select aria-label="仪器类型筛选" value={category} onChange={e => choose(e.target.value)}>
            <option value="">全部类型</option>{Object.entries(types).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select>}
        </div>
        <State state={data}>
          {(rows) => {
            const shown = rows.filter(r =>
              (tab !== "sensors" || !params.get("gateway_id") || r.gateway_id === params.get("gateway_id")) &&
              (!category || r.type === category) && [r.name, r.id, r.model, r.gateway_id].some(v =>
                v?.toLowerCase().includes(keyword.trim().toLowerCase())));
            return (
              <>
                {tab === "sensors" && params.get("gateway_id") && (
                  <p className="note">
                    当前网关：{params.get("gateway_id")}{" "}
                    <button onClick={() => setParams({ ...filters, tab: "sensors" })}>
                      查看全部
                    </button>
                  </p>
                )}
                {shown.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          {(tab === "gateways"
                            ? [
                                "网关",
                                "通信方式",
                                "通信状态",
                                "最近有效通信",
                                "关联仪器",
                                "操作",
                              ]
                            : [
                                "仪器",
                                "网关通信",
                                "自身数据状态",
                                "最近读数",
                                "最近有效数据接收时间",
                                "时效配置",
                                "操作",
                              ]
                          ).map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => (
                          <tr key={r.id}>
                            <td>
                              {tab === "sensors" ? (
                                <Link
                                  to={"/devices/" + encodeURIComponent(r.id)}
                                >
                                  {r.name}
                                </Link>
                              ) : (
                                r.name
                              )}
                              <small>
                                {r.id}
                                {r.type ? " · " + types[r.type] : ""}{r.model && " · " + r.model}
                              </small>
                              {r.installation && <small>{[r.installation.site_name, r.installation.experiment_name, r.installation.plot_name].filter(Boolean).join(" / ")}</small>}
                            </td>
                            {tab === "gateways" ? (
                              <>
                                <td>{r.transport || "待核实"}</td>
                                <td>
                                  <Status value={r.status} />
                                </td>
                                <td>{fmt(r.last_contact)}</td>
                                <td>
                                  <Link
                                    to={
                                      "/devices?tab=sensors&gateway_id=" +
                                      encodeURIComponent(r.id)
                                    }
                                  >
                                    {r.sensor_count} 台
                                  </Link>
                                </td>
                              </>
                            ) : (
                              <>
                                <td>
                                  <Link to="/devices?tab=gateways">
                                    {r.gateway_name}
                                  </Link>
                                  <br />
                                  <Status value={r.gateway_status} />
                                </td>
                                <td>
                                  <Status value={r.data_status} />
                                </td>
                                <td>{r.metrics.map(m => <small key={JSON.stringify([m.measurement_code, m.unit])}>
                                  {m.measurement_code} · {m.preview?.value ?? m.latest_value ?? "—"} {m.unit}
                                  {m.preview && (m.preview.stale ? " · 待核实，已过期" : " · 待核实")}
                                </small>)}{!r.metrics.length && "—"}</td>
                                <td>{fmt(r.last_valid_received_at)}</td>
                                <td>
                                  {r.freshness_seconds
                                    ? r.freshness_seconds + " 秒"
                                    : "未配置"}
                                </td>
                              </>
                            )}
                            <td>
                              <div className="row-actions">
                                <button
                                  onClick={() => {
                                    setNotice("");
                                    setEditor(r);
                                    setError("");
                                  }}
                                >
                                  修改
                                </button>
                                {hosted && (tab === "gateways" ? r.flow_sensor : r.flow) && (
                                  <button className="withdraw-button" onClick={() => {
                                    setNotice("");
                                    setRemoval(tab === "gateways" ? { id: r.flow_sensor, imei: r.id } : { id: r.id, imei: r.gateway_id });
                                  }}>删除</button>
                                )}
                                <Link
                                  to={
                                    "/diagnostics?" +
                                    (tab === "gateways"
                                      ? "gateway_id="
                                      : "sensor_id=") +
                                    encodeURIComponent(r.id)
                                  }
                                >
                                  接收记录
                                </Link>
                                {tab === "sensors" && (
                                  <Link
                                    to={
                                      "/monitor?sensor_id=" +
                                      encodeURIComponent(r.id)
                                    }
                                  >
                                    监测
                                  </Link>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : keyword || category ? <Empty>没有匹配的设备</Empty> : search ?
                  <Empty to="/research" action="查看安装记录">范围内暂无在用设备</Empty> : (
                  <Empty
                    hint={
                      tab === "gateways"
                        ? "单表设备可直接添加仪器，系统会自动关联。"
                        : "点击「添加仪器」，填写仪器编号和设备 IMEI。"
                    }
                    to={tab === "gateways" ? "/devices?add=1" : undefined}
                    action="添加仪器"
                  >
                    {tab === "gateways" ? "暂无网关" : "暂无关联仪器"}
                  </Empty>
                )}
              </>
            );
          }}
        </State>
      </Panel>}
    </>
  );
}
