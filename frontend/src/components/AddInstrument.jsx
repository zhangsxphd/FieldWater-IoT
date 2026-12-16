import { FormDialog } from "./WorkspaceKit.jsx";
import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Smartphone, MapPin, Layers, SlidersHorizontal, CheckCircle2 } from "lucide-react";
import { useScope } from "../layouts/Scope.jsx";
import { api, post, types, localInput } from "../shared.jsx";

export function MqttAccount({ id, state, group = "flow" }) {
  const [retryResult, setAccount] = useState(null);
  const account = retryResult || { state };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function retry() {
    setBusy(true);
    setError("");
    try {
      setAccount(await post("/instruments/" + encodeURIComponent(id) + "/enroll", {}));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (["issued", "existing"].includes(account.state))
    return (
      <p className="success">
        {group === "rain" ? "雨量计" : "流量计"}总组已授权，沿用全组配置。无需单独设置密码或主题。
      </p>
    );
  if (!account.state) return <p>此仪器需要管理员单独签发 MQTT 账号。</p>;
  return (
    <div>
      <p>仪器已保存，MQTT 账号尚未确认。无需再次添加仪器。</p>
      <button disabled={busy} onClick={retry}>
        {busy ? "签发中…" : "重试签发"}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Section({ number, icon: Icon, title, children }) {
  return (
    <section>
      <h3>
        <span>{number}</span>
        <Icon size={18} />
        {title}
      </h3>
      <div>{children}</div>
    </section>
  );
}

export default function AddInstrument({ close, reload, shared, device }) {
  const [params] = useSearchParams();
  const { catalog } = useScope();
  const [kind, setKind] = useState(device?.type ?? (params.get("group") === "rain" ? "rain-01" : "flow-01"));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [plot, setPlot] = useState("");
  const [start, setStart] = useState("");
  const flow = kind === "flow-01" || !!device?.flow,
    rain = kind === "rain-01" || !!device?.rain;
  const type = flow ? "electromagnetic_flow" : rain ? "rainfall" : kind;
  const template = flow ? "flow-01" : rain ? "rain-01" : null;
  const input = (name, label, props = {}) => (
    <label>
      {label}
      <input name={name} maxLength={200} defaultValue={device?.[name] ?? ""} {...props} />
    </label>
  );
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const { id, imei, ...values } = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (device) {
        await api("/devices/" + encodeURIComponent(device.id), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...values,
            device_code: id,
            gateway_id: device.gateway_id,
            registration_key: device.registration_key,
          }),
        });
        reload();
      } else {
        const result = await post("/instruments", {
          ...values,
          id,
          imei,
          type,
          template,
          ...(plot && { plot_id: plot, start_at: new Date(start).toISOString() }),
        });
        reload(result);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormDialog title={device ? "修改仪器" : "新增设备"} saving={busy} close={close}>
      <form className="instrument-form device-form" onSubmit={submit}>
        <Section title="设备信息" number="01" icon={Smartphone}>
          {input("name", "仪器名称", { required: !!device, placeholder: "留空按编号命名", maxLength: 2000 })}
          {input("id", "仪器编号 *", {
            required: true,
            autoComplete: "off",
            maxLength: 100,
            defaultValue: device?.device_code,
            placeholder: "输入仪器编号",
          })}
          {input("imei", device && !/^\d{15}$/.test(device.gateway_id) ? "关联网关" : "设备 IMEI *", {
            inputMode: "numeric",
            readOnly: !!device,
            defaultValue: device?.gateway_id,
            pattern: device ? undefined : "[0-9]{15}",
            required: true,
            autoComplete: "off",
            placeholder: "15 位数字",
          })}
          <label>
            仪器类型
            <select value={kind} disabled={busy || !!device} onChange={(e) => setKind(e.target.value)}>
              {!device && (
                <>
                  <option value="flow-01">电磁流量计 · 银尔达 D100L1</option>
                  <option value="rain-01">雨量计 · SN-YL-N01-3006</option>
                </>
              )}
              {Object.entries(types).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                  {!device && key !== "water_level" ? " · 其他" : ""}
                </option>
              ))}
            </select>
          </label>
        </Section>
        <Section title="安装位置" number="02" icon={MapPin}>
          {input("station_name", "站点名称", { placeholder: "站点或观测点名称" })}
          {input("location", "安装位置 / 田块", { placeholder: "输入现场位置" })}
          {input("province", "省 / 直辖市", { placeholder: "所在省份" })}
          {input("city", "所属市区 / 片区", { placeholder: "所在市区" })}
          {!device && !!catalog.data?.plots.length && (
            <>
              <label>
                关联试验田块
                <select
                  value={plot}
                  onChange={(e) => {
                    setPlot(e.target.value);
                    if (!start) setStart(localInput(new Date().toISOString(), true));
                  }}
                >
                  <option value="">暂不分配</option>
                  {catalog.data.plots.map((p) => (
                    <option key={p.id} value={p.id}>
                      {[p.site_name, p.experiment_name, p.name].filter(Boolean).join(" / ")}
                    </option>
                  ))}
                </select>
              </label>
              {plot && (
                <label>
                  安装开始时间 *
                  <input
                    type="datetime-local"
                    value={start}
                    step="any"
                    required
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
        </Section>
        <Section title="监测配置" number="03" icon={Layers}>
          <div className="monitor-plan">
            <CheckCircle2 size={18} />
            <div>
              <b>{flow ? "流量计总组" : rain ? "雨量计总组" : types[type]}</b>
              <small>
                {flow
                  ? "瞬时流量 · 正向累计量"
                  : rain
                    ? "仪表累计雨量"
                    : device?.metrics?.map((m) => m.measurement_code).join(" · ") || "独立协议档案"}
              </small>
            </div>
          </div>
          <div className="connect-mode">
            接入方式 <b>{device ? device.transport || device.gateway?.transport || "—" : "MQTT"}</b>
            {shared && (
              <button type="button" className="link" disabled={busy} onClick={shared}>
                关联已有网关
              </button>
            )}
          </div>
        </Section>
        <Section title={device ? "仪器参数" : "初始参数"} number="04" icon={SlidersHorizontal}>
          {input("freshness_seconds", "有效数据时效（秒）", {
            type: "number",
            min: 1,
            max: 31536000,
            placeholder: template ? "默认 180" : "未设置",
          })}
          {input("model", "型号", { placeholder: "仪器型号" })}
          {input("manufacturer", "厂家", { placeholder: "制造商" })}
          {device && input("unit", "输出单位")}
          {input("notes", "备注", { maxLength: 2000, placeholder: "选填" })}
        </Section>
        <footer>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "保存中…" : device ? "保存" : "确认添加"}
          </button>
        </footer>
      </form>
    </FormDialog>
  );
}
