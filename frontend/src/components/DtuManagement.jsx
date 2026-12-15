import React, { useState } from "react";
import { Link } from "react-router-dom";
import { Radio, MapPin, RotateCcw, RefreshCw, Download } from "lucide-react";
import { Panel, State, fmt, post, useData } from "../shared.jsx";
import { markerUrl } from "./SiteDialog.jsx";
import "./dtu.css";

const actions = { restart:"立即重启", interval:"设置自动重启", refresh:"查询设备状态" };
const states = {sent:"已发送，等待设备回复", accepted:"设备已接收，等待重新上线", confirmed:"已确认",
  timeout:"超时，结果未知", failed:"未成功，请检查设备" };
const sources = { module_mv:"模块 VBATT", input_mv:"外接电压 AIV", adc2:"ADC 2（已确认为供电电压）", adc3:"ADC 3（已确认为供电电压）" };
const volts = value => value == null ? "—" : (value / 1000).toFixed(3)+" V";
const interval = n => n == null ? "—" : n===0 ? "关闭" : n+" 分钟";
function duration(ms) {
  if (ms == null) return "—";
  const s=Math.floor(ms/1000);
  return Math.floor(s/86400)+" 天 "+Math.floor(s/3600)%24+" 时 "+Math.floor(s/60)%60+" 分 "+s%60+" 秒";
}
export function TaskDownload({rain=false,water=false}) {
  const [feedback,setFeedback]=useState("");
  const link=water?"/api/mqtt/groups/water/task":rain?"/api/mqtt/groups/rain/task":"/api/mqtt/groups/flow/task";
  async function deliver(download) {
    try {
      const res=await fetch(link);
      if (!res.ok) throw Error();
      const text=await res.text();
      if (!text.startsWith("function\n")) throw Error();
      if (download) {
        const a=document.createElement("a");
        a.href=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
        a.download=water?"fieldwater-water-management.lua":rain?"fieldwater-rain.lua":"fieldwater-flow-management.lua";
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),5000);
        setFeedback("已开始下载");
        return;
      }
      await navigator.clipboard.writeText(text);
      setFeedback("任务已复制");
    } catch { setFeedback(download ? "下载失败，请确认仍处于登录状态" : "请下载文件后复制全文"); }
  }
  return <details className="more-info dtu-task">
    {water ? <>
      <summary>水位计管理附加任务 · fw-water-1</summary>
      <p>只适用于已单独授权的 D100L2-Ym2 电流型水位计。保留独立采样任务，确认无其他任务接收网络下行。管理任务独占下行，不读取水位，不改变接线或量程。</p>
    </> : rain ? <>
      <summary>银尔达雨量采集与设备管理 · fw-rain-2</summary>
      <ol>
        <li>仅用于 D100L2-Ym2，通道 1 绑定 RS485 串口 2，独占一台雨量计。先备份分组参数。</li>
        <li>保留 MQTT 与串口配置，关闭自动轮询、其他任务和远程控制。将全文粘贴至「任务」并启用。任务接管串口接收和网络下行，只向仪表转发固定读表请求。开启基站定位自动更新，关闭独立位置上报。</li>
        <li>核对仪器详情里的电压、采集时间和累计表值。若异常，停用任务并恢复原透传。</li>
      </ol>
    </> : <>
    <summary>银尔达设备管理任务 · fw-dtu-1</summary>
    <ol>
      <li>先备份银尔达分组参数。仅适用于 D100L1-Ym2、通道 1、RS485 串口 2、站号 1 的单表设备。任务会接管所有网络下行，请先用一台表验证。</li>
      <li>保留 MQTT、证书、串口及上下行主题。关闭自动轮询、其他任务、数据流模板和通用远程控制命令。</li>
      <li>「定位」开启基站定位自动更新，关闭独立位置上报。将任务全文粘贴到「任务」，只启用这一项，保存并同步。</li>
      <li>设备重新连接后，核对仪器详情里的状态时间，并查询流量。若读表中断，恢复备份的分组参数。</li>
    </ol></>}
    <div className="instrument-actions">
      <button type="button" onClick={()=>deliver(true)}><Download size={16}/>{water?"下载水位管理任务":rain?"下载雨量任务":"下载管理任务"}</button>
      <button type="button" onClick={()=>deliver(false)}>复制任务全文</button>
      <span role="status">{feedback}</span>
    </div>
  </details>;
}

export default function DtuManagement({ sensor }) {
  const path="/instruments/"+encodeURIComponent(sensor.id)+"/dtu";
  const data=useData(path,3000,true);
  return <Panel title={<><Radio size={18}/>设备状态与远程管理</>} extra={!sensor.water_management && <Link to={"/devices?tab=groups&group="+(sensor.rain?"rain":"flow")}>管理任务 →</Link>}>
    {sensor.water_management && <TaskDownload water/>}
    <State state={data}>{current=><Controls current={current} path={path} sensor={sensor} reload={data.reload}/>}</State>
  </Panel>;
}

function Controls({ current, path, sensor, reload }) {
  const {report:r,fresh,threshold,commands,map,connected,plan}=current;
  const rain=!!sensor.rain;
  const managed=r?.version===(rain?"fw-rain-2":sensor.water_management?"fw-water-1":"fw-dtu-1");
  const minutesNow=rain ? plan?.minutes ?? 0 : r?.restart_minutes;
  const [confirm,setConfirm]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [period,setPeriod]=useState(null);
  const pending=commands.some(c=>["sent","accepted"].includes(c.state));
  const unavailable=!connected || !managed || (!fresh && !rain && !sensor.water_management) || pending || busy;
  const locked=unavailable || !fresh || !r?.reboot_capable;
  const canDisable=rain && plan && !busy && !pending;
  async function send(endpoint,body) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result=await post(path+"/"+endpoint,body);
      setConfirm(null); setPeriod(null);
      setNotice(endpoint==="threshold" ? "告警设置已保存，从下一条状态开始判断。" : result.saved ? "已更新服务器重启计划，当前设备未重启。" : "操作已提交，请查看下方设备回执。");
      reload();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function planAction(action, minutes) {
    setConfirm({action,minutes,boot:r?.boot,confirm:sensor.id}); setError(""); setNotice("");
  }
  return <div className="dtu-body">
    <div className="instrument-actions">
      <strong>{fresh?"状态已更新":r?"状态已过期":"等待管理任务上报"}</strong>
      <span>最近通信 {fmt(sensor.gateway?.last_contact)}</span>
      <button disabled={unavailable} onClick={()=>send("command",{action:"refresh",confirm:sensor.id,boot:r.boot})}>
        <RefreshCw size={15}/>查询设备状态</button>
    </div>
    {r ? <>
      <dl className="dtu-grid">
        {[
          ["模块电压 VBATT",volts(r.module_mv)],...(rain ? [["设备内置重启间隔",interval(r.restart_minutes)]] : [["外接电压 AIV",volts(r.input_mv)]]),
          ["4G 信号 CSQ",r.csq==null?"—":r.csq+" / 31"],["连续运行",duration(r.uptime_ms)],
          [rain?"服务器重启计划":"自动重启",interval(minutesNow)],["固件",r.firmware || "—"],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="instrument-actions"><MapPin size={16}/><strong>基站定位</strong>
        {map ? <>
          <span>{r.longitude}, {r.latitude} · WGS84</span>
          <a href={markerUrl({lng:map.longitude,lat:map.latitude,name:sensor.name})} target="_blank" rel="noreferrer">在高德地图查看 ↗</a>
          <span>缓存位置，定位时间未知，仅供参考</span>
        </> : <span>暂无有效坐标</span>}
      </div>
      <p className="note">状态采集 {fmt(r.observed_at)} · 接收 {fmt(r.received_at)} · <Link to={"/diagnostics?raw_id="+r.raw_id}>原始状态 #{r.raw_id}</Link></p>
      {!managed ? <p className="note">当前任务仅采集读数，请同步新版管理任务后再操作。</p> : !r.reboot_capable && <p className="note">设备尚未确认重启能力，暂不可重启。</p>}
    </> : <p className="note">仪器采集与设备管理分开运行。同步银尔达管理任务后，将显示电压、信号、运行时长和基站位置。</p>}
    {!connected && <p className="error">服务器尚未连接 MQTT，不能发送管理指令。</p>}
    {!rain && <details className="more-info">
      <summary>低电压告警 · {threshold ? sources[threshold.channel]+" 低于 "+volts(threshold.minimum_mv) : "未设置"}</summary>
      <p className="note">VBATT 是模块内部电压，AIV 取决于外部接线。ADC 2 / 3 原始读数为 {r?.adc2 ?? "—"} / {r?.adc3 ?? "—"}，仅在已核实对应通道为供电电压且单位为 mV 时选择。</p>
      <form className="filters" key={JSON.stringify(threshold)} onSubmit={e=>{
        e.preventDefault();
        const f=new FormData(e.currentTarget);
        send("threshold",{channel:f.get("channel"),minimum_mv:Math.round(Number(f.get("threshold"))*1000)});
      }}>
        <label>电压来源<select name="channel" defaultValue={threshold?.channel ?? "module_mv"}>
          {Object.entries(sources).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select></label>
        <label>低压阈值（V）<input name="threshold" type="number" required min="0.001" step="0.001" max="36" defaultValue={threshold ? threshold.minimum_mv/1000 : ""}/></label>
        <button disabled={busy}>保存低压告警</button>
        {threshold && <button type="button" disabled={busy} onClick={()=>send("threshold",{channel:threshold.channel,minimum_mv:null})}>关闭低压告警</button>}
      </form>
    </details>}
    <details className="more-info">
      <summary>重启与自动重启设置</summary>
      <p className="note">仅作用于 {sensor.name} 的 DTU。重启会短暂中断通信。{rain
        ? "每次重启前先读取并保存累计雨量，失败就跳过。重启可能使仪表归零，期间的降雨可能缺失。服务器计划与设备内置重启独立。"
        : "更改自动重启间隔会保存设备参数并立即重启。"}</p>
      {rain && plan && <p>下次计划 {fmt(plan.due_at)} {plan.last_attempt && " · 上次 "+fmt(plan.last_attempt)+" "+plan.outcome}</p>}
      {canDisable && <button type="button" onClick={()=>planAction("interval",0)}>关闭服务器重启计划</button>}
      <form className="filters" onSubmit={e=>{
        e.preventDefault();
        const minutes=Number(period ?? minutesNow);
        if (minutes!==0 && minutes<60) { setError("请填 0 或 60 至 65535 的整数分钟"); return; }
        planAction("interval",minutes);
      }}>
        <label>自动重启间隔（分钟，0 关闭）
          <input min="0" max="65535" required type="number" step="1" value={period ?? minutesNow ?? ""}
            disabled={locked || !!confirm} onChange={e=>setPeriod(e.target.value)}/>
        </label>
        <button disabled={locked || !!confirm || minutesNow==null}>设置自动重启</button>
        <button type="button" className="dtu-danger" disabled={locked || !!confirm} onClick={()=>planAction("restart")}><RotateCcw size={15}/>立即重启</button>
      </form>
      {confirm && <div className="flow-confirm">
        <strong>{rain && confirm.action==="interval"?"确认修改重启计划":"确认重启"} {sensor.name}（IMEI 尾号 {sensor.gateway_id.slice(-4)}）？</strong>
        <p>{rain && confirm.action==="interval" ? "服务器计划将设为"+interval(confirm.minutes)+"，保存时不会重启。" :
          confirm.action==="interval" ? "自动重启将设为"+interval(confirm.minutes)+"，保存后立即重启。" :
          rain ? "会先保存一条新雨量读数。若读表失败或启动编号变化，将取消重启。" : "操作后需等待设备重新上线。"}</p>
        <button disabled={confirm.action==="interval" && confirm.minutes===0 && rain ? !canDisable : locked || confirm.boot!==r?.boot} className="dtu-danger" onClick={()=>send("command",confirm)}>{rain && confirm.action==="interval"?"确认保存计划":"确认重启这台设备"}</button>{" "}
        <button disabled={busy} onClick={()=>setConfirm(null)}>取消</button>
      </div>}
    </details>
    {busy && rain && confirm?.action==="restart" && <p role="status">正在读取并保存重启前的累计雨量…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="note">{notice}</p>}
    {commands.map(c=><div className="dtu-event" key={c.id}>
      <span>{fmt(c.sent_at)} · {c.automatic===1 && "计划 · "}{actions[c.action]} {c.minutes!=null && interval(c.minutes)}</span>
      <strong>{c.state==="confirmed" && c.action!=="refresh" ? "已确认重新上线" : states[c.state]}</strong>
      {c.snapshot_raw_id && <Link to={"/diagnostics?raw_id="+c.snapshot_raw_id}>重启前读数 #{c.snapshot_raw_id}</Link>}
      {c.raw_id && <Link to={"/diagnostics?raw_id="+c.raw_id}>查看回执</Link>}
    </div>)}
  </div>;
}
