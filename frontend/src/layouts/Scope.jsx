import { displayName } from "../labels.js";
import React, { createContext, useContext } from "react";
import { useSearchParams } from "react-router-dom";
import { useData } from "../api/requests.js";

const Context = createContext(null);
const keys = ["site_id", "experiment_id", "plot_id"];
const pick = (params) => Object.fromEntries(keys.filter((k) => params.get(k)).map((k) => [k, params.get(k)]));
export const useScope = () => useContext(Context);

function withScope(url, scope) {
  if (!Object.keys(scope).length || typeof url !== "string" || !url.startsWith("/")) return url;
  const [path, search] = url.split("?");
  const q = new URLSearchParams(search);
  for (const key of keys) {
    if (q.has(key) && q.get(key) !== scope[key]) break;
    if (scope[key]) q.set(key, scope[key]);
  }
  return path + (q.size ? "?" + q : "");
}

export function ScopeProvider({ children }) {
  const [params, setParams] = useSearchParams();

  const catalog = useData("/scope", 60000, true);
  const filters = pick(params);
  const search = new URLSearchParams(filters).toString();
  function change(next) {
    const q = new URLSearchParams(params);
    for (const k of [...keys, "sensor_id", "measurement_code", "unit", "gateway_id", "offset", "add"])
      q.delete(k);
    for (const k of keys) if (next[k]) q.set(k, next[k]);
    setParams(q);
  }
  const value = {
    catalog,
    filters,
    search,
    change,
    to: (url) => withScope(url, filters),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function ScopeBar() {
  const { catalog, filters, change } = useScope();
  const { sites = [], experiments = [], plots = [] } = catalog.data || {};
  const { site_id, experiment_id, plot_id } = filters;
  const trial = experiment_id || plots.find((p) => p.id === plot_id)?.experiment_id;
  const base = site_id || experiments.find((e) => e.id === trial)?.site_id;
  const trials = experiments.filter((t) => !base || t.site_id === base);
  const fields = plots.filter((p) => (!base || p.site_id === base) && (!trial || p.experiment_id === trial));
  function menu(label, value, choices, select) {
    return (
      <select
        aria-label={"监测范围" + label}
        value={value || ""}
        onChange={(e) => select(e.target.value)}
        disabled={!catalog.data || (!choices.length && !value)}
      >
        <option value="">全部{label}</option>
        {value && !choices.some((c) => c.id === value) && <option value={value}>选项不可用</option>}
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {displayName(c)}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div className="scope-bar" role="group" aria-label="监测范围">
      {menu("基地", base, sites, (value) => change({ site_id: value }))}
      {menu("试验", trial, trials, (value) => change({ site_id: base, experiment_id: value }))}
      {menu("小区", plot_id, fields, (value) =>
        change({
          site_id: base,
          experiment_id: trial || fields.find((f) => f.id === value)?.experiment_id,
          plot_id: value,
        }),
      )}
      {catalog.error && (
        <button type="button" onClick={catalog.reload}>
          重试范围
        </button>
      )}
    </div>
  );
}
