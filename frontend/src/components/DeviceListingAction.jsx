import React, { useState } from "react";
import { Trash2, Undo2 } from "lucide-react";
import { api } from "../shared.jsx";
import { FormDialog } from "./WorkspaceKit.jsx";

// This action only changes the inventory list. Revoking a gateway account has
// its own workflow under gateway maintenance.
export default function DeviceListingAction({ device, disabled, onChange }) {
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const removed = !!device.removed_from_list_at;
  const removing = !target?.removed_from_list_at;
  const title = removing ? "删除设备" : "恢复设备";
  const changed =
    target &&
    (target.id !== device.id ||
      target.gateway_id !== device.gateway_id ||
      target.removed_from_list_at !== device.removed_from_list_at);

  async function submit(event) {
    event.preventDefault();
    if (!target || busy || disabled || changed) return;
    setBusy(true);
    setError("");
    try {
      const result = await api("/devices/" + encodeURIComponent(target.id) + "/listing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gateway_id: target.gateway_id, removed: removing }),
      });
      setTarget(null);
      onChange(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={removed ? "secondary" : "list-remove"}
        disabled={disabled}
        onClick={() => {
          setError("");
          setTarget(device);
        }}
      >
        {removed ? <Undo2 size={15} /> : <Trash2 size={15} />}
        {removed ? "恢复设备" : "删除设备"}
      </button>
      {target && (
        <FormDialog title={title} saving={busy} close={() => setTarget(null)}>
          <form className="withdraw-flow" onSubmit={submit}>
            <div>
              <strong>{target.name}</strong>
              <p>
                仪器编号 {target.id} · 网关 {target.gateway_id}
              </p>
            </div>
            <p>
              {removing
                ? "设备将移至“已移除”，可随时恢复。采集和告警继续运行，历史数据、安装履历和网关权限全部保留。"
                : "恢复后，这台仪器会重新显示在设备列表中，原有配置和历史数据保持不变。"}
            </p>
            {(error || changed || disabled) && (
              <p className="error" role="alert">
                {changed || disabled ? "设备状态已变化，请取消并刷新后重试。" : error}
              </p>
            )}
            <footer>
              <button type="button" disabled={busy} onClick={() => setTarget(null)}>
                取消
              </button>
              <button className={removing ? "danger" : "primary"} disabled={busy || changed || disabled}>
                {busy ? "保存中…" : removing ? "确认移除" : "确认恢复"}
              </button>
            </footer>
          </form>
        </FormDialog>
      )}
    </>
  );
}
