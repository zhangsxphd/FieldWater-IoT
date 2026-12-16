import { usePreferences } from "../preferences.js";
import { useDismiss } from "../components/useDismiss.js";
import { Link } from "react-router-dom";
import { useScope } from "../layouts/Scope.jsx";
import { PageTools } from "../layouts/AppLayout.jsx";
import { FormDialog, MetricCard } from "../components/WorkspaceKit.jsx";
import { displayName } from "../labels.js";
import AddInstrument, { MqttAccount } from "../components/AddInstrument.jsx";
import InstrumentPanel, { InstrumentRows } from "../components/InstrumentPanel.jsx";
import React, { useContext, useEffect, useState } from "react";
import { Wrench, Plus, RotateCcw, Monitor, Wifi, Search } from "lucide-react";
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

const narrow = window.matchMedia("(max-width: 1020px)");
export default function Equipment({ gateway = false }) {
  const { catalog, filters, to, search } = useScope();
  const hosted = useContext(RuntimeMode) === "hosted";
  const limit = Number(usePreferences().pageSize);
  const [keyword, find] = useState("");
  const [selectedType, choose] = useState("");
  const [status, filterStatus] = useState("");
  const [installation, installed] = useState("");
  const [page, setPage] = useState(null);
  const [mobile, setMobile] = useState(narrow.matches);
  useEffect(() => {
    const resize = () => setMobile(narrow.matches);
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, []);
  const [focus, setFocus] = useState(undefined);
  function firstPage() {
    setPage(0);
    setFocus(undefined);
  }
  const [params, setParams] = useSearchParams();
  useDismiss(
    !gateway && !mobile && (focus != null || (focus === undefined && params.has("focus"))),
    ".instrument-panel,.instrument-list tr",
    () => setFocus(null),
  );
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
    firstPage();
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
  const all = data.data || [];
  const active = all;
  const rows = all;
  const category = selectedType;
  function afterDelete() {
    clearNotice();
    setNotice("设备及关联数据已永久删除");
    setFocus(null);
    setParams(query(filters), { replace: true });
    gateways.reload();
    sensors.reload();
  }
  function openEditor(row) {
    clearNotice();
    if (mobile) setFocus(null);
    setEditor({ ...row, transport: gateways.data?.find((g) => g.id === row.gateway_id)?.transport });
  }
  const displayed = rows.filter(
    (r) =>
      (gateway || !params.get("gateway_id") || r.gateway_id === params.get("gateway_id")) &&
      (!category || r.type === category) &&
      (!status || (gateway ? r.status : r.gateway_status) === status || r.data_status === status) &&
      (!installation || Boolean(r.installation) === (installation === "installed")) &&
      [
        r.name,
        r.id,
        r.device_code,
        r.station_name,
        r.province,
        r.city,
        r.model,
        r.gateway_id,
        r.location,
        r.installation?.plot_name,
        r.installation?.experiment_name,
        r.installation?.site_name,
      ].some((v) => v?.toLowerCase().includes(keyword.trim().toLowerCase())),
  );
  const preferred = focus === undefined && page == null ? (params.get("focus") ?? undefined) : focus;
  const at = displayed.findIndex((r) => r.id === preferred);
  const current = Math.min(
    page ?? Math.floor(Math.max(0, at) / limit),
    Math.max(0, Math.ceil(displayed.length / limit) - 1),
  );
  const shown = displayed.slice(current * limit, (current + 1) * limit);
  const inspected = gateway ? null : shown.find((r) => r.id === preferred);
  const ownership = ["plot_id", "experiment_id", "site_id"].find((k) => filters[k]);
  const actions = (
    <>
      <Refresh onClick={data.reload} />
      <button
        className="primary"
        aria-label={gateway ? "登记网关" : "添加仪器"}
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
        <span>{gateway ? "登记网关" : "添加仪器"}</span>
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
        <PageTools>{actions}</PageTools>
      )}
      {adding && (
        <AddInstrument
          close={closeAdd}
          reload={(result) => {
            reset();
            setSaved(result);
            if (!mobile) {
              setPage(null);
              setFocus(result.id);
            }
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
            setFocus(undefined);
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
      {!adding && !gateway && editor?.id && (
        <AddInstrument
          device={editor}
          close={() => setEditor(null)}
          reload={() => {
            setEditor(null);
            setNotice("信息已更新");
            sensors.reload();
          }}
        />
      )}
      {!adding && editor && (gateway || !editor.id) && (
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
              {tab === "gateways" ? "MQTT 需要独立的设备凭据。" : "关联网关和仪器类型保存后固定。"}{" "}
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
      <div className={gateway ? "gateway-list" : "inventory-layout"} data-open={!!inspected}>
        <div>
          {!gateway && (
            <div className="metrics-strip">
              <MetricCard
                icon={Monitor}
                label="仪器总数"
                tone="forest"
                value={data.data ? active.length : "—"}
                unit="台"
                onClick={reset}
              />
              <MetricCard
                icon={Wifi}
                label="通信在线"
                tone="green"
                value={data.data ? active.filter((r) => r.gateway_status === "online").length : "—"}
                unit="台"
                onClick={() => {
                  filterStatus("online");
                  firstPage();
                }}
              />
              <MetricCard
                icon={Wrench}
                label="未安装"
                tone="neutral"
                value={data.data ? active.filter((r) => !r.installation).length : "—"}
                unit="台"
                onClick={() => {
                  reset();
                  installed("missing");
                }}
              />
            </div>
          )}
          <Panel>
            {!gateway && (
              <div className="inventory-tabs" role="group" aria-label="仪器类型筛选">
                {[
                  ["", "全部设备"],
                  ...["electromagnetic_flow", "rainfall", "water_level"].map((k) => [k, types[k]]),
                ].map(([key, label]) => {
                  return (
                    <button
                      key={key}
                      aria-pressed={category === key}
                      onClick={() => {
                        choose(key);
                        firstPage();
                      }}
                    >
                      {label}
                      <small>{data.data ? active.filter((r) => !key || r.type === key).length : "—"}</small>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="filters inventory-filter">
              <div className="search-box">
                <Search size={17} />
                <input
                  type="search"
                  aria-label="搜索设备"
                  placeholder={gateway ? "名称、编号或型号" : "名称、编号、IMEI、试验或小区"}
                  value={keyword}
                  onChange={(e) => {
                    find(e.target.value);
                    firstPage();
                  }}
                />
              </div>
              <select
                aria-label="设备状态"
                value={status}
                onChange={(e) => {
                  filterStatus(e.target.value);
                  firstPage();
                }}
              >
                <option value="">全部状态</option>
                <optgroup label="通信状态">
                  {["online", "offline", "pending", "communication_error", "timeout_unconfigured"].map(
                    (k) => (
                      <option key={k} value={k}>
                        {labels[k]}
                      </option>
                    ),
                  )}
                </optgroup>
                {!gateway && (
                  <optgroup label="数据状态">
                    {[
                      "fresh",
                      "no_data",
                      "stale",
                      "unverified",
                      "invalid_data",
                      "freshness_unconfigured",
                    ].map((k) => (
                      <option key={k} value={k}>
                        {labels[k]}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {!gateway && (
                <select
                  aria-label="设备归属"
                  value={ownership ? ownership + ":" + filters[ownership] : installation}
                  onChange={(e) => {
                    const [key, ...parts] = e.target.value.split(":");
                    const id = parts.join(":");
                    installed(id ? "" : key);
                    firstPage();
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
                    !gateway ? (
                      <InstrumentRows
                        rows={shown}
                        selected={inspected?.id}
                        pick={setFocus}
                        edit={openEditor}
                        gateways={gateways.data}
                        stale={!!sensors.error}
                        deleted={afterDelete}
                      />
                    ) : (
                      <div className="table-wrap inventory-table">
                        <table>
                          <thead>
                            <tr>
                              {["网关", "通信方式", "通信状态", "最近有效通信", "关联仪器", "操作"].map(
                                (x) => (
                                  <th key={x}>{x}</th>
                                ),
                              )}
                            </tr>
                          </thead>
                          <tbody>
                            {shown.map((r) => (
                              <tr
                                key={r.id}
                                onDoubleClick={(event) => {
                                  if (!event.target.closest("button,a")) {
                                    clearNotice();
                                    setEditor(r);
                                  }
                                }}
                              >
                                <td>
                                  {r.name}
                                  <small>
                                    {r.id} {r.model}
                                  </small>
                                </td>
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
                                <td>
                                  <div className="row-actions text-actions">
                                    <button
                                      onClick={() => {
                                        clearNotice();
                                        setEditor(r);
                                      }}
                                    >
                                      修改
                                    </button>
                                    {hosted && r.flow_sensor && (
                                      <button
                                        className="withdraw-button"
                                        onClick={() => {
                                          clearNotice();
                                          setRemoval({ id: r.flow_sensor, imei: r.id });
                                        }}
                                      >
                                        撤销开户
                                      </button>
                                    )}
                                    <Link to={"/diagnostics?gateway_id=" + encodeURIComponent(r.id)}>
                                      接收记录
                                    </Link>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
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
                    <Pagination
                      data={{ total: displayed.length, limit }}
                      page={current}
                      setPage={(n) => {
                        setFocus(undefined);
                        setPage(n);
                      }}
                    />
                  )}
                </>
              )}
            </State>
          </Panel>
        </div>
        {inspected && (
          <InstrumentPanel
            row={inspected}
            key={inspected.id}
            gateway={gateways.data?.find((g) => g.id === inspected.gateway_id)}
            mobile={mobile}
            stale={!!sensors.error}
            close={() => setFocus(null)}
            reload={sensors.reload}
            edit={() => openEditor(inspected)}
            listingChanged={afterDelete}
          />
        )}
      </div>
    </>
  );
}
