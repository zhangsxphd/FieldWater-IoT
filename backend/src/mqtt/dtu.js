import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { recordAudit } from "../audit.js";
import { fail } from "../validation.js";
import { wgs84ToGcj02 } from "../coordinates.js";
import { rainParser } from "../modules/protocols/rain-gauge/index.js";
import { rainfall } from "../rainfall.js";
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
function invalid(d,id,time) {
  if (d?.version !== "fw-dtu-1" || d.imei !== id || Object.keys(d).some(k=>!allowed.includes(k)) ||
      !positive(d.boot) || !positive(d.seq) || typeof d.reboot_capable !== "boolean") return "任务版本、设备或字段不匹配";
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
export function receiveHealth(db,packet,id,binding,time) {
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
    const error=invalid(d,id,time);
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
      .run(id,at,JSON.stringify({raw_id:rawId,source:"fw-dtu-1"}));
    correlate(db,id,d,at,rawId);
  })();
  return true;
}

function member(db,sid,allowRain=true) {
  const row=db.prepare(`SELECT e.gateway_id FROM mqtt_enrollments e JOIN gateways g ON g.id=e.gateway_id
    JOIN sensors s ON s.id=e.sensor_id AND s.gateway_id=g.id JOIN protocol_profiles p
      ON p.id=(SELECT MAX(id) FROM protocol_profiles WHERE sensor_id=s.id)
    WHERE s.id=? AND e.state IN ('issued','existing') AND g.transport='MQTT'
      AND ((e.group_code='flow' AND s.type='electromagnetic_flow' AND p.version='flow-01' AND p.parser_version=?)
        OR (?=1 AND e.group_code='rain' AND s.type='rainfall' AND p.version='rain-01' AND p.parser_version=?))
      AND (SELECT COUNT(*) FROM sensors WHERE gateway_id=g.id)=1`).get(sid,flowParser,Number(allowRain),rainParser);
  if (!row || !/^\d{15}$/.test(row.gateway_id)) fail("仪器未接入对应单表总组",409);
  return row.gateway_id;
}
export function health(db,gid,now) {
  const report=latest(db,gid);
  const windowMs=report?.version==="FWR1" ? Math.max(90000,report.interval_minutes*60000+60000) : 90000;
  const fresh=Boolean(report && now-Date.parse(report.received_at)<windowMs &&
    Math.abs(now-Date.parse(report.observed_at))<windowMs+10000);
  const threshold=db.prepare("SELECT channel,minimum_mv FROM dtu_thresholds WHERE gateway_id=?").get(gid);
  const map=report?.longitude ? wgs84ToGcj02(report.longitude,report.latitude) : null;
  const low = report?.version==="FWR1" && Boolean(db.prepare(
    "SELECT 1 FROM alarms WHERE gateway_id=? AND kind='low_voltage' AND resolved_at IS NULL").get(gid));
  return {report, fresh, threshold, map, ...(report?.version==="FWR1" && { low })};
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
  app.get("/api/mqtt/groups/flow/task",async (req,reply)=>{
    const file=new URL("../../../hardware/yinerda/fieldwater-flow-management.lua",import.meta.url);
    return reply.type("text/plain; charset=utf-8").header("Cache-Control","no-store")
      .header("Content-Disposition",'attachment; filename="fieldwater-flow-management.lua"')
      .send(readFileSync(file,"utf8"));
  });
  app.get("/api/mqtt/groups/rain/task",async (req,reply)=>{
    const file=new URL("../../../hardware/yinerda/fieldwater-rain.lua",import.meta.url);
    return reply.type("text/plain; charset=utf-8").header("Cache-Control","no-store")
      .header("Content-Disposition",'attachment; filename="fieldwater-rain.lua"')
      .send(readFileSync(file,"utf8"));
  });
  app.get("/api/instruments/:id/rainfall",async(req,reply)=>{
    reply.header("Cache-Control","no-store");
    const gid=member(db,req.params.id);
    return rainfall(db,req.params.id,gid,req.query,now());
  });
  const route="/api/instruments/:id/dtu";
  const check=(req,allowRain=true)=>{
    if (req.headers.origin!==origin) fail("请在本站登录后操作",403);
    return member(db,req.params.id,allowRain);
  };
  app.get(route,async(req,reply)=>{
    reply.header("Cache-Control","no-store");
    const gid=member(db,req.params.id);
    const commands=db.prepare("SELECT * FROM dtu_commands WHERE gateway_id=? ORDER BY sent_at DESC,rowid DESC LIMIT 5").all(gid);
    return {...health(db,gid,now()),commands,connected:app.mqtt?.status==="subscribed"};
  });
  app.post(route+"/threshold",async req=>{
    const gid=check(req), b=req.body;
    return saveThreshold(db,gid,b);
  });
  app.post(route+"/command",async(req,reply)=>{
    const gid=check(req,false), b=req.body, time=now(), at=stamp(time);
    if (!["refresh","restart","interval"].includes(b?.action) || b.confirm!==req.params.id ||
      Object.keys(b).some(k=>!["action","confirm","minutes","boot"].includes(k)) ||
      (b.action==="interval" ? !Number.isInteger(b.minutes) || (b.minutes!==0 && (b.minutes<60 || b.minutes>65535)) :
        b.minutes!==undefined)) fail("请确认目标仪器和操作参数");
    const {report,fresh}=health(db,gid,time);
    if (!fresh || b.boot!==report.boot || Math.abs(time-Date.parse(report.observed_at))>90000 ||
      (b.action!=="refresh" && !report.reboot_capable)) fail("需先收到当前设备的管理任务状态",409);
    if (!app.dtuSend || app.mqtt?.status!=="subscribed") fail("管理通道暂不可用",409);
    expireCommands(db,time);
    if (db.prepare(openSql+" AND gateway_id=?").get(gid)) fail("上一条操作还在等待回复",409);
    if (b.action!=="refresh" && db.prepare("SELECT 1 FROM dtu_commands WHERE gateway_id=? AND action!='refresh' AND sent_at>?").get(gid,stamp(time-180000)))
      fail("请在上次重启操作 3 分钟后再试",409);
    const cmd={id:randomUUID(),action:b.action,imei:gid,boot:b.boot,minutes:b.minutes,expires:Math.floor(time/1000)+30};
    db.transaction(()=>{
      db.prepare(`INSERT INTO dtu_commands(id,gateway_id,sensor_id,action,minutes,boot,sent_at,deadline,state)
        VALUES (?,?,?,?,?,?,?,?,'sent')`).run(cmd.id,gid,b.confirm,b.action,b.minutes??null,b.boot,at,stamp(time+(b.action==="refresh"?30000:150000)));
      recordAudit(db,{action:"create",entityType:"dtu_command",entityId:cmd.id,after:cmd,source:"DTU management",actor:"field_admin",occurredAt:at});
    }).immediate();
    let sent=false;
    try { sent=app.dtuSend(gid,Buffer.from(prefix+JSON.stringify(cmd))); }
    finally {
      if (!sent) update(db,{...cmd,state:"sent"},"failed",at);
    }
    if (!sent) fail("正在读表或连接中断，未发送操作，请稍后重试",409);
    return reply.code(202).send({id:cmd.id,state:"sent"});
  });
}
