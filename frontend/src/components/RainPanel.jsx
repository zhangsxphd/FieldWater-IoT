import React, { useState } from "react";
import { BatteryMedium, CloudRain } from "lucide-react";
import { ScopeLink as Link } from "../layouts/Scope.jsx";
import { Panel, State, fmt, post, query, useData } from "../shared.jsx";
import "./dtu.css";

const group="/devices?tab=groups&group=rain";
const mm=v=>v==null?"—":v.toFixed(1)+" mm";
const volts=v=>v==null?"—":(v/1000).toFixed(3)+" V";
const at=v=>new Date(v).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false});

export function RainVoltage({rain}) {
  const {report,threshold,fresh,low}=rain.health;
  const period=rain.interval_minutes;
  return <>
    <span>{threshold?"直供电池":"模块 VBATT"} · {report ? (fresh?"":"上次 ")+volts(report.module_mv) : "待上报"}</span>
    {low && <span role="alert" className="dtu-danger"> 电池低压，请检查供电。
      <Link to={group}>{period && period<15?"考虑改为每 15 分钟采集":"查看采集间隔"} →</Link>
    </span>}
  </>;
}

function Battery({rain,path,reload}) {
  const {report,threshold}=rain.health;
  const [limit,setLimit]=useState(null);
  const [feedback,setFeedback]=useState("");
  const [busy,setBusy]=useState(false);
  async function save(minimum_mv) {
    setBusy(true);
    try {
      await post(path+"/dtu/threshold",{channel:"module_mv",minimum_mv});
      setLimit(null);
      setFeedback(minimum_mv?"预警已保存，从下一条电压读数开始判断。":"已关闭低压预警。");
      reload();
    } catch(e) { setFeedback(e.message); }
    finally { setBusy(false); }
  }
  return <Panel title={<><BatteryMedium size={18}/> 电池电压</>} extra={<Link to={group}>调整全组采集间隔 →</Link>}>
    <div className="dtu-body">
      <div className="instrument-actions">
        <strong><RainVoltage rain={rain}/></strong>
        <span>{threshold?"低于 "+volts(threshold.minimum_mv)+" 预警":"预警未启用"}</span>
        <span>{rain.interval_minutes?"每 "+rain.interval_minutes+" 分钟采集":"仅手动查询"}</span>
      </div>
      {report && <p className="note">DTU 采集 {fmt(report.observed_at)} · 服务器接收 {fmt(report.received_at)} · <Link to={"/diagnostics?raw_id="+report.raw_id}>原文 #{report.raw_id}</Link></p>}
      <p className="note">仅适用于标称 3.7 V 的锂电池直接供电。VBATT 反映模块端电压。低压时在站内提醒，不自动改频。3.50 V 是建议预警值，不能据此判断剩余电量或断电点。</p>
      <form className="filters" onSubmit={e=>{e.preventDefault();save(Math.round(Number(limit ?? threshold?.minimum_mv/1000)*1000));}}>
        <label>低压预警值（V）
          <input type="number" step="0.001" min="3" max="4.2" required
            value={limit ?? (threshold ? threshold.minimum_mv/1000 : "")} placeholder="3.50"
            onChange={e=>{setLimit(e.target.value);setFeedback("");}}/>
        </label>
        <button disabled={busy} className="primary">保存电压预警</button>
        {threshold && <button disabled={busy} type="button" onClick={()=>save(null)}>关闭低压预警</button>}
      </form>
      {feedback && <div role="status">{feedback}</div>}
    </div>
  </Panel>;
}

function Amount({name,data}) {
  return <div><dt>{name}</dt><dd>{mm(data.mm)}</dd>
    <small>{data.intervals} 段{data.excluded>0 && " · "+data.excluded+" 段未计"}{data.gaps>0 && " · "+data.gaps+" 段间断"}</small>
  </div>;
}

export default function RainPanel({sensor,reload}) {
  const path="/instruments/"+encodeURIComponent(sensor.id);
  const [filter,setFilter]=useState({});
  const [error,setError]=useState("");
  const state=useData(path+"/rainfall?"+query(filter),60000,true);
  function apply(e) {
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    const [start,end]=["start","end"].map(k=>f.get(k) && f.get(k)+":00+08:00");
    if ((start || end) && (!start || !end || start>=end)) return setError("请填写完整时段，结束须晚于开始。");
    setError("");
    setFilter({hour:f.get("date")+"T"+f.get("hour"),start,end});
  }
  return <>
    <Battery rain={sensor.rain} path={path} reload={reload}/>
    <Panel title={<><CloudRain size={18}/> 降雨量统计</>} extra={<button type="button" onClick={state.reload}>刷新统计</button>}>
      <State state={state}>{d=><div className="dtu-body">
        {d.first ? <>
          <dl className="dtu-grid">
            <div><dt>最新时段</dt><dd>{mm(d.latest.mm)}</dd><small>{d.latest.reason || at(d.latest.at)}</small></div>
            <Amount name={d.hour.slice(11)+" 时"} data={d.totals.hour}/>
            <Amount name={d.hour.slice(0,10)} data={d.totals.day}/>
            <Amount name={d.hour.slice(0,7)} data={d.totals.month}/>
            <Amount name={filter.start?"指定时段":"基线以来"} data={d.totals.range}/>
            {d.experiments.map(x=><Amount key={x.id} name={"试验 · "+x.name} data={x}/>)}
          </dl>
          <p className="note">起始表值 {mm(d.first.value)}（{at(d.first.at)}）只作基线。统计采用北京时间，仅汇总已知增量。跨界降雨无法拆分时标为未计，缺测不补零。试验量只含同次安装内的相邻读数。</p>
          {!d.experiments.length && <p className="note">尚无试验归属。<Link to="/research">登记安装履历 →</Link></p>}
          <details className="more-info" open={!!filter.hour}>
            <summary>选择日期、小时或指定时段</summary>
            <form className="filters" onSubmit={apply}>
              <label>日期<input name="date" required type="date" defaultValue={d.hour.slice(0,10)}/></label>
              <label>小时<select name="hour" defaultValue={d.hour.slice(11)}>
                {Array.from({length:24},(_,i)=><option key={i}>{String(i).padStart(2,"0")}</option>)}
              </select></label>
              <label>时段开始<input name="start" type="datetime-local" defaultValue={filter.start?.slice(0,16)}/></label>
              <label>时段结束<input name="end" type="datetime-local" defaultValue={filter.end?.slice(0,16)}/></label>
              <button className="primary">计算降雨量</button>
              <button type="button" onClick={()=>{setFilter({});setError("");}}>回到当前</button>
            </form>
            {error && <p role="alert">{error}</p>}
            <p className="note">日期和小时决定时、日、月汇总。起止时间单独筛选时段明细，时段合计只使用两端均在范围内的增量。</p>
          </details>
          <strong>采集明细 · {d.count} 条</strong>
          {d.items.map(x=><div key={x.raw_id} className="dtu-event">
            <Link to={"/diagnostics?raw_id="+x.raw_id}>{at(x.at)}</Link>
            <span>表值 {mm(x.total)}</span><strong>增量 {mm(x.mm)}</strong><span>{volts(x.mv)}</span>
            {x.reason && <span className="dtu-danger">{x.reason}</span>}
          </div>)}
          {d.count>d.limit && <div className="instrument-actions">
            <button disabled={d.page<=1} onClick={()=>setFilter({...filter,page:d.page-1})}>上一页</button>
            <span>{d.page} / {Math.ceil(d.count/d.limit)}</span>
            <button disabled={d.page*d.limit>=d.count} onClick={()=>setFilter({...filter,page:d.page+1})}>下一页</button>
          </div>}
        </> : <p className="note">等待雨量任务首次上报采集时间。第一条有效累计值只作基线，第二条起计算增量。无采集时间的联调读数不计入降雨量。</p>}
      </div>}</State>
    </Panel>
  </>;
}
