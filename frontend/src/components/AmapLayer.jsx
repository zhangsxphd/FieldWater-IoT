import React, { useEffect, useRef, useState } from "react";
import { Plus, Minus, LocateFixed, MapPin } from "lucide-react";
import { api } from "../shared.jsx";
import { bounds, center, isPlot, ring } from "../map/model.js";
import { Feature, Patterns } from "../map/Features.jsx";
import { StationPins } from "./FieldReadings.jsx";

let pending;
export async function loadSdk() {
  if (window.AMap?.Map) return window.AMap;
  if (!pending)
    pending = api("/field-map/sdk", { signal: AbortSignal.timeout(7000) })
      .then(
        ({ jsKey }) =>
          new Promise((resolve, reject) => {
            window._AMapSecurityConfig = { serviceHost: window.location.origin + "/api/_AMapService" };
            const script = document.createElement("script");
            script.async = true;
            script.src = "https://webapi.amap.com/maps?v=2.0&key=" + encodeURIComponent(jsKey);
            const done = () => {
              clearTimeout(timer);
              script.onload = script.onerror = null;
              if (window.AMap?.Map) resolve(window.AMap);
              else {
                script.remove();
                reject(Error("高德地图加载失败"));
              }
            };
            const timer = setTimeout(done, 9000);
            script.onload = script.onerror = done;
            document.head.append(script);
          }),
      )
      .catch((e) => {
        pending = null;
        throw e;
      });
  return pending;
}

// Local +y points down. The heading is the clockwise bearing of the plan's top edge from north.
export function siteTransform(site) {
  const angle = (site.heading * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return ([x, y]) => {
    const u = x - site.anchor[0],
      v = y - site.anchor[1];
    return [u * c - v * s, u * s + v * c];
  };
}

function Overlay({ plan, view, site }) {
  const { items, selected, choose, rows, active, locate, moving } = plan;
  const project = siteTransform(site);
  const { tx, ty, scale } = view;
  const translate = (t) => ({ ...t, kind: isPlot(t) ? "polygon" : t.kind, points: ring(t).map(project) });
  return (
    <div className="geo-overlay">
      <svg className="fm-paper" aria-label="田块位置估算图">
        <Patterns scale={scale} step={1} />
        <g transform={"translate(" + tx + " " + ty + ") scale(" + scale + ")"}>
          {items.map((t) => (
            <Feature
              key={t.key}
              item={translate(t)}
              scale={scale}
              selected={selected?.key === t.key}
              onSelect={() => choose(t)}
              onStart={(e) => {
                e.stopPropagation();
                choose(t);
              }}
            />
          ))}
        </g>
      </svg>
      <StationPins
        view={view}
        active={active}
        moving={moving}
        select={locate}
        rows={rows.map((r) => (r.point ? { ...r, point: project(r.point) } : r))}
      />
    </div>
  );
}

export default function AmapLayer({ site, plan, onPick, onFail, fitId, reported = [] }) {
  const target = useRef(null),
    instance = useRef(null);
  const [view, setView] = useState(null);
  const [ready, setReady] = useState(false);
  const latest = useRef({});
  latest.current = { onFail, onPick };
  const lng = site?.lng,
    lat = site?.lat;
  const aligned = !!(site?.anchor && plan);
  const zoom = aligned ? 20 : 16;
  useEffect(() => {
    let closed = false,
      initialized = false,
      map,
      frame,
      deadline,
      origin;
    const fail = () => {
      if (!closed) latest.current.onFail();
    };
    function update() {
      if (closed || !initialized || !origin) return;
      try {
        const p = map.lngLatToContainer(origin);
        const east = map.lngLatToContainer(origin.offset(100, 0));
        const scale = Math.hypot(east.x - p.x, east.y - p.y) / 100;
        if (!(scale > 0 && Number.isFinite(scale))) return fail();
        const el = target.current;
        setView({ tx: p.x, ty: p.y, scale, W: el.clientWidth, H: el.clientHeight });
      } catch {
        fail();
      }
    }
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    setReady(false);
    setView(null);
    loadSdk()
      .then((A) => {
        if (closed) return;
        const center = lng != null ? [lng, lat] : null;
        map = new A.Map(target.current, {
          viewMode: "2D",
          mapStyle: "amap://styles/whitesmoke",
          zoom: center ? zoom : 4,
          ...(center ? { center } : {}),
          rotateEnable: false,
          pitchEnable: false,
          showIndoorMap: false,
          resizeEnable: true,
          zooms: [3, 20],
          isHotspot: false,
        });
        instance.current = map;
        if (center) origin = new A.LngLat(lng, lat);
        deadline = setTimeout(fail, 12000);
        map.on("complete", () => {
          if (closed) return;
          initialized = true;
          clearTimeout(deadline);
          setReady(true);
          schedule();
        });
        for (const type of ["mapmove", "zoomchange", "resize", "moveend", "zoomend"])
          map.on(type, schedule);
        if (onPick)
          map.on("click", (e) => {
            if (closed) return;
            const point = e.lnglat;
            latest.current.onPick(Number(point.getLng().toFixed(6)), Number(point.getLat().toFixed(6)));
          });
      })
      .catch(fail);
    return () => {
      closed = true;
      clearTimeout(deadline);
      cancelAnimationFrame(frame);
      instance.current = null;
      map?.destroy();
    };
  }, [lng, lat, zoom]);
  const recenter = () => {
    if (lng != null) instance.current?.setZoomAndCenter(zoom, [lng, lat]);
  };
  useEffect(() => {
    if (!ready || !plan) return;
    if (aligned && isPlot(plan.selected)) {
      const [east, south] = siteTransform(site)(center(bounds(plan.selected.points)));
      const point = new window.AMap.LngLat(lng, lat).offset(east, -south);
      instance.current?.setZoomAndCenter(zoom, [point.getLng(), point.getLat()]);
    } else recenter();
    // Only follow explicit locate actions. Polls and manual pan must keep the camera.
  }, [fitId, ready]);
  const showPlan = aligned && view?.scale >= 0.7;
  return (
    <div className="amap-layer">
      <div className="amap-host" ref={target} />
      {!ready && (
        <div className="amap-loading" role="status">
          正在加载高德地图…
        </div>
      )}
      {ready && showPlan && <Overlay plan={plan} view={view} site={site} />}
      {ready &&
        reported.map((p) => {
          const pix = instance.current?.lngLatToContainer(new window.AMap.LngLat(p.lng, p.lat));
          if (!pix) return null;
          return (
            <button
              key={p.sensor_id}
              className="amap-reported"
              style={{ left: pix.x, top: pix.y }}
              onClick={() => plan?.locate(p)}
              title={p.name + " · " + p.observed_at}
              aria-label={"上报位置 " + p.name}
            >
              <MapPin size={21} />
              <span>{p.plot_label || p.name}</span>
            </button>
          );
        })}
      {ready && view && !showPlan && !reported.length && (
        <div className="amap-point" style={{ left: view.tx, top: view.ty }}>
          <MapPin size={26} />
          <span>{site.name}</span>
        </div>
      )}
      {ready && !onPick && (
        <span className="amap-caption">{!site ? "等待设备上报位置" : showPlan ? "按中心和朝向估算 · 非测绘边界" : "场地位置"}</span>
      )}
      <div className="amap-buttons">
        <button type="button" aria-label="放大底图" onClick={() => instance.current?.zoomIn()}>
          <Plus size={16} />
        </button>
        <button type="button" aria-label="缩小底图" onClick={() => instance.current?.zoomOut()}>
          <Minus size={16} />
        </button>
        {lng != null && (
          <button type="button" aria-label="回到场地" onClick={recenter}>
            <LocateFixed size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
