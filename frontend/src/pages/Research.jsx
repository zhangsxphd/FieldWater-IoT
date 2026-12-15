import React, { useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import {
  Server,
  Wifi,
  CircleCheck,
  FlaskConical,
  Layers,
  Plus,
  Info,
  Map as MapIcon,
  LayoutGrid,
  Link2,
  PencilLine,
  Search,
  History,
  ChartNoAxesColumn,
} from "lucide-react";
import { useScope } from "../layouts/Scope.jsx";
import { useData, State, Panel, Empty, Refresh, fmt, query, post, localInput } from "../shared.jsx";
import { FormDialog } from "../components/WorkspaceKit.jsx";
import { displayName, displayText } from "../labels.js";
import Canvas from "../map/Canvas.jsx";

const localNow = () => {
  const now = new Date();
  return localInput(now.toISOString()) + ":" + String(now.getSeconds()).padStart(2, "0");
};
const tabs = [
  ["overview", "试验概况", LayoutGrid],
  ["layout", "田块布局", MapIcon],
  ["plots", "小区管理", Layers],
  ["instruments", "关联仪器", Link2],
];
const names = {
  sites: "新建基地",
  assign: "关联已有试验",
  experiments: "新建试验",
  plots: "新建小区",
  installations: "分配仪器",
  close: "解除关联",
};

export default function Research() {
  const { catalog } = useScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [term, find] = useState("");
  const [site, setSite] = useState(params.get("site_id") || "");
  const [editor, setEditor] = useState(null),
    [closing, setClosing] = useState(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const [target, selectTarget] = useState("");
  const [assignments, assign] = useState([]);
  const devices = useData("/dashboard/readings", 30000, true);
  const installed = useData("/installations", 30000, true);
  const { sites = [], experiments = [], plots = [] } = catalog.data || {};
  const sensor = params.get("sensor_id");
  const projects = experiments.filter(
    (r) => (!site || r.site_id === site) && displayName(r).toLowerCase().includes(term.trim().toLowerCase()),
  );
  const currentDevice = devices.data?.find((r) => r.id === sensor);
  const wanted = params.get("experiment_id") || currentDevice?.installation?.experiment_id;
  const project = projects.find((r) => r.id === wanted) || projects[0];
  const id = project?.id;
  const tab = params.get("tab") || (sensor ? "instruments" : "overview");
  const fields = plots
    .filter((p) => p.experiment_id === id)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  const all = installed.data || [];
  const rows = all.filter((r) => r.experiment_id === id && (!sensor || sensor === r.sensor_id));
  const active = (devices.data || []).filter((d) => d.installation?.experiment_id === id);
  const mapLink = "/research/map/" + encodeURIComponent(id);
  function go(experiment_id, next = "overview", sensor_id = null) {
    setParams(query({ experiment_id, tab: next, sensor_id }));
  }
  function reload() {
    catalog.reload();
    devices.reload();
    installed.reload();
  }
  function edit(kind, plot = "") {
    setClosing(null);
    setEditor(kind);
    setError("");
    setSuccess("");
    selectTarget(plot);
    assign([{ sensor_id: sensor || "", plot_id: plot }]);
  }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      let body = Object.fromEntries(new FormData(e.currentTarget));
      for (const k of ["start_at", "end_at"])
        if (k in body) body[k] = body[k] ? new Date(body[k]).toISOString() : null;
      const path = closing
        ? "/installations/" + closing.id + "/close"
        : editor === "assign"
          ? "/experiments/" + encodeURIComponent(body.experiment_id) + "/site"
          : editor === "installations"
            ? "/experiments/" + encodeURIComponent(id) + "/assignments"
            : "/" + editor;
      if (editor === "installations") body = { assignments, start_at: body.start_at, end_at: body.end_at };
      const result = await post(path, body);
      setSuccess(
        closing
          ? "旧安装记录已结束，历史归属保留。"
          : editor === "installations"
            ? "分配成功，已自动生成安装履历。"
            : "记录已保存。",
      );
      if (editor === "experiments" || editor === "assign") {
        setSite("");
        find("");
        go(editor === "experiments" ? result.id : body.experiment_id);
      }
      if (editor === "plots") go(body.experiment_id, "plots");
      if (editor === "installations") go(id, "instruments");
      setEditor(null);
      setClosing(null);
      reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const addPlot = (
    <button onClick={() => edit("plots")}>
      <Plus size={16} />
      新建小区
    </button>
  );
  const allocate = (
    <button
      className="primary"
      disabled={!fields.length || !devices.data?.length}
      onClick={() => edit("installations")}
    >
      <Layers size={17} />
      分配仪器
    </button>
  );
  return (
    <>
      <div className="heading-actions">
        <button onClick={() => edit("sites")}>
          <Layers size={17} />
          新建基地
        </button>
        <button className="primary" onClick={() => edit("experiments")}>
          <Plus size={17} />
          新建试验
        </button>
      </div>
      {success && (
        <p role="status" className="success">
          {success}
        </p>
      )}
      {editor && (
        <FormDialog title={names[editor]} saving={busy} close={() => setEditor(null)}>
          <form onSubmit={submit} className="form-grid">
            {editor === "sites" && (
              <>
                <label>
                  基地编号 *<input name="id" required maxLength={100} placeholder="字母或数字开头" />
                </label>
                <label>
                  基地名称 *<input name="name" required maxLength={200} />
                </label>
                <label>
                  基地说明
                  <input name="description" maxLength={2000} />
                </label>
              </>
            )}
            {editor === "assign" && (
              <label>
                未分类试验
                <select name="experiment_id" required defaultValue={project?.id || ""}>
                  <option value="">选择待关联的试验</option>
                  {catalog.data?.experiments
                    .filter((e) => !e.site_id)
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {displayName(e)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {(editor === "experiments" || editor === "assign") && (
              <label>
                所属基地
                <select name="site_id" required={editor === "assign"} defaultValue={site || ""}>
                  <option value="">{editor === "assign" ? "选择基地" : "未分类"}</option>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {displayName(s)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editor === "assign" && (
              <p className="wide form-note">
                基地筛选会包含该试验的全部历史记录。关联保存后不能直接改到其他基地，仪器的通信组不会变化。
              </p>
            )}
            {editor === "experiments" && (
              <>
                <label>
                  试验编号 *<input name="id" required maxLength={100} />
                </label>
                <label>
                  试验名称 *<input name="name" required maxLength={200} />
                </label>
                <label className="wide">
                  试验说明
                  <input name="description" maxLength={2000} />
                </label>
              </>
            )}
            {editor === "plots" && (
              <>
                <label>
                  所属试验 *
                  <select name="experiment_id" required defaultValue={project?.id || ""}>
                    <option value="">选择试验</option>
                    {experiments.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  小区编号 *<input name="id" required maxLength={100} />
                </label>
                <label>
                  小区名称 *<input name="name" required maxLength={200} />
                </label>
                <label>
                  处理说明
                  <input name="treatment" maxLength={2000} />
                </label>
              </>
            )}

            {editor === "installations" && (
              <AssignmentFields
                devices={devices.data || []}
                plots={fields}
                rows={assignments}
                change={assign}
                target={target}
              />
            )}
            {closing && (
              <>
                <p className="wide">
                  {closing.sensor_name} · {closing.plot_name}，开始于 {fmt(closing.start_at)}
                  。结束后此记录不可覆盖，后续安装请新建。
                </p>
                <label>
                  结束时间（本地）*
                  <input name="end_at" type="datetime-local" step="1" defaultValue={localNow()} required />
                </label>
                <label>
                  备注
                  <input name="note" maxLength={2000} />
                </label>
              </>
            )}
            {error && (
              <p className="error wide" role="alert">
                {error}
              </p>
            )}

            <footer>
              <button type="button" disabled={busy} onClick={() => setEditor(null)}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                {busy
                  ? "保存中…"
                  : closing
                    ? "确认解除关联"
                    : editor === "installations"
                      ? "保存分配"
                      : "保存记录"}
              </button>
            </footer>
          </form>
        </FormDialog>
      )}
      <State state={catalog}>
        {() => (
          <div className="trial-grid">
            <Panel title={"试验列表（" + projects.length + "）"} extra={<Refresh onClick={reload} />}>
              <div className="project-list">
                <div className="search-box">
                  <Search size={16} />
                  <input
                    type="search"
                    aria-label="搜索试验"
                    value={term}
                    placeholder="搜索试验名称、编号"
                    onChange={(e) => find(e.target.value)}
                  />
                </div>
                <select value={site} aria-label="试验基地" onChange={(e) => setSite(e.target.value)}>
                  <option value="">全部基地（{sites.length}）</option>
                  {sites.map((r) => (
                    <option key={r.id} value={r.id}>
                      {displayName(r)}
                    </option>
                  ))}
                </select>
                {projects.map((r) => (
                  <button key={r.id} aria-pressed={id === r.id} onClick={() => go(r.id)}>
                    <FlaskConical />
                    <span>
                      {r.name}
                      <small>
                        {r.plot_count} 个小区 ·{" "}
                        {devices.data?.filter((d) => d.installation?.experiment_id === r.id).length ?? "—"}{" "}
                        台仪器
                      </small>
                    </span>
                  </button>
                ))}
                {!!sites.length && experiments.some((e) => !e.site_id) && (
                  <button onClick={() => edit("assign")}>关联基地</button>
                )}
              </div>
            </Panel>
            {!id ? (
              <Panel>
                <Empty>{experiments.length ? "没有匹配的试验" : "暂无试验，请先新建试验"}</Empty>
              </Panel>
            ) : (
              <>
                <section key={id} className="trial-center">
                  <Panel>
                    <div className="device-banner">
                      <span className="kpi-icon forest">
                        <FlaskConical />
                      </span>
                      <div>
                        <h2>{project.name}</h2>
                        <div className="scope">
                          {displayText(id)} · {project.site_name || "未分类"} · {fmt(project.created_at)}
                        </div>
                      </div>
                    </div>
                  </Panel>
                  <div className="choice-tabs">
                    {tabs.map(([key, label, Icon]) => (
                      <button
                        key={key}
                        aria-pressed={tab === key}
                        onClick={() => (key === "layout" ? navigate(mapLink) : go(id, key))}
                      >
                        <Icon size={17} />
                        {label}
                      </button>
                    ))}
                  </div>
                  {(tab === "overview" || tab === "layout") && (
                    <Panel
                      title={
                        <>
                          <MapIcon />
                          田块布局
                        </>
                      }
                      extra={<Link to={mapLink}>田块图</Link>}
                    >
                      <TrialMap
                        id={id}
                        fields={fields}
                        active={active}
                        assign={(plot) => edit("installations", plot)}
                        canAssign={!!devices.data?.length}
                      />
                      <div className="trial-actions">
                        <Link className="secondary" to={mapLink}>
                          <PencilLine size={17} />
                          编辑布局
                        </Link>
                        {allocate}
                      </div>
                    </Panel>
                  )}
                  {tab === "plots" && (
                    <Panel title="小区与处理" extra={addPlot}>
                      {fields.length ? (
                        <div className="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>小区</th>
                                <th>处理信息</th>
                                <th>当前仪器</th>
                                <th>操作</th>
                              </tr>
                            </thead>
                            <tbody>
                              {fields.map((p) => (
                                <tr key={p.id}>
                                  <td>{p.name}</td>
                                  <td className="message-cell">{p.treatment || "未记录处理"}</td>
                                  <td className="message-cell">
                                    {active
                                      .filter((d) => d.installation.plot_id === p.id)
                                      .map((d) => d.name)
                                      .join("、") || "—"}
                                  </td>
                                  <td>
                                    <div className="row-actions">
                                      <button
                                        className="link"
                                        disabled={!devices.data?.length}
                                        onClick={() => edit("installations", p.id)}
                                      >
                                        分配
                                      </button>
                                      <Link
                                        to={
                                          "/history?" +
                                          query({
                                            experiment_id: id,
                                            plot_id: p.id,
                                            time_basis: "measured_at",
                                          })
                                        }
                                      >
                                        数据
                                      </Link>
                                    </div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <Empty>暂无小区</Empty>
                      )}
                    </Panel>
                  )}
                  {tab === "instruments" && (
                    <Panel
                      title={
                        <>
                          <History />
                          安装履历
                        </>
                      }
                      extra={allocate}
                    >
                      {sensor && (
                        <p>
                          {currentDevice?.name} ·{" "}
                          <button className="link" onClick={() => go(id, tab)}>
                            查看全部安装
                          </button>
                        </p>
                      )}
                      {!devices.data?.length && <Link to="/devices?add=1">添加仪器 →</Link>}
                      {!fields.length && addPlot}
                      <State state={installed}>
                        {() =>
                          rows.length ? (
                            <div className="table-wrap">
                              <table>
                                <thead>
                                  <tr>
                                    <th>仪器</th>
                                    <th>试验 / 小区</th>
                                    <th>处理</th>
                                    <th>开始时间</th>
                                    <th>结束时间</th>
                                    <th>操作</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {rows.map((r) => (
                                    <tr key={r.id}>
                                      <td>
                                        <Link to={"/devices/" + encodeURIComponent(r.sensor_id)}>
                                          {r.sensor_name}
                                        </Link>
                                        <small>{r.sensor_id}</small>
                                      </td>
                                      <td>
                                        {r.experiment_name}
                                        <small>{r.plot_name}</small>
                                      </td>
                                      <td>{r.treatment || "未记录"}</td>
                                      <td>{fmt(r.start_at)}</td>
                                      <td>{r.end_at ? fmt(r.end_at) : "尚未结束"}</td>
                                      <td>
                                        <div className="row-actions">
                                          {!r.end_at && (
                                            <button
                                              onClick={() => {
                                                setClosing(r);
                                                setEditor("close");
                                                setError("");
                                                setSuccess("");
                                              }}
                                            >
                                              解除关联
                                            </button>
                                          )}
                                          <Link
                                            to={
                                              "/history?" +
                                              query({
                                                sensor_id: r.sensor_id,
                                                experiment_id: r.experiment_id,
                                                plot_id: r.plot_id,
                                                time_basis: "measured_at",
                                                from: r.start_at,
                                                to: r.end_at,
                                              })
                                            }
                                          >
                                            查看数据
                                          </Link>
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <Empty>暂无安装记录</Empty>
                          )
                        }
                      </State>
                    </Panel>
                  )}
                </section>
                <aside>
                  <Panel
                    title={
                      <>
                        <Info />
                        试验信息
                      </>
                    }
                  >
                    <dl className="compact-dl">
                      <dt>试验名称</dt>
                      <dd>{project.name}</dd>
                      <dt>试验编号</dt>
                      <dd>{displayText(id)}</dd>
                      <dt>所属基地</dt>
                      <dd>{project.site_name || "未分类"}</dd>
                      <dt>建立时间</dt>
                      <dd>{fmt(project.created_at)}</dd>
                      <dt>试验说明</dt>
                      <dd>{project.description || "—"}</dd>
                    </dl>
                  </Panel>
                  <Panel
                    title={
                      <>
                        <ChartNoAxesColumn />
                        试验概况统计
                      </>
                    }
                  >
                    <State state={devices}>
                      {() => (
                        <div className="trial-stats">
                          {[
                            ["小区数量", fields.length, LayoutGrid, "forest"],
                            ["关联仪器", active.length, Server, "blue"],
                            [
                              "通信在线",
                              active.filter((r) => r.gateway_status === "online").length,
                              Wifi,
                              "blue",
                            ],
                            [
                              "数据新鲜",
                              active.filter((r) => r.data_status === "fresh").length,
                              CircleCheck,
                              "forest",
                            ],
                          ].map(([label, count, Icon, tone]) => (
                            <span key={label}>
                              <i className={"kpi-icon " + tone}>
                                <Icon />
                              </i>
                              <div>
                                {label}
                                <strong>{count}</strong>
                              </div>
                            </span>
                          ))}
                        </div>
                      )}
                    </State>
                  </Panel>
                  <Panel title="常用操作">
                    <div className="quick-links">
                      {tab !== "plots" && (tab !== "instruments" || fields.length > 0) && addPlot}
                      <Link to={"/?experiment_id=" + encodeURIComponent(id)}>查看监测</Link>
                      <Link to={"/history?" + query({ experiment_id: id, time_basis: "measured_at" })}>
                        查询试验数据
                      </Link>
                    </div>
                  </Panel>
                </aside>
              </>
            )}
          </div>
        )}
      </State>
    </>
  );
}
function TrialMap({ id, fields, active, assign, canAssign }) {
  const pins = new Map(active.map((d) => [d.installation.id, d]));
  const map = useData("/experiments/" + encodeURIComponent(id) + "/map", 30000, true);
  const [key, pick] = useState(null);
  return (
    <State state={map}>
      {(m) => {
        const items = m.items.map((r) =>
          r.pins ? { ...r, pins: r.pins.filter((p) => pins.has(p.installation_id)) } : r,
        );
        const selected = items.find((item) => item.key === key);
        const plot = fields.find((p) => p.id === selected?.plot_id);
        return m.items.length ? (
          <>
            <div className="fm field-plan trial-map">
              <Canvas
                items={items}
                pinNames={(p) => pins.get(p.installation_id)?.name}
                pinType={(p) => pins.get(p.installation_id)?.type}
                selected={selected}
                select={(item) => pick(item?.key)}
                editing={false}
                tool="select"
                vertices={[]}
                mode={m.mode}
                fitId={m.version}
              />
            </div>
            {plot && (
              <div className="scope">
                {plot.name} · {plot.treatment || "未记录处理"}
                <button disabled={!canAssign} onClick={() => assign(plot.id)}>
                  分配至此小区
                </button>
              </div>
            )}
          </>
        ) : (
          <Empty hint="已有小区可在编辑布局时关联">尚未绘制田块图</Empty>
        );
      }}
    </State>
  );
}

function AssignmentFields({ devices, plots, rows, change, target }) {
  function update(index, row) {
    change(rows.map((old, i) => (i === index ? row : old)));
  }
  return (
    <>
      <p className="wide form-note">
        按实际安装时间生效。调换小区时，原关联在同一时刻结束，历史数据保留原归属。
      </p>
      {rows.map((row, index) => {
        const previous = devices.find((d) => d.id === row.sensor_id)?.installation;
        return (
          <div className="wide assignment" key={index}>
            <label>
              仪器
              <select
                required
                name="sensor_id"
                value={row.sensor_id}
                onChange={(e) => update(index, { sensor_id: e.target.value, plot_id: row.plot_id })}
              >
                <option value="">选择仪器</option>
                {devices.map((d) => (
                  <option
                    key={d.id}
                    value={d.id}
                    disabled={rows.some((r, i) => index !== i && r.sensor_id === d.id)}
                  >
                    {displayName(d)} · {d.installation?.plot_name || "未安装"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              目标小区
              <select
                required
                name="plot_id"
                value={row.plot_id}
                onChange={(e) => update(index, { sensor_id: row.sensor_id, plot_id: e.target.value })}
              >
                <option value="">选择小区</option>
                {plots.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {rows.length > 1 && (
              <button type="button" onClick={() => change(rows.filter((r, i) => i !== index))}>
                移除
              </button>
            )}
            {previous && row.plot_id && !previous.end_at && previous.plot_id !== row.plot_id && (
              <label className="transfer">
                <input
                  type="checkbox"
                  checked={row.previous_id === previous.id}
                  onChange={(e) =>
                    update(index, { ...row, previous_id: e.target.checked ? previous.id : undefined })
                  }
                />
                从 {previous.experiment_name} / {previous.plot_name} 调至目标小区
              </label>
            )}
          </div>
        );
      })}
      {rows.length < devices.length && (
        <button
          type="button"
          className="wide"
          onClick={() => change([...rows, { sensor_id: "", plot_id: target }])}
        >
          增加仪器
        </button>
      )}
      <label>
        开始时间（本地）
        <input type="datetime-local" step="1" required name="start_at" defaultValue={localNow()} />
      </label>
      <label>
        结束时间（选填）
        <input type="datetime-local" step="1" name="end_at" />
      </label>
    </>
  );
}
