import { displayReading } from "../labels.js";
import { displayName } from "../labels.js";
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, MapPin, Trash2, Copy, Unlink, MoveRight } from "lucide-react";
import { State, query, useData, fmt, labels } from "../shared.jsx";
import { bounds, area, resize, ring, round, names, isPlot, markers, paths } from "./model.js";

function Observations({ plot, experiment, devices, installations }) {
  const scope = { plot_id: plot, experiment_id: experiment, time_basis: "measured_at" };
  const history = useData("/telemetry/history?" + query({ ...scope, limit: 50 }));
  return (
    <section>
      <h3>最近有效观测</h3>
      <State state={history}>
        {({ rows }) => {
          if (!rows.length) return <p>暂无可按采集时间归属到这里的有效记录。</p>;
          const metrics = new Map();
          for (const r of rows) {
            const k = JSON.stringify([r.sensor_id, r.measurement_code, r.unit]);
            if (!metrics.has(k)) metrics.set(k, r);
          }
          return (
            <>
              {[...metrics].map(([key, r]) => (
                <Link
                  key={key}
                  className="fm-observation"
                  to={
                    "/history?" +
                    query({
                      ...scope,
                      sensor_id: r.sensor_id,
                      measurement_code: r.measurement_code,
                      unit: r.unit,
                    })
                  }
                >
                  <span>
                    {r.measurement_code}
                    <ArrowUpRight />
                  </span>
                  <strong>
                    {displayReading(r,r.value)} <small>{r.unit}</small>
                  </strong>
                  {devices.find((d) => d.id === r.sensor_id)?.data_status === "invalid_data" && (
                    <small className="fm-warning">该仪器最近数据异常</small>
                  )}
                  <small>
                    {r.sensor_name} · {fmt(r.measured_at)}
                    {devices.find((d) => d.id === r.sensor_id)?.type === "rainfall" && " · 全场共用"}
                  </small>
                </Link>
              ))}
              <p>取最近 50 条有效记录中各指标的最新值。</p>
            </>
          );
        }}
      </State>
      <h3>仪器安装履历</h3>
      {installations.length ? (
        installations.map((i) => {
          const device = devices.find((d) => d.id === i.sensor_id);
          const state =
            Date.parse(i.start_at) > Date.now()
              ? "尚未开始"
              : i.end_at && Date.parse(i.end_at) <= Date.now()
                ? "已结束"
                : labels[device?.data_status];
          return (
            <Link key={i.id} className="fm-row" to={"/devices/" + encodeURIComponent(i.sensor_id)}>
              {i.sensor_name}
              <small>{state}</small>
            </Link>
          );
        })
      ) : (
        <p>没有仪器安装记录。</p>
      )}
    </section>
  );
}
function PinPicker({ devices, installs, item, request }) {
  const [value, setValue] = useState("");
  const available = installs.filter((i) => !item.pins.some((p) => p.installation_id === i.id));
  return (
    <form
      className="fm-pin-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        request(
          value.startsWith("old:")
            ? { installation_id: Number(value.slice(4)) }
            : { sensor_id: value.slice(4), start_at: new Date(data.get("time")).toISOString() },
        );
        setValue("");
      }}
    >
      <label>
        标记已安装仪器或新装仪器
        <select
          aria-label="标记已安装仪器或新装仪器"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        >
          <option value="">选择仪器</option>
          {available.length > 0 && (
            <optgroup label="已有安装，仅标点">
              {available.map((i) => (
                <option key={i.id} value={"old:" + i.id}>
                  {i.sensor_name} · {fmt(i.start_at)}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="新增实际安装">
            {devices.map((d) => (
              <option key={d.id} value={"new:" + d.id}>
                {d.name} · {d.device_code ?? d.id}{d.type === "rainfall" && " · 全场共用"}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {value.startsWith("new:") && (
        <>
          <label>
            实际安装开始时间（本地）
            <input required type="datetime-local" name="time" />
          </label>
          <p>保存田块图时将新增安装履历，请填写真实时间。迁移前需先结束旧安装。</p>
        </>
      )}
      <button disabled={!value}>
        <MapPin />
        在图上放置
      </button>
    </form>
  );
}
function Dimensions({ item, change, unit }) {
  const box = bounds(item.points);
  return (
    <form
      className="fm-dim"
      key={JSON.stringify(box)}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        change(resize(item, { ...box, w: Number(data.get("w")), h: Number(data.get("h")) }), true);
      }}
    >
      <div className="fm-pair">
        <label>
          宽（{unit}）
          <input
            type="number"
            name="w"
            min="0.01"
            max="100000"
            step="0.01"
            required
            defaultValue={round(box.w)}
          />
        </label>
        <label>
          长（{unit}）
          <input
            type="number"
            name="h"
            min="0.01"
            max="100000"
            step="0.01"
            required
            defaultValue={round(box.h)}
          />
        </label>
      </div>
      <button>应用尺寸</button>
      {item.kind === "polygon" && <p>按外接矩形缩放。拖动顶点改形，点击边上的加号增点。</p>}
    </form>
  );
}
export default function Inspector({
  experiment,
  editing,
  selected,
  select,
  items,
  mode,
  change,
  updateText,
  remove,
  copy,
  records,
  devices,
  installs,
  requestPin,
  pinNames,
  choose,
}) {
  const item = selected,
    unit = mode === "metric" ? "米" : "格";
  const fields = items.filter(isPlot);
  const pickable = records.filter((r) => !fields.some((f) => f.plot_id === r.id && f.key !== item?.key));
  const record = records.find((r) => r.id === item?.plot_id);
  const box = item && bounds(item.points);
  const installed = installs.filter((i) => i.plot_id === item?.plot_id);
  return (
    <aside className="fm-inspector">
      <div className="fm-pick">
        <select
          aria-label="选择图元"
          value={item?.key || ""}
          onChange={(e) => {
            choose("select");
            select(items.find((i) => i.key === e.target.value));
          }}
        >
          <option value="">全部田块与设施</option>
          {items.map((i) => (
            <option value={i.key} key={i.key}>
              {i.label} · {names[i.kind]}
            </option>
          ))}
        </select>
      </div>
      {!item ? (
        <section>
          <h2>试验区</h2>
          <p>
            {fields.length} 块田 · {items.length - fields.length} 处设施
          </p>
          {!!fields.length && mode === "metric" && (
            <p>绘制总面积 {round(fields.reduce((s, i) => s + area(ring(i)), 0))} m²</p>
          )}
          <p>
            {editing
              ? "拖动田块可以移位，拉动角点可以改形。在下方列表或图上选择田块。"
              : "点选田块查看试验处理、观测与安装履历。"}
          </p>
          {!fields.length && editing && <p>已登记的小区可在绘制后关联，未关联的田块将创建新小区。</p>}
          {fields.map((i) => (
            <button
              className="fm-row"
              key={i.key}
              onClick={() => {
                choose("select");
                select(i);
              }}
            >
              {i.label}
              <MoveRight />
            </button>
          ))}
        </section>
      ) : (
        <>
          <section>
            <small>
              {isPlot(item) ? "试验小区" : "田间设施"} · {names[item.kind]}
            </small>
            {editing ? (
              <label>
                {isPlot(item) ? "图上编号" : "设施名称"}
                <input
                  key={item.key + item.label}
                  maxLength={40}
                  required
                  defaultValue={item.label}
                  onBlur={(e) => {
                    const label = e.target.value.trim();
                    if (!label) e.target.value = item.label;
                    else if (label !== item.label) updateText({ label });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.target.blur();
                  }}
                />
              </label>
            ) : (
              <h2>{item.label}</h2>
            )}
            {isPlot(item) && (
              <>
                <div className="fm-size">
                  {round(box.w)} × {round(box.h)} {unit}
                  {mode === "metric" && <span>{round(area(ring(item)))} m²</span>}
                </div>
                {editing && <Dimensions item={item} change={change} unit={unit} />}
                {record && (
                  <p>
                    关联小区　{record.name}
                    <br />
                    {record.treatment || "未记录处理"}
                  </p>
                )}
                {editing && (
                  <>
                    <label>
                      保存到
                      <select
                        aria-label="保存到"
                        value={item.plot_id || ""}
                        disabled={!!item.pins.length}
                        onChange={(e) => change({ ...item, plot_id: e.target.value || undefined })}
                      >
                        <option value="">新建同名小区</option>
                        {pickable.map((r) => (
                          <option key={r.id} value={r.id}>
                            {displayName(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!item.plot_id && (
                      <label>
                        处理说明（可选）
                        <input
                          key={item.key + "-treatment" + item.treatment}
                          defaultValue={item.treatment || ""}
                          maxLength="200"
                          onBlur={(e) => {
                            if (e.target.value !== (item.treatment || ""))
                              updateText({ treatment: e.target.value });
                          }}
                        />
                      </label>
                    )}
                  </>
                )}
                {editing && record && <p>图上改名不改档案。移除图上点位后可以重选小区。</p>}
              </>
            )}
            {editing && !markers.includes(item.kind) && (
              <div className="fm-actions">
                {item.kind === "rect" && (
                  <button onClick={() => change({ ...item, kind: "polygon", points: ring(item) })}>
                    转多边形
                  </button>
                )}
                {isPlot(item) && (
                  <button onClick={copy}>
                    <Copy />
                    复制田块
                  </button>
                )}
                {((item.kind === "polygon" && item.points.length > 3) ||
                  (paths.includes(item.kind) && item.points.length > 2)) && (
                  <button onClick={() => change({ ...item, points: item.points.slice(0, -1) })}>
                    去掉末点
                  </button>
                )}
              </div>
            )}
            {editing && (
              <button className="fm-remove" onClick={remove}>
                <Trash2 />
                从图上移除
              </button>
            )}
          </section>
          {isPlot(item) &&
            (!editing ? (
              <Observations
                key={item.plot_id}
                plot={item.plot_id}
                experiment={experiment}
                devices={devices}
                installations={installed}
              />
            ) : (
              <section>
                <h3>仪器点位</h3>
                {item.pins.map((pin, i) => (
                  <div key={i} className="fm-row">
                    {pinNames(pin)}
                    <button
                      title="仅移除图上点位"
                      aria-label="移除点位"
                      onClick={() => change({ ...item, pins: item.pins.filter((_, n) => n !== i) })}
                    >
                      <Unlink />
                    </button>
                  </div>
                ))}
                {devices.length ? (
                  <PinPicker
                    key={item.key}
                    item={item}
                    devices={devices}
                    installs={installed}
                    request={requestPin}
                  />
                ) : (
                  <p>请先到设备管理登记仪器。</p>
                )}
                <p>拖动圆点调整位置。移除已保存的点位不会结束安装。</p>
              </section>
            ))}
        </>
      )}
    </aside>
  );
}
