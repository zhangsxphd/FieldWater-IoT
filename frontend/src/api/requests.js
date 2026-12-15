import { useEffect, useState } from "react";

const pending = new Map();
export async function api(path, options = {}) {
  const r = await fetch("/api" + path, options);
  if (r.status === 401 && path !== "/login") window.location.reload();
  if (!r.ok) {
    let body = {};
    try { body = await r.json(); } catch {}
    throw new Error(body.error?.message || body.error || body.message || `请求失败 (${r.status})`);
  }
  return r.json();
}

// Only share simultaneous GETs. A mutation, including a read command to a real
// instrument, must never be coalesced or retried by this coordinator.
function subscribe(path) {
  let entry = pending.get(path);
  if (!entry) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    entry = { controller, count: 0 };
    pending.set(path, entry);
    entry.promise = api(path, { signal: controller.signal, cache: "no-store" })
      .finally(() => {
        clearTimeout(timeout);
        if (pending.get(path) === entry) pending.delete(path);
      });
  }
  entry.count++;
  let released = false;
  return {
    result: entry.promise,
    release() {
      if (released) return;
      released = true;
      if (--entry.count === 0 && pending.get(path) === entry) {
        pending.delete(path);
        entry.controller.abort();
      }
    },
  };
}

const initial = { loading: true, data: null, error: null };
export function useData(path, interval = 30000, keepOnRefresh = false, reuseMap = false) {
  const [state, set] = useState(initial);
  const [version, refresh] = useState(0);
  useEffect(() => {
    if (!path) return;
    let stopped = false, request, timer, prior;
    set(prev => keepOnRefresh && prev.path === path && prev.data != null ? prev : initial);
    async function run() {
      if (stopped || document.hidden || request) return;
      clearTimeout(timer);
      const key = reuseMap && prior?.map_key;
      request = subscribe(key ? path + "&map_key=" + encodeURIComponent(key) : path);
      try {
        const data = await request.result;
        if (stopped) return;
        if (reuseMap && !Object.hasOwn(data, "map")) {
          if (!key || key !== data.map_key) throw new Error("田块图版本不一致，请刷新");
          prior = { ...data, map: prior.map };
        } else prior = data;
        set({ path, data: prior, loading: false, error: null });
      } catch (e) {
        if (!stopped) set(prev => ({
          path, loading: false, data: keepOnRefresh && prev.path === path ? prev.data : null,
          error: e.name === "AbortError" ? "请求超时" : e.message,
        }));
      } finally {
        request.release();
        request = null;
        if (!stopped && interval > 0 && !document.hidden) timer = setTimeout(run, interval);
      }
    }
    function onVisibility() {
      clearTimeout(timer);
      if (!document.hidden && (interval || !prior)) run();
    }
    run();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearTimeout(timer);
      request?.release();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [path, version, interval, keepOnRefresh, reuseMap]);
  // Never render a previous scope, including the render before effect cleanup.
  return { ...(state.path === path ? state : initial), reload: () => refresh(v => v + 1) };
}
