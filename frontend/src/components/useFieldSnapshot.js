import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { api, query } from "../shared.jsx";

// Keep the last snapshot visible on a network failure, but never present it as current.
export function useFieldSnapshot() {
  const { state } = useLocation();
  const [experiment, select] = useState(state?.experiment ?? "");
  const [snapshot, set] = useState({});
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let stopped = false,
      timer,
      request,
      current = experiment;
    async function load() {
      clearTimeout(timer);
      if (document.hidden || request) return;
      request = new AbortController();
      const deadline = setTimeout(() => request.abort(), 5000);
      try {
        const data = await api("/dashboard/field?" + query({ experiment_id: current }), {
          signal: request.signal,
          cache: "no-store",
        });
        if (!stopped) {
          set({ data });
          current = data.experiment_id;
        }
      } catch (e) {
        if (!stopped)
          set((prev) => ({ ...prev, error: e.name === "AbortError" ? "田块数据请求超时" : e.message }));
      } finally {
        clearTimeout(deadline);
        request = null;
        if (!stopped) timer = setTimeout(load, 5000);
      }
    }
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", load);
      clearTimeout(timer);
      request?.abort();
    };
  }, [experiment, revision]);
  return { ...snapshot, select, reload: () => refresh((v) => v + 1) };
}
