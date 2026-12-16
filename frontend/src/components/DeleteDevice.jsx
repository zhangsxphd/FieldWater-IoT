import React, { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../shared.jsx";
import { FormDialog } from "./WorkspaceKit.jsx";

export default function DeleteDevice({ device, disabled, onChange, compact = false }) {
  const [target, select] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, type] = useState("");
  const changed =
    target &&
    (target.registration_key !== device.registration_key ||
      target.device_code !== device.device_code ||
      target.gateway_id !== device.gateway_id);
  const ready = target && confirm === target.device_code && !busy && !disabled && !changed;
  async function submit(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      await api("/devices/" + encodeURIComponent(target.id), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gateway_id: target.gateway_id,
          registration_key: target.registration_key,
          confirm,
        }),
      });
      select(null);
      onChange();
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
        className="list-remove"
        disabled={disabled}
        title="删除设备"
        aria-label={compact ? "删除 " + device.device_code : "删除设备"}
        onClick={(event) => {
          event.stopPropagation();
          type("");
          setError("");
          select(device);
        }}
      >
        <Trash2 size={16} />
        {!compact && "删除设备"}
      </button>
      {target && (
        <FormDialog title="删除设备" saving={busy} close={() => select(null)}>
          <form className="withdraw-flow permanent-delete" onSubmit={submit}>
            <strong>
              {target.name} · {target.device_code}
            </strong>
            <div>网关 / IMEI　{target.gateway_id}</div>
            <p>
              永久清除设备档案、历史数据、安装履历、告警和铭牌，同时撤销独占接入。共享网关和其他仪器不受影响。此操作无法撤销。
            </p>
            <label>
              输入仪器编号 {target.device_code} 确认
              <input
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                value={confirm}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            {(changed || disabled || error) && (
              <p className="error" role="alert">
                {changed || disabled ? "设备状态已变化，请刷新后重试。" : error}
              </p>
            )}
            <footer>
              <button type="button" disabled={busy} onClick={() => select(null)}>
                取消
              </button>
              <button className="danger" disabled={!ready}>
                {busy ? "删除中…" : "永久删除"}
              </button>
            </footer>
          </form>
        </FormDialog>
      )}
    </>
  );
}
