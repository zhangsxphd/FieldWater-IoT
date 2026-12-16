import React, { useContext, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Leaf, LockKeyhole, Waves } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api, Panel, RuntimeMode, State, useData } from "../shared.jsx";
import "./nameplates.css";
import { FormDialog } from "../components/WorkspaceKit.jsx";

const pathFor = id => "/devices/" + encodeURIComponent(id);
const details = [["model", "设备型号"], ["manufacturer", "生产厂家"], ["organization", "使用单位"]];

export function PublicPlate({ id, authenticated }) {
  const state = useData("/public/plates/" + encodeURIComponent(id));
  return (
    <main className="public-plate">
      <header className="brand"><Leaf size={25} /><strong>田水智联</strong><span>FieldWater IoT</span></header>
      <article>
        <State state={state}>{({ plate }) => plate ? <>
          <h1><Waves size={30} />{plate.title}</h1>
          <strong>{plate.sensor_id}</strong>
          <dl>{details.map(([key, label]) =>
            <div key={key}><dt>{label}</dt><dd>{plate[key] || "—"}</dd></div>)}</dl>
        </> : <>
          <h1>暂无公开铭牌</h1>
          <p>请核对设备编号，或使用平台账号登录查看。</p>
        </>}</State>
        <Link className="primary secondary" to={pathFor(id) + (authenticated ? "" : "?login=1")}>
          {authenticated ? "查看仪器详情" : "登录查看监测数据"} <ArrowRight size={20} />
        </Link>
      </article>
      <footer><LockKeyhole size={16} />监测数据仅对授权用户开放</footer>
    </main>
  );
}

function PlateEditor({ sensor, value, onClose, onSave }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const initial = value || { title: sensor.name, manufacturer: sensor.manufacturer, model: sensor.model };
  async function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.has("published") && !window.confirm("确认公开这张铭牌？任何人都能通过扫码链接或仪器编号查看铭牌信息。")) return;
    setBusy(true);
    try {
      await api("/plates/" + encodeURIComponent(sensor.id), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...Object.fromEntries(form), published: form.has("published") }),
      });
      onSave();
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  }
  return <FormDialog title={"编辑铭牌 · " + sensor.device_code} saving={busy} close={onClose}>
    <form className="form-grid" onSubmit={save}>
      {[[ "title", "产品名称" ], ...details].map(([key, label]) =>
        <label key={key}>{label}<input name={key} defaultValue={initial[key] || ""} maxLength={100} required={key === "title"} /></label>)}
      <label className="plate-check"><input type="checkbox" name="published" defaultChecked={Boolean(initial.published)} />公开这张铭牌</label>
      <p className="form-note">勾选后任何人都能通过扫码链接或仪器编号查看上述四项和仪器编号。请先核对信息，勿填入密钥、位置或个人信息。取消勾选并保存即可撤回。</p>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={busy}>保存铭牌</button>
    </form>
  </FormDialog>;
}

export function PlateManager({ sensor, reload }) {
  const mode = useContext(RuntimeMode);
  const [editing, edit] = useState(false);
  const ref = useRef(null);
  const { id, plate, plate_key: key = id } = sensor;
  const url = window.location.origin + pathFor(key);
  function download() {
    const svg = ref.current.cloneNode(true);
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svg.setAttribute("width", "25mm");
    svg.setAttribute("height", "25mm");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([svg.outerHTML], { type: "image/svg+xml" }));
    link.download = key + ".svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  if (mode !== "hosted") return null;
  if (editing) return <PlateEditor sensor={sensor} value={plate} onClose={() => edit(false)}
    onSave={() => { edit(false); reload(); }} />;
  return <Panel title="扫码铭牌" extra={<button onClick={() => edit(true)}>编辑铭牌</button>}>
    <div className="plate-info" onDoubleClick={e=>{if(!e.target.closest("button,a"))edit(true)}}>
      <QRCodeSVG ref={ref} size={132} value={url} level="Q" marginSize={4} />
      <div>
        <strong>{plate?.published ? "已公开" : "未公开"} · {plate?.title || sensor.name}</strong>
        <p>{url}</p>
        {key !== sensor.gateway_id && <p>未绑定唯一的 IMEI，二维码使用仪器编号。</p>}
        <div className="plate-actions">
          <Link to={pathFor(key) + "?plate=1"}>扫码页预览</Link>
          <button onClick={download}>下载二维码 SVG</button>
        </div>
      </div>
    </div>
  </Panel>;
}
