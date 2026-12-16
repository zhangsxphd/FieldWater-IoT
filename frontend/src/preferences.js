import { useSyncExternalStore } from "react";

const key = "fieldwater.preferences.v1";
export const defaults = {
  density: "normal",
  pageSize: "20",
  refresh: "5",
  basis: "received_at",
  order: "desc",
};
const allowed = {
  density: ["normal", "compact"],
  pageSize: ["10", "20", "50"],
  refresh: ["5", "15", "30", "60"],
  basis: ["received_at", "measured_at"],
  order: ["asc", "desc"],
};
function read() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function subscribe(listener) {
  window.addEventListener("storage", listener);
  window.addEventListener(key, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(key, listener);
  };
}
function parse(raw) {
  let stored;
  try {
    stored = JSON.parse(raw);
  } catch {}
  return Object.fromEntries(
    Object.entries(defaults).map(([name, value]) => [
      name,
      allowed[name].includes(stored?.[name]) ? stored[name] : value,
    ]),
  );
}
export function usePreferences() {
  return parse(useSyncExternalStore(subscribe, read));
}
export function savePreferences(changes) {
  localStorage.setItem(key, JSON.stringify({ ...parse(read()), ...changes }));
  window.dispatchEvent(new Event(key));
}
