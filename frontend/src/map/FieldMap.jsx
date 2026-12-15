import React, { useState, useReducer, useEffect, useRef } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { fieldLayout } from "../../../backend/src/field-layout.js";
import {
  ChevronLeft,
  Square,
  Pentagon,
  LayoutGrid,
  MousePointer2,
  Magnet,
  Undo2,
  Redo2,
  PenLine,
  Check,
  Ruler,
  Landmark,
} from "lucide-react";
import { api, useData, State, query } from "../shared.jsx";
import Canvas from "./Canvas.jsx";
import Inspector from "./Inspector.jsx";
import MapDialog from "./MapDialog.jsx";
import {
  move,
  transform,
  key,
  history,
  paths,
  markers,
  isPlot,
  nextLabel,
  arrayItems,
  copyPlot,
  point,
  check,
  names,
} from "./model.js";
import "./map.css";

import { useScope } from "../layouts/Scope.jsx";

export default function FieldMap() {
  const { id } = useParams();
  return <Workspace key={id} id={id} />;
}
function Workspace({ id }) {
  const {catalog} = useScope();
  const { state } = useLocation();
  const navigate = useNavigate();
  const fromTemplate = state?.layout === "template" || state?.layout === "empty";
  const url = "/experiments/" + encodeURIComponent(id) + "/map";
  const remote = useData(url),
    experiments = useData("/experiments"),
    records = useData("/plots?" + query({ experiment_id: id })),
    installs = useData("/installations?" + query({ experiment_id: id })),
    devices = useData("/devices");
  const [stack, dispatch] = useReducer(history, null, () => ({ current: null, past: [], future: [] }));
  const [editing, setEditing] = useState(false),
    [selectedKey, setSelected] = useState(""),
    [busy, setBusy] = useState(false),
    [tool, setTool] = useState("select"),
    [vertices, setVertices] = useState([]),
    [pendingPin, setPin] = useState(null);
  const [snapping, setSnapping] = useState(true),
    [fitId, fit] = useReducer((n) => n + 1, 0),
    [modal, setModal] = useState(""),
    [error, notify] = useState(""),
    [notice, say] = useState("");
  const saved = useRef(null);
  const { current, past, future } = stack,
    items = current?.items || [],
    selected = items.find((i) => i.key === selectedKey);
  const dirty = editing && (current !== saved.current || vertices.length > 0 || !!pendingPin);
  const select = (item) => {
    setSelected(item?.key || "");
    notify("");
    say("");
  };
  function load(data) {
    saved.current = data;
    dispatch({ type: "reset", map: data });
    const focus = data.items.find((i) => i.pins?.length) || data.items.find(isPlot);
    setSelected((k) => (data.items.some((i) => i.key === k) ? k : focus?.key || ""));
  }
  useEffect(() => {
    if (editing || !remote.data) return;
    const first = !saved.current;
    if (!first && remote.data.version <= saved.current.version) return;
    load(remote.data);
    if (first && fromTemplate && !remote.data.items.length) {
      if (state.layout === "template") {
        const layout = fieldLayout();
        dispatch({ type: "change", map: { ...remote.data, mode: "plan", items: layout } });
        setSelected(layout.find((item) => item.key === state.selected)?.key || layout[0].key);
      }
      setEditing(true);
    }
  }, [remote.data, editing, fromTemplate, state]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const checkLeave = (e) => {
      if (
        (e.target.closest("a[href]") || e.target.closest(".sign-out")) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !window.confirm("离开会放弃未保存的田块修改。继续离开？")
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", checkLeave, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", checkLeave, true);
    };
  }, [dirty]);
  function choose(kind) {
    setTool(kind);
    setVertices([]);
    setPin(null);
    notify("");
    say("");
  }
  function commit(next, focus, refit = false) {
    if (next.length > 200) return notify("图元总数最多 200 个。");
    dispatch({ type: "change", map: { ...current, items: next } });
    select(focus);
    choose("select");
    if (refit) fit();
  }
  function change(item, refit = false) {
    const issue = check(item, items);
    if (issue) return notify(issue);
    commit(
      items.map((i) => (i.key === item.key ? item : i)),
      item,
      refit,
    );
  }
  function add(kind, points) {
    const item = { key: key(), kind, points, label: names[kind] };
    if (isPlot(item)) {
      item.pins = [];
      item.label = nextLabel(items);
    } else item.label = nextLabel(items, names[kind]);
    const issue = check(item, items);
    if (issue) return notify(issue);
    commit([...items, item], item);
  }
  function remove() {
    if (!selected) return;
    commit(
      items.filter((i) => i.key !== selected.key),
      null,
    );
    say("已从图上移除，可撤销。已存档的小区与安装履历保留。");
  }
  function step(type) {
    choose("select");
    dispatch({ type });
  }
  function apply(data) {
    if (modal === "array") {
      const array = arrayItems(items, { ...data, prefix: data.prefix.trim() });
      if (array.some((i) => check(i, []))) return "阵列超出画布范围，请减小尺寸。";
      commit([...items, ...array], array[0], true);
    } else {
      const scaled = items.map((i) => transform(i, (p) => p.map((v) => v * (data.factor || 1))));
      for (const item of scaled) {
        const problem = check(item, scaled);
        if (problem) return problem;
      }
      dispatch({
        type: "change",
        map: { ...current, mode: current.mode === "metric" ? "plan" : "metric", items: scaled },
      });
      fit();
    }
  }
  function insert(i, p) {
    const item = {
      ...selected,
      points: [...selected.points.slice(0, i + 1), point(p), ...selected.points.slice(i + 1)],
    };
    change(item);
  }
  useEffect(() => {
    if (!editing || busy || modal) return;
    function keyboard(e) {
      if (e.target.closest("input,select,textarea,button") && e.key !== "Escape") return;
      if (e.key === "Escape") choose("select");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        step(e.shiftKey ? "redo" : "undo");
      }
      if (selected && tool === "select") {
        const by = e.shiftKey ? 1 : 0.1;
        const delta = { ArrowUp: [0, -by], ArrowDown: [0, by], ArrowLeft: [-by, 0], ArrowRight: [by, 0] }[
          e.key
        ];
        if (delta) {
          e.preventDefault();
          change(move(selected, ...delta));
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          remove();
        }
      }
    }
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  });
  async function save() {
    if (vertices.length || pendingPin) return notify("请先完成或取消正在绘制的图形和点位。");
    if (new Set(items.filter(isPlot).map((i) => i.label)).size !== items.filter(isPlot).length)
      return notify("图上编号重复，请修改后再保存。");
    setBusy(true);
    notify("");
    try {
      const data = await api(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(current),
      });
      catalog.reload();
      if (fromTemplate && data.items.length) {
        navigate("/?experiment_id=" + encodeURIComponent(id), { replace: true });
        return;
      }
      load(data);
      choose("select");
      setEditing(false);
      say("田块图已保存");
      records.reload();
      installs.reload();
      remote.reload();
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }
  const pinType = (p) =>
    devices.data?.find(
      (d) => d.id === (p.sensor_id || installs.data?.find((i) => i.id === p.installation_id)?.sensor_id),
    )?.type;
  const pinNames = (p) =>
    p.installation_id
      ? installs.data?.find((i) => i.id === p.installation_id)?.sensor_name ||
        "安装 #" + p.installation_id
      : p.sensor_id + " · 待安装";
  if (!current) return <State state={remote}>{() => null}</State>;
  const metric = current.mode === "metric";
  const issue = [remote, records, installs, devices, experiments].find((d) => d.error);
  return (
    <div className="fm" aria-busy={busy}>
      <div className="fm-heading">
        <div>
          <Link to={"/research?experiment_id="+encodeURIComponent(id)}>
            <ChevronLeft />
            试验管理
          </Link>
          <h1>
            田块图<span>{experiments.data?.find((e) => e.id === id)?.name || id}</span>
          </h1>
        </div>
        <div className="fm-actions">
          {editing ? (
            <>
              <button
                disabled={busy}
                onClick={() => {
                  if (dirty && !window.confirm("放弃本次未保存的田块修改？")) return;
                  load(saved.current);
                  choose("select");
                  setEditing(false);
                  fit();
                }}
              >
                取消编辑
              </button>
              <button className="primary" disabled={busy} onClick={save}>
                <Check />
                {busy ? "保存中…" : "保存田块图"}
              </button>
            </>
          ) : (
            <button
              className="primary"
              onClick={() => {
                setEditing(true);
                choose("select");
              }}
            >
              <PenLine />
              编辑田块
            </button>
          )}
        </div>
      </div>
      {issue && (
        <div className="fm-message" role="alert">
          {issue.error}
          <button onClick={issue.reload}>重试加载</button>
        </div>
      )}
      {error ? (
        <div className="fm-message" role="alert">
          {error}
        </div>
      ) : (
        notice && (
          <div className="fm-message ok" role="status">
            {notice}
          </div>
        )
      )}
      <div className="fm-board" inert={busy}>
        {editing ? (
          <div className="fm-tools">
            {[
              [MousePointer2, "select", "选择"],
              [Square, "rect", "矩形"],
              [Pentagon, "polygon", "多边形"],
            ].map(([Icon, k, title]) => (
              <button key={k} aria-pressed={tool === k} onClick={() => choose(k)}>
                <Icon />
                {title}
              </button>
            ))}
            <button
              title="按行列批量创建田块"
              onClick={() => {
                choose("select");
                setModal("array");
              }}
            >
              <LayoutGrid />
              阵列
            </button>
            <label className="fm-facility">
              <Landmark />
              <select
                aria-label="绘制设施"
                value={paths.includes(tool) || markers.includes(tool) ? tool : ""}
                onChange={(e) => choose(e.target.value || "select")}
              >
                <option value="">设施</option>
                {[...paths, ...markers].map((k) => (
                  <option key={k} value={k}>
                    {names[k]}
                  </option>
                ))}
              </select>
            </label>
            <span className="fm-spacer" />
            <button
              onClick={() => {
                choose("select");
                setModal("scale");
              }}
            >
              <Ruler />
              {metric ? "按米绘制" : "自由示意"}
            </button>
            <button
              aria-pressed={snapping}
              onClick={() => setSnapping(!snapping)}
              title="吸附到邻边与网格，按住 Alt 临时关闭"
            >
              <Magnet />
              吸附
            </button>
            <button aria-label="撤销" title="撤销" disabled={!past.length} onClick={() => step("undo")}>
              <Undo2 />
            </button>
            <button aria-label="重做" title="重做" disabled={!future.length} onClick={() => step("redo")}>
              <Redo2 />
            </button>
          </div>
        ) : (
          <div className="fm-tools fm-summary">
            <b>{items.filter(isPlot).length} 块田</b>
            <span>{items.filter((i) => !isPlot(i)).length} 处设施</span>
            <span>{items.reduce((s, i) => s + (i.pins?.length || 0), 0)} 个仪器点位</span>
            <span className="fm-spacer" />
            <Ruler />
            {metric ? "按米绘制 · 尺寸由用户录入" : "自由示意 · 非实测比例"}
          </div>
        )}
        <div className="fm-body">
          <Canvas
            {...{
              items,
              selected,
              select,
              tool,
              editing,
              snapping,
              mode: current.mode,
              fitId,
              change,
              add,
              notify,
              choose,
              pinNames,
              pinType,
              vertices,
              setVertices,
              insert,
            }}
            placePin={(p) =>
              change({ ...selected, pins: [...selected.pins, { ...pendingPin, point: p }] })
            }
          />
          <Inspector
            {...{
              experiment: id,
              editing,
              selected,
              select,
              items,
              mode: current.mode,
              change,
              remove,
              pinNames,
              choose,
            }}
            records={records.data || []}
            devices={devices.data || []}
            installs={installs.data || []}
            updateText={(obj) => change({ ...selected, ...obj })}
            copy={() => {
              const clone = copyPlot(
                {
                  ...selected,
                  treatment:
                    records.data?.find((r) => r.id === selected.plot_id)?.treatment ?? selected.treatment,
                },
                items,
              );
              const problem = check(clone, items);
              if (problem) return notify(problem);
              commit([...items, clone], clone, true);
            }}
            requestPin={(pin) => {
              choose("pin");
              setPin(pin);
            }}
          />
        </div>
        <div className="fm-foot">
          <span>
            {editing
              ? "拖动田块移位 · 拉动角点改形 · 拖动空白处平移"
              : "点击田块查看观测 · 拖动空白处平移"}
          </span>
          <div className="fm-legend">
            {paths
              .filter((k) => items.some((i) => i.kind === k))
              .map((k) => (
                <span key={k}>
                  <i className={"fm-" + k} />
                  {names[k]}
                </span>
              ))}
          </div>
          <span>{dirty ? "尚未保存" : "版本 " + current.version}</span>
        </div>
      </div>
      {modal && (
        <MapDialog
          kind={modal}
          mode={current.mode}
          count={items.length}
          apply={apply}
          onClose={() => setModal("")}
        />
      )}
    </div>
  );
}
