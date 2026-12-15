import React, { useState } from "react";
import { ScopeLink as Link, useScope } from "../layouts/Scope.jsx";
import { useSearchParams } from "react-router-dom";
import {
  useData,
  State,
  Panel,
  Empty,
  Refresh,
  fmt,
  query,
  post,
} from "../shared.jsx";
export default function Research() {
  const { catalog, filters, to } = useScope();
  const sites = catalog.data?.sites ?? [];
  const [params] = useSearchParams(),
    experiments = useData(to("/experiments")),
    plots = useData(to("/plots")),
    devices = useData("/devices"),
    installations = useData(to("/installations"));
  const [editor, setEditor] = useState(null),
    [closing, setClosing] = useState(null),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [busy, setBusy] = useState(false);
  function reload() {
    catalog.reload();
    experiments.reload();
    plots.reload();
    devices.reload();
    installations.reload();
  }
  function edit(kind) {
    setEditor(kind);
    setClosing(null);
    setError("");
    setSuccess("");
  }
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const body = Object.fromEntries(new FormData(e.currentTarget));
    for (const k of ["start_at", "end_at"])
      if (body[k]) body[k] = new Date(body[k]).toISOString();
      else if (k in body) body[k] = null;
    try {
      const target = closing ? "/installations/" + closing.id + "/close" :
        editor === "assign" ? "/experiments/" + encodeURIComponent(body.experiment_id) + "/site" : "/" + editor;
      await post(target, body);
      setSuccess(closing ? "旧安装记录已结束，历史归属保留。" : "记录已保存。");
      setEditor(null);
      setClosing(null);
      reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="site-archive">
        <div><strong>试验基地</strong>
          <small>{filters.site_id ? sites.find(s => s.id === filters.site_id)?.name :
            sites.length ? sites.length + " 个基地" : "尚未建立基地"}</small>
        </div>
        <button onClick={() => edit("sites")}>新建基地</button>
      </div>
      {success && (
        <p role="status" className="success">
          {success}
        </p>
      )}
      {(editor || closing) && (
        <Panel
          title={
            closing
              ? "结束安装记录"
              : {
                  sites: "新建基地",
                  assign: "关联已有试验",
                  experiments: "新建试验",
                  plots: "新建小区",
                  installations: "记录仪器安装",
                }[editor]
          }
          extra={
            <button
              onClick={() => {
                setEditor(null);
                setClosing(null);
                setError("");
              }}
            >
              取消
            </button>
          }
        >
          <form
            onSubmit={submit}
            className="form-grid"
            key={editor || closing.id}
          >
            {(editor === "installations" || closing) && (
              <p className="form-note wide">安装区间含起始时刻，不含结束时刻。同一仪器的安装时间不能重叠。</p>
            )}
            {editor === "sites" && <>
              <label>基地编号 *<input name="id" required maxLength={100} placeholder="字母或数字开头" /></label>
              <label>基地名称 *<input name="name" required maxLength={200} /></label>
              <label>基地说明<input name="description" maxLength={2000} /></label>
            </>}
            {editor === "assign" && <label>未分类试验
              <select name="experiment_id" required defaultValue="">
                <option value="">选择待关联的试验</option>
                {catalog.data?.experiments.filter(e => !e.site_id).map(e =>
                  <option key={e.id} value={e.id}>{e.name} · {e.id}</option>)}
              </select>
            </label>}
            {(editor === "experiments" || editor === "assign") && <label>所属基地
              <select name="site_id" required={editor === "assign"} defaultValue={filters.site_id || ""}>
                <option value="">{editor === "assign" ? "选择基地" : "未分类"}</option>
                {sites.map(s => <option key={s.id} value={s.id}>{s.name} · {s.id}</option>)}
              </select>
            </label>}
            {editor === "assign" && <p className="wide form-note">
              基地筛选会包含该试验的全部历史记录。关联保存后不能直接改到其他基地，仪器的通信组不会变化。
            </p>}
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
                  <select name="experiment_id" required defaultValue={filters.experiment_id || ""}>
                    <option value="">选择试验</option>
                    {(experiments.data || []).map((r) => (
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
                <label>
                  仪器 *
                  <select
                    name="sensor_id"
                    required
                    defaultValue={params.get("sensor_id") || ""}
                  >
                    <option value="">选择仪器</option>
                    {(devices.data || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.id}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  试验 / 小区 *
                  <select name="plot_id" required defaultValue={filters.plot_id || ""}>
                    <option value="">选择小区</option>
                    {(plots.data || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.experiment_name} / {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  开始时间（本地）*
                  <input name="start_at" type="datetime-local" required />
                </label>
                <label>
                  结束时间（本地，可留空）
                  <input name="end_at" type="datetime-local" />
                </label>
              </>
            )}
            {closing && (
              <>
                <p className="wide">
                  {closing.sensor_name} · {closing.plot_name}，开始于{" "}
                  {fmt(closing.start_at)}
                  。结束后此记录不可覆盖，后续安装请新建。
                </p>
                <label>
                  结束时间（本地）*
                  <input name="end_at" type="datetime-local" required />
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
            <div className="wide">
              <button className="primary" disabled={busy}>
                {busy ? "保存中…" : closing ? "确认结束安装" : "保存记录"}
              </button>
            </div>
          </form>
        </Panel>
      )}
      <div className="research-grid">
        <Panel
          title="试验档案"
          extra={<div className="row-actions">
            <Refresh onClick={reload} />
            {!!sites.length && catalog.data?.experiments.some(e => !e.site_id) &&
              <button onClick={() => edit("assign")}>关联基地</button>}
            <button className="primary" onClick={() => edit("experiments")}>新建试验</button>
          </div>}
        >
          <State state={experiments}>
            {(rows) =>
              rows.length ? (
                <div className="device-list research-list">
                  {rows.map((r) => (
                    <div key={r.id}>
                      <span>
                        <strong>{r.name}</strong>
                        <small>{r.id} · {r.site_name || "未分类"} · {r.plot_count} 个小区</small>
                        {r.description && <small>{r.description}</small>}
                      </span>
                      <Link to={"/?experiment_id=" + encodeURIComponent(r.id)}>查看监测</Link>
                      <Link className="secondary" to={"/research/map/" + encodeURIComponent(r.id)}>田块图</Link>
                      <Link
                        to={
                          "/history?" +
                          query({
                            experiment_id: r.id,
                            time_basis: "measured_at",
                          })
                        }
                      >
                        查询数据 →
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>
                  暂无试验档案
                </Empty>
              )
            }
          </State>
        </Panel>
        <Panel
          title="小区与处理"
          extra={
            <button
              disabled={!experiments.data?.length}
              onClick={() => edit("plots")}
            >
              新建小区
            </button>
          }
        >
          <State state={plots}>
            {(rows) =>
              rows.length ? (
                <div className="device-list plot-catalog">
                  {[...rows].sort((a,b)=>a.experiment_id.localeCompare(b.experiment_id) ||
                    a.name.localeCompare(b.name,"zh-CN",{numeric:true})).map((r) => (
                    <div key={r.id}>
                      <span title={r.id}>
                        <strong>{r.name}</strong>
                        <small>
                          {experiments.data?.length > 1 && r.experiment_name + " · "}
                          {!/^field-[0-9a-f-]{36}$/.test(r.id) && r.id + " · "}
                          {r.treatment || "未记录处理"}
                        </small>
                      </span>
                      <Link
                        to={
                          "/history?" +
                          query({
                            experiment_id: r.experiment_id,
                            plot_id: r.id,
                            time_basis: "measured_at",
                          })
                        }
                      >
                        查询数据 →
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>
                  暂无小区
                </Empty>
              )
            }
          </State>
        </Panel>
      </div>
      <Panel
        title="仪器安装记录"
        extra={
          <button
            disabled={!plots.data?.length || !devices.data?.length}
            onClick={() => edit("installations")}
          >
            记录安装
          </button>
        }
      >
        {devices.error && (
          <p className="error" role="alert">
            无法读取仪器列表。<button onClick={devices.reload}>重试</button>
          </p>
        )}
        {!devices.loading && !devices.error && !devices.data?.length && (
          <Link to="/devices?add=1">添加仪器 →</Link>
        )}
        {params.get("sensor_id") && (
          <p className="scope-text">
            当前仪器：{params.get("sensor_id")} ·{" "}
            <Link to="/research">查看全部安装</Link>
          </p>
        )}
        <State state={installations}>
          {(all) => {
            const rows = params.get("sensor_id")
              ? all.filter((r) => r.sensor_id === params.get("sensor_id"))
              : all;
            return rows.length ? (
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
                          <Link
                            to={"/devices/" + encodeURIComponent(r.sensor_id)}
                          >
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
                                  setEditor(null);
                                  setError("");
                                  setSuccess("");
                                }}
                              >
                                结束安装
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
              <Empty>
                暂无安装记录
              </Empty>
            );
          }}
        </State>
      </Panel>
    </>
  );
}
