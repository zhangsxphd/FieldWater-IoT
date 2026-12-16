import { useDismiss } from "../components/useDismiss.js";
import { PageTools } from "../layouts/AppLayout.jsx";
import { displayReading } from "../labels.js";
import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
  Search,
  History,
  ChartNoAxesColumn,
} from "lucide-react";
import { useScope } from "../layouts/Scope.jsx";
import { useData, State, Status, Panel, Empty, Refresh, fmt, query, post, localInput } from "../shared.jsx";
import { FormDialog } from "../components/WorkspaceKit.jsx";
import { displayName, displayText } from "../labels.js";
import { metricTitle } from "../components/LiveReadings.jsx";
import Canvas from "../map/Canvas.jsx";

const localNow = () => {
  const now = new Date();
  return localInput(now.toISOString()) + ":" + String(now.getSeconds()).padStart(2, "0");
};
const tabs = [
  ["overview", "试验概况", LayoutGrid],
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
  const [params, setParams] = useSearchParams();
  const [term, find] = useState("");
  const site = params.get("site_id") || "";
  const [editor, setEditor] = useState(null),
    [closing, setClosing] = useState(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const [target, selectTarget] = useState("");
  const [assignmentProject, setAssignmentProject] = useState(null);
  const [plotRevision, refreshPlot] = useState(0);
  const [assignments, assign] = useState([]);
  const devices = useData("/dashboard/readings", 30000, true);
  const canAssign = !!devices.data?.length && !devices.error;
  const installed = useData("/installations", 30000, true);
  const { sites = [], experiments = [], plots = [] } = catalog.data || {};
  const sensor = params.get("sensor_id");
  const projects = experiments.filter(
    (r) => (!site || r.site_id === site) && displayName(r).toLowerCase().includes(term.trim().toLowerCase()),
  );
  const currentDevice = devices.data?.find((r) => r.id === sensor);
  const wanted =
    params.get("experiment_id") ||
    plots.find((p) => p.id === params.get("plot_id"))?.experiment_id ||
    currentDevice?.installation?.experiment_id;
  const project = projects.find((r) => r.id === wanted) || projects[0];
  const id = project?.id;
  const tab =
    params.get("tab") === "layout" ? "overview" : params.get("tab") || (sensor ? "instruments" : "overview");
  const bySite = new Map();
  for (const experiment of projects) {
    const group = experiment.site_id;
    if (!bySite.has(group)) bySite.set(group, []);
    bySite.get(group).push(experiment);
  }
  const fields = plots
    .filter((p) => p.experiment_id === id)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  const plot = tab === "overview" && fields.find((p) => p.id === params.get("plot_id"));
  useDismiss(!!plot,".plot-inspector,.trial-map,[data-feature]",()=>pick(null));
  function pick(plot_id) {
    setParams(query({ site_id: site, experiment_id: id, plot_id, sensor_id: sensor, tab: "overview" }), {
      replace: true,
    });
  }
  const all = installed.data || [];
  const rows = all.filter((r) => r.experiment_id === id && (!sensor || sensor === r.sensor_id));
  const active = (devices.data || []).filter((d) => d.installation?.experiment_id === id);
  const mapLink = "/research/map/" + encodeURIComponent(id);
  function go(experiment_id, next = "overview", sensor_id = sensor, site_id = site) {
    setParams(query({ site_id, experiment_id, tab: next, sensor_id }));
  }
  function reload() {
    catalog.reload();
    devices.reload();
    installed.reload();
    refreshPlot((n) => n + 1);
  }
  function edit(kind, plot = "") {
    setClosing(null);
    setEditor(kind);
    setError("");
    setSuccess("");
    selectTarget(plot);
    setAssignmentProject(kind === "installations" ? project : null);
    assign([{ sensor_id: sensor || "", plot_id: plot }]);
  }
  // A link from a specific plot opens a draft only after both catalogues are
  // ready. Consume that intent once so Back or Reload cannot reopen the form.
  const openForPlot = params.get("assign") === "1" && plot?.id && params.get("experiment_id") === id;
  useEffect(() => {
    if (!openForPlot || !devices.data || devices.error) return;
    if (canAssign) edit("installations", plot.id);
    pick(plot.id);
  }, [openForPlot, devices.data, devices.error, plot?.id]);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (editor === "installations" && assignmentProject?.id !== id) {
      setError("当前试验已改变，请关闭后重新选择小区。");
      return;
    }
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
        find("");
        go(editor === "experiments" ? result.id : body.experiment_id, "overview", sensor, "");
      }
      if (editor === "plots") {
        const visible = projects.some((r) => r.id === body.experiment_id);
        if (!visible) find("");
        go(body.experiment_id, "plots", sensor, visible ? site : "");
      }
      if (editor === "installations") {
        if (target && assignments.every((r) => r.plot_id === target)) pick(target);
        else go(id, "instruments", sensor && assignments.length === 1 ? assignments[0].sensor_id : null);
      }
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
    <button className="primary" disabled={!fields.length || !canAssign} onClick={() => edit("installations")}>
      <Layers size={17} />
      分配仪器
    </button>
  );
  return (
    <>
      <PageTools>
        {sensor && currentDevice && (
          <button className="link" onClick={() => go(id, tab, null)}>
            已选仪器 {displayName(currentDevice)} · 清除
          </button>
        )}
        <button className="new-site" title="新建基地" aria-label="新建基地" onClick={() => edit("sites")}>
          <Layers size={17} />
          <span>新建基地</span>
        </button>
        <button className="primary" title="新建试验" aria-label="新建试验" onClick={() => edit("experiments")}>
          <Plus size={17} />
          <span>新建试验</span>
        </button>
      </PageTools>
      {success && (
        <p role="status" className="success">
          {success}
        </p>
      )}
      {devices.error && editor !== "installations" && (
        <p className="error" role="alert">
          无法更新仪器清单，分配前请先刷新。
          <button className="link" onClick={devices.reload}>
            重试
          </button>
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
              <>
                <p className="wide assignment-context">
                  {assignmentProject.site_name || "未分类"} / {assignmentProject.name}
                </p>
                {devices.error && (
                  <p className="wide error" role="alert">
                    无法更新仪器清单，请重试后核对原安装信息。
                    <button className="link" type="button" onClick={devices.reload}>
                      重试
                    </button>
                  </p>
                )}
                <AssignmentFields
                  devices={devices.data || []}
                  plots={fields}
                  rows={assignments}
                  change={assign}
                  target={target}
                />
              </>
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
              <button className="primary" disabled={busy || (editor === "installations" && !canAssign)}>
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
                <select
                  value={site}
                  aria-label="试验基地"
                  onChange={(e) => go(null, tab, sensor, e.target.value)}
                >
                  <option value="">全部基地（{sites.length}）</option>
                  {sites.map((r) => (
                    <option key={r.id} value={r.id}>
                      {displayName(r)}
                    </option>
                  ))}
                </select>
                {[...bySite].map(([siteId, group]) => (
                  <details className="project-group" key={siteId || ""} open>
                    <summary>
                      {group[0].site_name || "未分类"} · {group.length}
                    </summary>
                    {group.map((r) => (
                      <button key={r.id} aria-pressed={id === r.id} onClick={() => go(r.id)}>
                        <FlaskConical />
                        <span>
                          {r.name}
                          <small>
                            {r.plot_count} 个小区 ·{" "}
                            {devices.data?.filter((d) => d.installation?.experiment_id === r.id).length ??
                              "—"}{" "}
                            台仪器
                          </small>
                        </span>
                      </button>
                    ))}
                  </details>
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
                    <div className="device-banner" onDoubleClick={()=>{if(!project.site_id&&sites.length)edit("assign")}}>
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
                      <button key={key} aria-pressed={tab === key} onClick={() => go(id, key)}>
                        <Icon size={17} />
                        {label}
                      </button>
                    ))}
                  </div>
                  {tab === "overview" && (
                    <Panel
                      title={
                        <>
                          <MapIcon />
                          田块布局
                        </>
                      }
                      extra={
                        <Link to={mapLink} title="打开田块图编辑器">
                          编辑田块图
                        </Link>
                      }
                    >
                      <TrialMap id={id} active={active} plot={plot} pick={pick} />
                      <div className="trial-actions">
                        <select
                          aria-label="当前小区"
                          value={plot?.id || ""}
                          disabled={!fields.length}
                          onChange={(e) => pick(e.target.value)}
                        >
                          <option value="">{fields.length ? "选择小区查看详情" : "暂无小区"}</option>
                          {fields.map((p) => (
                            <option key={p.id} value={p.id}>
                              {displayName(p)}
                            </option>
                          ))}
                        </select>
                        {!fields.length ? (
                          addPlot
                        ) : plot ? (
                          devices.data?.length === 0 && !devices.error ? (
                            <Link className="secondary" to="/devices?add=1">
                              添加仪器
                            </Link>
                          ) : (
                            <button
                              className="primary"
                              disabled={!canAssign}
                              onClick={() => edit("installations", plot.id)}
                            >
                              <Layers size={17} />
                              分配至此小区
                            </button>
                          )
                        ) : (
                          allocate
                        )}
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
                                <tr key={p.id} onDoubleClick={e=>{if(canAssign && !e.target.closest("button,a"))edit("installations",p.id)}}>
                                  <td>
                                    <button className="link" onClick={() => pick(p.id)}>
                                      {p.name}
                                    </button>
                                  </td>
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
                                        disabled={!canAssign}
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
                      {devices.data?.length === 0 && !devices.error && (
                        <Link to="/devices?add=1">添加仪器 →</Link>
                      )}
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
                                        <small>{r.device_code??r.sensor_id}</small>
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
                  {plot ? (
                    <PlotInspector
                      project={project}
                      plot={plot}
                      clear={() => pick(null)}
                      key={plot.id + ":" + plotRevision}
                    />
                  ) : (
                    <>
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
                          {tab !== "plots" && fields.length > 0 && addPlot}
                          <Link to={"/monitor?experiment_id=" + encodeURIComponent(id)}>查看监测</Link>
                          <Link to={"/history?" + query({ experiment_id: id, time_basis: "measured_at" })}>
                            查询试验数据
                          </Link>
                        </div>
                      </Panel>
                    </>
                  )}
                </aside>
              </>
            )}
          </div>
        )}
      </State>
    </>
  );
}
function TrialMap({ id, active, plot, pick }) {
  const pins = new Map(active.map((d) => [d.installation.id, d]));
  const map = useData("/experiments/" + encodeURIComponent(id) + "/map", 30000, true);
  return (
    <State state={map}>
      {(m) => {
        const items = m.items.map((item) =>
          item.pins ? { ...item, pins: item.pins.filter((p) => pins.has(p.installation_id)) } : item,
        );
        return items.length ? (
          <div className="fm field-plan trial-map">
            <Canvas
              items={items}
              pinNames={(p) => pins.get(p.installation_id)?.name}
              pinType={(p) => pins.get(p.installation_id)?.type}
              selected={plot && items.find((item) => item.plot_id === plot.id)}
              select={(item) => pick(item?.plot_id)}
              editing={false}
              tool="select"
              vertices={[]}
              mode={m.mode}
              fitId={m.version}
            />
          </div>
        ) : (
          <Empty hint="可直接选择已有小区，或打开田块图编辑布局">尚未绘制田块图</Empty>
        );
      }}
    </State>
  );
}

function PlotInspector({ project, plot, clear }) {
  const scope = { site_id: project.site_id, experiment_id: project.id, plot_id: plot.id };
  // The scoped endpoint excludes observations from earlier installations.
  const data = useData("/dashboard/readings?" + query(scope), 30000, true);
  const panel = React.useRef(null);
  // On phones the details sit below the entire map. Reveal them once, not on every poll.
  useEffect(() => {
    if (data.loading || !window.matchMedia("(max-width: 900px)").matches) return;
    panel.current?.scrollIntoView({ block: "start" });
  }, [data.loading]);
  return (
    <div ref={panel} className="plot-inspector" aria-label="当前小区详情">
      <Panel
        title="小区详情"
        extra={
          <button className="link" onClick={clear}>
            返回试验
          </button>
        }
      >
        <h3>{plot.name}</h3>
        <p className="note">处理 · {plot.treatment || "未记录"}</p>
        <div className="row-actions">
          <Link to={"/monitor?" + query(scope)}>实时监测</Link>
          <Link to={"/history?" + query({ ...scope, time_basis: "measured_at" })}>小区历史</Link>
        </div>
      </Panel>
      <Panel title="已安装仪器">
        <State state={data}>
          {(rows) =>
            rows.length ? (
              rows.map((row) => (
                <article className="plot-device" key={row.id}>
                  <Link to={"/devices?" + query({ ...scope, focus: row.id })}>{displayName(row)}</Link>
                  <div className="row-actions">
                    <Status value={row.gateway_status} />
                    <Status value={row.data_status} />
                  </div>
                  {row.metrics.map((m) => (
                    <div key={JSON.stringify([m.measurement_code, m.unit])}>
                      <span>{metricTitle(m)}</span>
                      <strong>{m.latest_value == null ? "—" : displayReading(m,m.latest_value) + " " + m.unit}</strong>
                      {m.latest_value != null && m.data_status !== "fresh" && <small>上次有效</small>}
                      {m.time_basis === "device_timestamp" && <small>采集 {fmt(m.last_valid_at)}</small>}
                      {m.preview && <small>待核实表显请在设备管理查看</small>}
                    </div>
                  ))}
                </article>
              ))
            ) : (
              <p className="note">当前小区还没有安装仪器。</p>
            )
          }
        </State>
      </Panel>
    </div>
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
