import React, { useRef, useState, useEffect } from "react";
import { MapPin, X, ExternalLink } from "lucide-react";
import { api } from "../shared.jsx";
import { isPlot } from "../map/model.js";
import AmapLayer from "./AmapLayer.jsx";

export function markerUrl({ lng, lat, name }) {
  return (
    "https://uri.amap.com/marker?position=" +
    lng +
    "," +
    lat +
    "&name=" +
    encodeURIComponent(name) +
    "&coordinate=gaode&callnative=0"
  );
}

function point(input) {
  const pieces = input.trim().split(/\s*[,，]\s*|\s+/);
  if (pieces.length !== 2 || pieces.some((v) => !/^[-+]?\d+(?:\.\d+)?$/.test(v))) return null;
  const [lng, lat] = pieces.map(Number);
  return Math.abs(lng) <= 180 && Math.abs(lat) <= 85 && (lng || lat) ? { lng, lat } : null;
}

export default function SiteDialog({ map, experiment, enabled, demo, onClose, onSave }) {
  const dialog = useRef(null);
  // Keep the version from when the form was opened, even if polling fetches another map.
  const [initial] = useState(map);
  const { site } = initial;
  const [name, setName] = useState(site?.name || "");
  const [coords, setCoords] = useState(site ? site.lng + "," + site.lat : "");
  const [marker, mark] = useState(site);
  const [align, setAlign] = useState(!!site?.anchor);
  const [heading, orient] = useState(site?.heading ?? "");
  const [busy, setBusy] = useState(false),
    [error, report] = useState(""),
    [failed, fail] = useState(false);
  const [confirm, ask] = useState(false);
  const pair = point(coords);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  function pick(lng, lat) {
    setCoords(lng + "," + lat);
    mark({ lng, lat });
    report("");
  }
  async function save(remove = false) {
    if (!remove && (!name.trim() || !pair))
      return report("请填写场地名称和高德坐标，先经度、后纬度，用逗号分隔。");
    if (!remove && align && (heading === "" || Number(heading) < 0 || Number(heading) >= 360))
      return report("请填写图上方的实际朝向角度，范围为 0° 至小于 360°。");
    setBusy(true);
    try {
      const next = await api("/experiments/" + encodeURIComponent(experiment) + "/map/site", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: initial.version,
          site: remove
            ? null
            : { name: name.trim(), ...pair, crs: "GCJ-02", heading: align ? Number(heading) : null },
        }),
      });
      onSave(next);
    } catch (e) {
      report(e.message);
    } finally {
      setBusy(false);
    }
  }
  const metric = initial.mode === "metric" && initial.items.some(isPlot);
  return (
    <dialog
      ref={dialog}
      className="site-dialog"
      aria-label="场地位置"
      onCancel={(e) => (busy ? e.preventDefault() : onClose())}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <header>
          <MapPin size={19} />
          <h2>场地位置</h2>
          <button type="button" aria-label="关闭位置设置" disabled={busy} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        {demo && <p className="site-demo">演示模式 · 位置仅保存在本次演示中。</p>}
        <label>
          场地名称
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={48}
            placeholder="填写试验站或地块名称"
            required
          />
        </label>
        {enabled && !failed && (
          <>
            <p>点击高德地图标记场地中心，也可在下方粘贴坐标。</p>
            <div className="site-picker">
              <AmapLayer
                site={marker ? { ...marker, name: name || "场地中心" } : null}
                onPick={pick}
                onFail={() => fail(true)}
              />
            </div>
          </>
        )}
        <label>
          高德坐标（GCJ-02）
          <input
            required
            value={coords}
            onChange={(e) => setCoords(e.target.value)}
            onBlur={() => {
              if (pair) mark(pair);
            }}
            placeholder="经度,纬度"
            autoComplete="off"
          />
        </label>
        <div className="site-links">
          <a href="https://lbs.amap.com/tools/picker" target="_blank" rel="noreferrer">
            高德坐标拾取器 <ExternalLink size={13} />
          </a>
          {pair && (
            <a href={markerUrl({ ...pair, name: name || "场地中心" })} target="_blank" rel="noreferrer">
              核对位置 ↗
            </a>
          )}
        </div>
        {(!enabled || failed) && (
          <p>
            {failed ? "高德底图暂时无法加载。" : "尚未配置本项目的高德 JS API。"}
            可从拾取器复制坐标，保存后能在高德地图中打开。
          </p>
        )}
        {metric ? (
          <>
            <label className="site-check">
              <input type="checkbox" checked={align} onChange={(e) => setAlign(e.target.checked)} />
              按实地尺寸叠加田块
            </label>
            {align ? (
              <>
                <p>请确认定位点是全部田块外接矩形的中心，绘图尺寸与实地一致。叠图仅供参考。</p>
                <label>
                  图上方朝向（从正北顺时针，单位 °）
                  <input
                    type="number"
                    min={0}
                    max={359.999999}
                    step="any"
                    placeholder="正北为 0，正东为 90"
                    value={heading}
                    onChange={(e) => orient(e.target.value)}
                    required
                  />
                </label>
              </>
            ) : (
              <p>仅标记场地位置，暂不推算田块边界。</p>
            )}
          </>
        ) : (
          <p>自由示意图只标场地位置。按米绘制并核实朝向后可叠加田块。</p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          {site && (
            <button
              disabled={busy}
              type="button"
              className="remove-site"
              onClick={() => (confirm ? save(true) : ask(true))}
            >
              {confirm ? "确认移除位置" : "移除位置"}
            </button>
          )}
          <button type="button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            保存位置
          </button>
        </footer>
      </form>
    </dialog>
  );
}
