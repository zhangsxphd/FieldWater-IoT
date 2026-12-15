import { Link } from "react-router-dom";
import { useScope } from "../layouts/Scope.jsx";
import { FormDialog, MetricCard } from "../components/WorkspaceKit.jsx";
import { displayName } from "../labels.js";
import AddInstrument, { MqttAccount } from "../components/AddInstrument.jsx";
import React, { useContext, useState } from "react";
import { Bell, CloudRain, Grid2X2, Plus, RotateCcw, Server, Waves, Wifi, Gauge, Search } from "lucide-react";
import { Navigate, useSearchParams } from "react-router-dom";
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
  labels,
  query,
  Refresh,
  Pagination,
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
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imei, confirm }),
      });
      done();
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }
  return (
    <FormDialog title="删除流量计" saving={saving} close={close}>
      <form className="withdraw-flow" onSubmit={remove}>
        <strong>
          {id} · IMEI {imei}
        </strong>
        <p>
          将删除这台流量计和它独占的网关，撤销田水智联的接入权限。已收到报文或已关联业务记录的设备不能删除。
        </p>
        <label>
          输入 IMEI 末四位确认
          <input
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" disabled={saving} onClick={close}>
            取消
          </button>
          <button className="danger" disabled={saving || confirm !== imei.slice(-4)}>
            {saving ? "删除中…" : "确认删除"}
          </button>
        </footer>
      </form>
    </FormDialog>
  );
}

const icons = { electromagnetic_flow: Waves, rainfall: CloudRain, water_level: Gauge };
export default function Equipment({ gateway = false }) {
  const { catalog, filters, to, search } = useScope();
  const hosted = useContext(RuntimeMode) === "hosted";
  const [keyword, find] = useState("");
  const [category, choose] = useState("");
  const [status, filterStatus] = useState("");
  const [installation, installed] = useState("");
  const [page, setPage] = useState(0);
  const [params, setParams] = useSearchParams();
  const tab = gateway ? "gateways" : "sensors";
  const gateways = useData("/gateways", 30000, true);
  const sensors = useData(gateway ? null : to("/dashboard/readings"), 30000, true);
  const choices = gateways;
  const adding = !gateway && params.get("add") === "1";
  const data = gateway ? gateways : sensors;
  const [saved, setSaved] = useState(null);
  const [removal, setRemoval] = useState(null);
  const [editingRow, setEditingRow] = useState(null),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState("");
  const editor = editingRow || sensors.data?.find((r) => r.id === params.get("edit"));
  function setEditor(row) {
    if (params.has("edit")) setParams({}, { replace: true });
    setEditingRow(row);
  }
  if (!gateway && params.get("tab") === "gateways") return <Navigate replace to="/maintenance/gateways" />;
  if (!gateway && params.get("tab") === "groups")
    return <Navigate replace to={"/maintenance/mqtt?" + query({ group: params.get("group") })} />;
  function clearNotice() {
    setSaved(null);
    setNotice("");
    setError("");
  }
  function reset() {
    setParams({});
    find("");
    choose("");
    filterStatus("");
    installed("");
    setPage(0);
  }
  function closeAdd() {
    const next = new URLSearchParams(params);
    next.delete("add");
    next.delete("group");
    setParams(next, { replace: true });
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
      setNotice(editing ? "信息已更新" : "登记成功。");
      gateways.reload();
      sensors.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  const rows = data.data || [];
  const displayed = rows.filter(
    (r) =>
      (gateway || !params.get("gateway_id") || r.gateway_id === params.get("gateway_id")) &&
      (!category || r.type === category) &&
      (!status || (gateway ? r.status : r.gateway_status) === status || r.data_status === status) &&
      (!installation || Boolean(r.installation) === (installation === "installed")) &&
      [r.name, r.id, r.model, r.gateway_id].some((v) =>
        v?.toLowerCase().includes(keyword.trim().toLowerCase()),
      ),
  );
  const current = Math.min(page, Math.max(0, Math.ceil(displayed.length / 20) - 1));
  const shown = displayed.slice(current * 20, (current + 1) * 20);
  const ownership = ["plot_id", "experiment_id", "site_id"].find((k) => filters[k]);
  const actions = (
    <>
      <Refresh onClick={data.reload} />
      <button
        className="primary"
        onClick={() => {
          clearNotice();
          if (gateway) setEditor({});
          else {
            setEditor(null);
            setParams({ ...Object.fromEntries(params), add: "1" });
          }
        }}
      >
        <Plus size={18} />
        {gateway ? "登记网关" : "添加仪器"}
      </button>
    </>
  );
  return (
    <>
      {gateway ? (
        <div className="equipment-tools">
          <h2>网关与通信</h2>
          <div className="row-actions">
            <Link to="/devices">设备管理</Link>
            {actions}
          </div>
        </div>
      ) : (
        <div className="heading-actions">{actions}</div>
      )}
      {!gateway && (
        <>
          <div className="choice-tabs" role="group" aria-label="仪器类型筛选">
            {[["", "全部设备"], ...Object.entries(types)].map(([key, label]) => {
              const Icon = icons[key] || Grid2X2;
              return (
                <button
                  key={key}
                  aria-pressed={category === key}
                  onClick={() => {
                    choose(key);
                    setPage(0);
                  }}
                >
                  <Icon size={21} />
                  {label}（{data.data ? rows.filter((r) => !key || r.type === key).length : "—"}）
                </button>
              );
            })}
          </div>
          <div className="metrics-strip">
            <MetricCard
              icon={Server}
              label="仪器总数"
              tone="forest"
              value={data.data?.length ?? "—"}
              unit="台"
              onClick={reset}
            />
            <MetricCard
              icon={Wifi}
              label="通信在线"
              tone="blue"
              value={data.data?.filter((r) => r.gateway_status === "online").length ?? "—"}
              unit="台"
              onClick={() => {
                filterStatus("online");
                setPage(0);
              }}
            />
            <MetricCard
              icon={Bell}
              label="未安装"
              tone="amber"
              value={data.data?.filter((r) => !r.installation).length ?? "—"}
              unit="台"
              onClick={() => {
                reset();
                installed("missing");
              }}
            />
          </div>
        </>
      )}
      {adding && (
        <AddInstrument
          close={closeAdd}
          reload={(result) => {
            reset();
            setSaved(result);
            gateways.reload();
            sensors.reload();
          }}
          shared={
            choices.data?.length
              ? () => {
                  closeAdd();
                  setEditor({});
                }
              : null
          }
        />
      )}
      {saved && (
        <div className="saved-instrument" role="status">
          <strong>{saved.name} 已添加</strong>
          {saved.mqtt && (
            <MqttAccount key={saved.id} id={saved.id} state={saved.mqtt.state} group={saved.mqtt.group} />
          )}
          <Link to={"/devices/" + encodeURIComponent(saved.id)}>查看仪器详情 →</Link>
          {saved.mqtt && (
            <Link to={"/maintenance/mqtt?group=" + saved.mqtt.group}>
              查看{saved.mqtt.group === "rain" ? "雨量计" : "流量计"}总组 →
            </Link>
          )}
          <button className="link" onClick={() => setSaved(null)}>
            关闭
          </button>
        </div>
      )}
      {removal && (
        <DeleteFlow
          target={removal}
          close={() => setRemoval(null)}
          done={() => {
            setSaved(null);
            setRemoval(null);
            setNotice("已删除流量计 " + removal.id + " 和独占网关，本站接入权限已撤销。");
            gateways.reload();
            sensors.reload();
          }}
        />
      )}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      {!adding && editor && (
        <FormDialog
          title={(editor.id ? "修改" : "登记") + (tab === "gateways" ? "网关" : "仪器")}
          close={() => setEditor(null)}
          saving={saving}
        >
          <form className="form-grid" key={tab + (editor.id || "new")} onSubmit={submit}>
            {tab === "sensors" && (
              <>
                <label>
                  关联网关 *
                  <select
                    name="gateway_id"
                    required
                    defaultValue={editor.gateway_id || params.get("gateway_id") || ""}
                    disabled={Boolean(editor.id)}
                  >
                    <option value="">选择已登记网关</option>
                    {choices.data?.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {g.id}
                      </option>
                    ))}
                  </select>
                  {editor.id && <input type="hidden" name="gateway_id" value={editor.gateway_id} />}
                </label>
                <label>
                  仪器类型 *
                  <select name="type" required defaultValue={editor.type || ""} disabled={Boolean(editor.id)}>
                    <option value="">请选择</option>
                    {Object.entries(types).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  {editor.id && <input type="hidden" name="type" value={editor.type} />}
                </label>
              </>
            )}
            {(tab === "gateways" ? gatewayFields : sensorFields).map(([name, label, required]) => (
              <label key={name}>
                {label}
                {required ? " *" : ""}
                {name === "transport" && (
                  <datalist id="transports">
                    <option value="MQTT" />
                  </datalist>
                )}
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
            ))}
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
              <button type="button" disabled={saving} onClick={() => setEditor(null)}>
                取消
              </button>
              <button className="primary" disabled={saving}>
                {saving ? "保存中…" : "保存"}
              </button>
            </footer>
          </form>
        </FormDialog>
      )}
      <Panel>
        <div className="filters inventory-filter">
          <div className="search-box">
            <Search size={17} />
            <input
              type="search"
              aria-label="搜索设备"
              placeholder="搜索设备名称、编号、型号或 IMEI"
              value={keyword}
              onChange={(e) => {
                find(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <select
            aria-label="设备状态"
            value={status}
            onChange={(e) => {
              filterStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">全部状态</option>
            <optgroup label="通信状态">
              {["online", "offline", "pending", "communication_error", "timeout_unconfigured"].map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </optgroup>
            {!gateway && (
              <optgroup label="数据状态">
                {["fresh", "no_data", "stale", "unverified", "invalid_data", "freshness_unconfigured"].map(
                  (k) => (
                    <option key={k} value={k}>
                      {labels[k]}
                    </option>
                  ),
                )}
              </optgroup>
            )}
          </select>
          {!gateway && (
            <select
              aria-label="设备归属"
              value={ownership ? ownership + ":" + filters[ownership] : installation}
              onChange={(e) => {
                const [key, id] = e.target.value.split(":");
                installed(id ? "" : key);
                setPage(0);
                setParams(query({ gateway_id: params.get("gateway_id"), ...(id && { [key]: id }) }));
              }}
            >
              <option value="">全部归属</option>
              <option value="missing">未安装</option>
              <option value="installed">已安装</option>
              {[
                ["sites", "基地", "site_id"],
                ["experiments", "试验", "experiment_id"],
                ["plots", "小区", "plot_id"],
              ].map(([list, title, key]) => (
                <optgroup label={title} key={list}>
                  {catalog.data?.[list].map((r) => (
                    <option key={r.id} value={key + ":" + r.id}>
                      {r.experiment_name && r.experiment_name + " / "}
                      {displayName(r)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          <button onClick={reset}>
            <RotateCcw size={15} />
            重置
          </button>
        </div>
        <State state={data}>
          {() => (
            <>
              {tab === "sensors" && params.get("gateway_id") && (
                <p className="note">
                  当前网关：{params.get("gateway_id")}{" "}
                  <button onClick={() => setParams({ ...filters, tab: "sensors" })}>查看全部</button>
                </p>
              )}
              {shown.length ? (
                <div className={"table-wrap inventory-table" + (tab === "sensors" ? " mobile-list" : "")}>
                  <table>
                    <thead>
                      <tr>
                        {(tab === "gateways"
                          ? ["网关", "通信方式", "通信状态", "最近有效通信", "关联仪器", "操作"]
                          : [
                              "设备名称",
                              "设备类型",
                              "设备编号",
                              "IMEI / 网关",
                              "所属小区",
                              "最新读数",
                              "通信状态",
                              "数据状态",
                              "安装状态",
                              "有效接收",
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
                              <Link to={"/devices/" + encodeURIComponent(r.id)}>{r.name}</Link>
                            ) : (
                              r.name
                            )}
                            {gateway && (
                              <small>
                                {r.id} {r.model}
                              </small>
                            )}
                          </td>
                          {tab === "gateways" ? (
                            <>
                              <td>{r.transport || "待核实"}</td>
                              <td>
                                <Status value={r.status} />
                              </td>
                              <td>{fmt(r.last_contact)}</td>
                              <td>
                                <Link to={"/devices?tab=sensors&gateway_id=" + encodeURIComponent(r.id)}>
                                  {r.sensor_count} 台
                                </Link>
                              </td>
                            </>
                          ) : (
                            <>
                              <td>
                                <span className="type-cell">
                                  {React.createElement(icons[r.type] || Server, { size: 17 })}
                                  {types[r.type]}
                                </span>
                              </td>
                              <td>{r.id}</td>
                              <td>
                                <Link title={r.gateway_name} to="/maintenance/gateways">
                                  {r.gateway_id}
                                </Link>
                              </td>
                              <td
                                title={
                                  r.installation &&
                                  [r.installation.site_name, r.installation.experiment_name]
                                    .filter(Boolean)
                                    .join(" / ")
                                }
                              >
                                {r.installation?.plot_name || "—"}
                              </td>
                              <td>
                                {r.metrics.map((m) => (
                                  <span
                                    className="cell-reading"
                                    key={JSON.stringify([m.measurement_code, m.unit])}
                                    title={m.measurement_code}
                                  >
                                    {m.preview?.value ?? m.latest_value ?? "—"} {m.unit}
                                    {m.preview && (m.preview.stale ? " · 待核实，已过期" : " · 待核实")}
                                  </span>
                                ))}
                                {!r.metrics.length && "—"}
                              </td>
                              <td>
                                <Status value={r.gateway_status} />
                              </td>
                              <td
                                title={
                                  r.freshness_seconds
                                    ? "默认时效 " + r.freshness_seconds + " 秒"
                                    : "默认时效未配置"
                                }
                              >
                                <Status value={r.data_status} />
                              </td>
                              <td>
                                <span className={"status " + (r.installation ? "valid" : "unverified")}>
                                  {r.installation ? "已安装" : "未安装"}
                                </span>
                              </td>
                              <td>{fmt(r.last_valid_received_at)}</td>
                            </>
                          )}
                          <td>
                            <div className="row-actions text-actions">
                              <button
                                onClick={() => {
                                  clearNotice();
                                  setEditor(r);
                                  setError("");
                                }}
                              >
                                修改
                              </button>
                              {hosted && (tab === "gateways" ? r.flow_sensor : r.flow) && (
                                <button
                                  className="withdraw-button"
                                  onClick={() => {
                                    clearNotice();
                                    setRemoval(
                                      tab === "gateways"
                                        ? { id: r.flow_sensor, imei: r.id }
                                        : { id: r.id, imei: r.gateway_id },
                                    );
                                  }}
                                >
                                  删除
                                </button>
                              )}
                              <Link
                                to={
                                  "/diagnostics?" +
                                  (tab === "gateways" ? "gateway_id=" : "sensor_id=") +
                                  encodeURIComponent(r.id)
                                }
                              >
                                接收记录
                              </Link>
                              {tab === "sensors" && (
                                <Link to={"/monitor?sensor_id=" + encodeURIComponent(r.id)}>监测</Link>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : keyword || category || status || installation || params.has("gateway_id") ? (
                <Empty>没有匹配的设备</Empty>
              ) : search ? (
                <Empty to="/research" action="查看安装记录">
                  范围内暂无在用设备
                </Empty>
              ) : (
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
              {!!shown.length && (
                <Pagination data={{ total: displayed.length, limit: 20 }} page={current} setPage={setPage} />
              )}
            </>
          )}
        </State>
      </Panel>
    </>
  );
}
