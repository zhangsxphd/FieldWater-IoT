import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { recordAudit } from "../audit.js";
import { fail } from "../validation.js";
import { wgs84ToGcj02 } from "../coordinates.js";
import { rainParser } from "../modules/protocols/rain-gauge/index.js";
import { compareRain, rainfall } from "../rainfall.js";
import { flowParser } from "../modules/protocols/flow.js";

const prefix = "FW1:";
const bounds = { module_mv: [1,6000], input_mv: [0,36000], adc2: [0,65535], adc3: [0,65535],
  csq: [0,31], uptime_ms: [0,Number.MAX_SAFE_INTEGER], restart_minutes: [0,65536] };
const positive = n => Number.isSafeInteger(n) && n > 0;
const stamp = n => new Date(n).toISOString();
const allowed = ["imei","version","boot","seq","timestamp","reboot_capable","firmware","longitude","latitude",
  "reply","result","completed", ...Object.keys(bounds)];
const channels = ["module_mv","input_mv","adc2","adc3"];
const identifier = v => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);
const versions = { flow:"fw-dtu-1", rain:"fw-rain-2", water:"fw-water-1" };
export function invalidStatus(d,id,time,group) {
  if (d?.version !== versions[group] || d.imei !== id || Object.keys(d).some(k=>!allowed.includes(k)) ||
      !positive(d.boot) || !positive(d.seq) || typeof d.reboot_capable !== "boolean") return "任务版本、设备或字段不匹配";
  if (group==="rain" && d.module_mv!==undefined && d.module_mv<1000) return "无效 VBATT";
  if (group!=="flow" && (d.boot<1700000000 || d.boot>d.timestamp || (d.reboot_capable && !Number.isSafeInteger(d.uptime_ms))))
    return "无效启动信息";
  if (!positive(d.timestamp) || Math.abs(time - d.timestamp*1000) > 75000) return "设备时钟未同步或状态已过期";
  for (const [key,[min,max]] of Object.entries(bounds))
    if (key in d && (!Number.isSafeInteger(d[key]) || d[key]<min || d[key]>max)) return "状态数值异常 "+key;
  if (("longitude" in d || "latitude" in d) && !(Number.isFinite(d.longitude) && Number.isFinite(d.latitude) &&
      d.longitude && d.latitude && Math.abs(d.longitude)<=180 && Math.abs(d.latitude)<=85)) return "无效基站坐标";
  if ("firmware" in d && (typeof d.firmware !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(d.firmware))) return "固件标识无效";
  if (("reply" in d || "result" in d) && (!identifier(d.reply) || !["accepted","failed","ok"].includes(d.result))) return "回执无效";
  if ("completed" in d && !identifier(d.completed)) return "启动回执无效";
}

function latest(db,gid) {
  const row=db.prepare(`SELECT d.*,r.received_at FROM dtu_reports d JOIN telemetry_raw r ON r.id=d.raw_id
    WHERE d.gateway_id=? ORDER BY d.raw_id DESC LIMIT 1`).get(gid);
  return row && { ...JSON.parse(row.data), raw_id:row.raw_id, received_at:row.received_at, observed_at:row.observed_at };
}
function update(db,cmd,state,at,rawId=null) {
  db.prepare("UPDATE dtu_commands SET state=?,raw_id=COALESCE(?,raw_id),finished_at=? WHERE id=?")
    .run(state,rawId,state==="accepted" ? null : at,cmd.id);
  recordAudit(db,{action:"update",entityType:"dtu_command",entityId:cmd.id,before:{state:cmd.state},
    after:{state,raw_id:rawId},source:"MQTT / DTU",occurredAt:at,actor:"system"});
}
const openSql = "SELECT * FROM dtu_commands WHERE state IN ('sent','accepted')";
export function expireCommands(db,now) {
  const at=stamp(now);
  for (const row of db.prepare(openSql+" AND deadline<=?").all(at))
    update(db,row,"timeout",at);
}

function correlate(db,id,d,at,rawId) {
  const cmd=db.prepare(openSql+" AND gateway_id=? AND deadline>?").get(id,at);
  if (!cmd) return;
  if (d.boot===cmd.boot && d.reply===cmd.id) {
    if (d.result==="failed") update(db,cmd,"failed",at,rawId);
    else if (cmd.action==="refresh" && d.result==="ok") update(db,cmd,"confirmed",at,rawId);
    else if (cmd.action!=="refresh" && d.result==="accepted" && cmd.state==="sent")
      update(db,cmd,"accepted",at,rawId);
  } else if (cmd.action!=="refresh" && d.completed===cmd.id && d.boot>cmd.boot &&
      d.uptime_ms<=120000 && d.uptime_ms<=Date.parse(at)-Date.parse(cmd.sent_at)+5000) {
    const ok=cmd.action==="restart" || d.restart_minutes===cmd.minutes;
    update(db,cmd,ok?"confirmed":"failed",at,rawId);
  }
}

// Management messages share the existing authenticated up topic, never the Modbus decoder.
// Keep gateway-only evidence separate from instrument freshness and measurements.
export function receiveHealth(db,packet,id,binding,time,group="flow") {
  if (packet.payload.subarray(0,4).toString()!==prefix) return false;
  const at=stamp(time);
  db.transaction(()=>{
    const rawId=db.prepare(`INSERT INTO telemetry_raw
      (gateway_id,raw_payload,received_at,transport,source,parse_status,communication_quality,protocol_quality,
       value_quality,time_quality,mqtt_topic,mqtt_qos,mqtt_retained)
      VALUES (?,?,?,'mqtt','mqtt','pending','unverified','not_checked','not_checked','missing',?,?,?)`)
      .run(id,packet.payload,at,packet.topic,packet.qos,Number(Boolean(packet.retain))).lastInsertRowid;
    function reject(reason,status="rejected") {
      db.prepare("UPDATE telemetry_raw SET parse_status=?,parse_error=? WHERE id=?").run(status,reason,rawId);
    }
    if (!binding || packet.qos!==1 || packet.retain || packet.dup || packet.payload.length>2048)
      return reject("设备未授权，或报文重复、保留、超长或 QoS 不符");
    let d;
    try { d=JSON.parse(packet.payload.subarray(4).toString("utf8")); }
    catch { return reject("设备状态 JSON 无效"); }
    const error=invalidStatus(d,id,time,group);
    if (error) return reject(error);
    const observed=stamp(d.timestamp*1000), previous=latest(db,id);
    const existing=db.prepare("SELECT data FROM dtu_reports WHERE gateway_id=? AND boot=? AND seq=?").get(id,d.boot,d.seq);
    if (existing) return reject("状态序号已使用", existing.data===JSON.stringify(d)?"duplicate":"conflict");
    if (previous && (observed < previous.observed_at || d.boot<previous.boot ||
        (d.boot===previous.boot && d.seq<=previous.seq))) return reject("状态时间或序号倒退");
    db.prepare(`UPDATE telemetry_raw SET parse_status='parsed',communication_quality='verified',
      protocol_quality='valid',time_quality='valid',device_timestamp=? WHERE id=?`).run(observed,rawId);
    db.prepare("INSERT INTO dtu_reports VALUES(?,?,?,?,?,?)").run(rawId,id,observed,d.boot,d.seq,JSON.stringify(d));
    db.prepare("INSERT INTO device_events(gateway_id,event_type,occurred_at,details) VALUES(?,'heartbeat',?,?)")
      .run(id,at,JSON.stringify({raw_id:rawId,source:d.version}));
    correlate(db,id,d,at,rawId);
  })();
  return true;
}

function member(db,sid) {
  const row=db.prepare(`SELECT e.gateway_id,COALESCE(e.group_code,'water') AS kind FROM mqtt_enrollments e JOIN gateways g ON g.id=e.gateway_id
    JOIN sensors s ON s.id=e.sensor_id AND s.gateway_id=g.id JOIN protocol_profiles p
      ON p.id=(SELECT MAX(id) FROM protocol_profiles WHERE sensor_id=s.id)
    WHERE s.id=? AND e.state IN ('issued','existing') AND g.transport='MQTT'
      AND ((e.group_code='flow' AND s.type='electromagnetic_flow' AND p.version='flow-01' AND p.parser_version=?)
        OR (e.group_code='rain' AND s.type='rainfall' AND p.version='rain-01' AND p.parser_version=?)
        OR (e.group_code IS NULL AND s.type='water_level' AND p.parser_version='water_mqtt_candidate'))
      AND (SELECT COUNT(*) FROM sensors WHERE gateway_id=g.id)=1`).get(sid,flowParser,rainParser);
  if (!row || !/^\d{15}$/.test(row.gateway_id)) fail("仪器未接入对应单表总组",409);
  return row;
}
export function health(db,gid,now) {
  const report=latest(db,gid);
  const rain=report?.version==="FWR1" || report?.version===versions.rain;
  const period=rain ? report.interval_minutes ?? db.prepare("SELECT interval_minutes*enabled FROM rain_group_settings").pluck().get() : 0;
  const windowMs=Math.max(90000,period*60000+60000);
  const fresh=Boolean(report && now-Date.parse(report.received_at)<windowMs &&
    Math.abs(now-Date.parse(report.observed_at))<windowMs+10000);
  const threshold=db.prepare("SELECT channel,minimum_mv FROM dtu_thresholds WHERE gateway_id=?").get(gid);
  const map=report?.longitude ? wgs84ToGcj02(report.longitude,report.latitude) : null;
  const low = rain && Boolean(db.prepare(
    "SELECT 1 FROM alarms WHERE gateway_id=? AND kind='low_voltage' AND resolved_at IS NULL").get(gid));
  return {report, fresh, threshold, map, ...(rain && { low })};
}

export function saveThreshold(db,gid,b) {
    const rain=db.prepare("SELECT 1 FROM mqtt_enrollments WHERE gateway_id=? AND group_code='rain'").get(gid);
    if (rain && (b?.channel!=="module_mv" || (b.minimum_mv!==null && (b.minimum_mv<3000 || b.minimum_mv>4200))))
      fail("雨量计直供电池仅支持 VBATT，预警范围 3.00 至 4.20 V");
    if (!b || !channels.includes(b.channel) || Object.keys(b).some(k=>!["channel","minimum_mv"].includes(k)) ||
        !(b.minimum_mv===null || (positive(b.minimum_mv) && b.minimum_mv<=
          (b.channel==="module_mv"?6000:36000)))) fail("请检查电压来源和告警阈值");
    return db.transaction(()=>{
      const before=db.prepare("SELECT * FROM dtu_thresholds WHERE gateway_id=?").get(gid);
      const active=db.prepare("SELECT 1 FROM alarms WHERE gateway_id=? AND kind='low_voltage' AND resolved_at IS NULL").get(gid);
      if (active && (before?.channel!==b.channel || b.minimum_mv===null))
        fail("请等待原电压通道有新的恢复读数后再关闭或切换",409);
      if (b.minimum_mv===null) db.prepare("DELETE FROM dtu_thresholds WHERE gateway_id=?").run(gid);
      else db.prepare("INSERT OR REPLACE INTO dtu_thresholds VALUES (?,?,?,?)").run(gid,b.channel,b.minimum_mv,latest(db,gid)?.raw_id||0);
      recordAudit(db,{action:"update",entityType:"dtu_threshold",entityId:gid,before,after:b,source:"DTU settings",actor:"field_admin"});
      return {saved:true};
    }).immediate();
}

export function registerManagement(app,db,origin,now) {
  for (const group of ["flow","rain","water"]) {
    app.get("/api/mqtt/groups/"+group+"/task",async (req,reply)=>{
      const name=group==="flow" ? "fieldwater-flow-management.lua" : "fieldwater-rain.lua";
      const file=new URL("../../../hardware/yinerda/"+name,import.meta.url);
      const source=readFileSync(file,"utf8");
      return reply.type("text/plain; charset=utf-8").header("Cache-Control","no-store")
        .header("Content-Disposition",'attachment; filename="'+(group==="water"?"fieldwater-water-management.lua":name)+'"')
        .send(group==="water"?source.replace("local rain=true","local rain=false"):source);
    });
  }
  app.get("/api/instruments/:id/rainfall",async(req,reply)=>{
    reply.header("Cache-Control","no-store");
    const {gateway_id:gid}=member(db,req.params.id);
    return rainfall(db,req.params.id,gid,req.query,now());
  });
  const route="/api/instruments/:id/dtu";
  const check=req=>{
    if (req.headers.origin!==origin) fail("请在本站登录后操作",403);
    return member(db,req.params.id);
  };
  app.get(route,async(req,reply)=>{
    reply.header("Cache-Control","no-store");
    const {gateway_id:gid,kind}=member(db,req.params.id);
    const commands=db.prepare("SELECT * FROM dtu_commands WHERE gateway_id=? ORDER BY sent_at DESC,rowid DESC LIMIT 5").all(gid);
    const plan=kind==="rain" ? db.prepare("SELECT * FROM rain_restart_plans WHERE gateway_id=?").get(gid) : undefined;
    return {...health(db,gid,now()),commands,plan,connected:app.mqtt?.status==="subscribed"};
  });
  app.post(route+"/threshold",async req=>{
    const {gateway_id:gid}=check(req), b=req.body;
    return saveThreshold(db,gid,b);
  });
  app.post(route+"/command",async(req,reply)=>{
    const target=check(req), b=req.body;
    const sid=req.params.id;
    if (!["refresh","restart","interval"].includes(b?.action) || b.confirm!==sid ||
      Object.keys(b).some(k=>!["action","confirm","minutes","boot"].includes(k)) ||
      (b.action==="interval" ? !Number.isInteger(b.minutes) || (b.minutes!==0 && (b.minutes<60 || b.minutes>65535)) :
        b.minutes!==undefined)) fail("请确认目标仪器和操作参数");
    if (target.kind==="rain" && b.action==="interval")
      return setPlan(db,target.gateway_id,sid,b,now());
    const response=await issueCommand(app,db,sid,target,b,now);
    return reply.code(202).send(response);
  });
}

// Existing water accounts must explicitly opt into the compatible profile and
// send their own management reports. Never interpret water JSON as a command.
export function waterMember(db,gid) {
  const row=db.prepare("SELECT sensor_id FROM mqtt_enrollments WHERE group_code IS NULL AND gateway_id=?").get(gid);
  if (!row) return null;
  try { return member(db,row.sensor_id).kind==="water" ? row : null; }
  catch (err) { if (err.statusCode!==409) throw err; return null; }
}

const planSql="SELECT * FROM rain_restart_plans WHERE gateway_id=?";
function setPlan(db,gid,sid,b,time) {
  return db.transaction(()=>{
    const before=db.prepare(planSql).get(gid);
    if (!b.minutes) db.prepare("DELETE FROM rain_restart_plans WHERE gateway_id=?").run(gid);
    else {
      const {fresh,report}=health(db,gid,time);
      if (!fresh || report.boot!==b.boot || report.version!==versions.rain || !report.reboot_capable)
        fail("请先同步并查询雨量管理任务",409);
      db.prepare("INSERT OR REPLACE INTO rain_restart_plans(gateway_id,sensor_id,minutes,due_at) VALUES (?,?,?,?)")
        .run(gid,sid,b.minutes,stamp(time+b.minutes*60000));
    }
    const plan=db.prepare(planSql).get(gid);
    recordAudit(db,{action:"update",entityType:"rain_restart_plan",entityId:gid,before,
      after:plan,source:"DTU management",actor:"field_admin",occurredAt:stamp(time)});
    return {saved:true,plan:plan??null};
  }).immediate();
}

// Do not trust a UI-provided reading or a cached preview. Only accept the fresh,
// committed measurement caused by this command, on the same task and boot.
function checkpoint(db,gid,sid,result,boot,firstRaw,start,time) {
  const samples=db.prepare(`SELECT r.id,r.profile_id profile,r.received_at,d.boot,d.seq,m.value,m.measured_at at,
    json_extract(d.data,'$.manual') manual,json_extract(d.data,'$.version') version
    FROM telemetry_raw r JOIN dtu_reports d ON d.raw_id=r.id AND d.gateway_id=r.gateway_id
    JOIN telemetry_measurements m ON m.raw_id=r.id AND m.sensor_id=r.sensor_id
    WHERE r.sensor_id=? AND r.gateway_id=? AND r.rain_request IS NOT NULL AND r.parse_status='parsed'
    AND m.measurement_code='rainfall' AND m.unit='mm' AND m.semantics='cumulative'
    AND m.quality_status='rain_total_dtu_time_v1' AND m.time_quality='valid' AND m.measured_at=d.observed_at
    AND m.value_quality='valid' AND m.communication_quality='verified' AND m.protocol_quality='valid'
    ORDER BY r.id DESC LIMIT 2`).all(sid,gid);
  const [last,prev]=samples;
  if (!last || last.id!==result?.raw_id || last.id<=firstRaw || last.version!==versions.rain ||
      last.boot!==boot || !last.manual || Date.parse(last.received_at)<start ||
      time-Date.parse(last.received_at)>8000 || time-start>40000 ||
      (prev && prev.boot===last.boot && compareRain(prev,last).ticks==null))
    fail("重启前未取得同次启动的有效累计雨量，未发送重启",409);
  return last;
}

const preparing=new Set();
async function issueCommand(app,db,sid,{gateway_id:gid,kind},b,now,plan=null) {
  const start=now(), rain=kind==="rain", restart=b.action!=="refresh";
  const {report,fresh}=health(db,gid,start);
  if (!report || report.version!==versions[kind] || b.boot!==report.boot ||
      (restart && (!fresh || !report.reboot_capable)) || (kind==="flow" && !fresh))
    fail("需先收到当前设备的管理任务状态",409);
  if (!app.dtuSend || app.mqtt?.status!=="subscribed") fail("管理通道暂不可用",409);
  expireCommands(db,start);
  if (preparing.has(gid) || db.prepare(openSql+" AND gateway_id=?").get(gid)) fail("上一条操作还在等待回复",409);
  if (restart && db.prepare("SELECT 1 FROM dtu_commands WHERE gateway_id=? AND action!='refresh' AND sent_at>?").get(gid,stamp(start-180000)))
    fail("请在上次重启操作 3 分钟后再试",409);
  preparing.add(gid);
  try {
    let saved;
    if (rain && restart) {
      if (!app.readRainNow) fail("读表服务不可用，未重启",409);
      const result=await app.readRainNow(sid);
      saved=checkpoint(db,gid,sid,result,b.boot,report.raw_id,start,now());
      const current=latest(db,gid);
      if (current.raw_id!==saved.id || !current.reboot_capable || member(db,sid).gateway_id!==gid ||
          (plan && db.prepare(planSql).get(gid)?.due_at!==plan.due_at) || app.mqtt?.status!=="subscribed")
        fail("设备状态、连接或重启计划已变化，未重启",409);
    }
    const time=now(),at=stamp(time);
    const cmd={id:randomUUID(),action:b.action,imei:gid,boot:b.boot,minutes:b.minutes,
      expires:Math.floor(time/1000)+(rain?12:30),snapshot:saved?.seq};
    db.transaction(()=>{
      db.prepare(`INSERT INTO dtu_commands(id,gateway_id,sensor_id,action,minutes,boot,sent_at,deadline,state,snapshot_raw_id,automatic)
        VALUES (?,?,?,?,?,?,?,?,'sent',?,?)`).run(cmd.id,gid,sid,b.action,b.minutes??null,b.boot,at,
        stamp(time+(restart?150000:30000)),saved?.id??null,Number(!!plan));
      recordAudit(db,{action:"create",entityType:"dtu_command",entityId:cmd.id,after:{...cmd,snapshot_raw_id:saved?.id},
        source:"DTU management",actor:plan?"system":"field_admin",occurredAt:at});
    }).immediate();
    let sent=false;
    try { sent=app.dtuSend(gid,Buffer.from(prefix+JSON.stringify(cmd)),kind); }
    finally { if (!sent) update(db,{...cmd,state:"sent"},"failed",at); }
    if (!sent) fail("正在读表或连接中断，未发送操作，请稍后重试",409);
    return {id:cmd.id,state:"sent",snapshot_raw_id:saved?.id};
  } finally { preparing.delete(gid); }
}

// Advance the schedule before awaiting network I/O. Never catch up missed
// reboots after a long outage, or retry a missed operation in a tight loop.
export async function runRainPlans(app,db,now=Date.now) {
  const time=now(), at=stamp(time);
  const plans=db.prepare("SELECT * FROM rain_restart_plans WHERE due_at<=?").all(at);
  await Promise.all(plans.map(async plan=>{
    const gid=plan.gateway_id,sid=plan.sensor_id,next=stamp(time+plan.minutes*60000);
    if (!db.prepare("UPDATE rain_restart_plans SET due_at=?,last_attempt=?,outcome='正在核实读数' WHERE gateway_id=? AND due_at=?")
      .run(next,at,gid,plan.due_at).changes) return;
    let outcome;
    try {
      const target=member(db,sid);
      if (time-Date.parse(plan.due_at)>60000 || target.kind!=="rain" || target.gateway_id!==gid)
        fail("计划过期或设备关联已变更",409);
      const body={action:"restart",boot:latest(db,gid)?.boot};
      const cmd=await issueCommand(app,db,sid,target,body,now,{...plan,due_at:next});
      outcome="已发送，见设备回执 · 原文 #"+cmd.snapshot_raw_id;
    } catch (error) {
      outcome=error.statusCode===409 ? "已跳过 · "+error.message : "计划执行异常，请核对设备状态";
    }
    db.prepare("UPDATE rain_restart_plans SET outcome=? WHERE gateway_id=? AND due_at=?").run(outcome,gid,next);
    recordAudit(db,{action:"attempt",entityType:"rain_restart_plan",entityId:gid,after:{outcome},
      source:"DTU scheduler",actor:"system",occurredAt:stamp(now())});
  }));
}
