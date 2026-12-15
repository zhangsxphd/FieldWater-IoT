import { trustedMeasurement, parseIsoTime } from "./quality.js";
import { listInstallations } from "./research.js";
import { fail } from "./validation.js";
import { rainRequest } from "./modules/protocols/rain-gauge/index.js";

const local = ms => new Date(ms + 8*3600000).toISOString().slice(0,13);
const sum = () => ({ ticks:0, intervals:0, excluded:0, gaps:0 });
function total({ticks, ...row}) {
  return { ...row, mm: row.intervals ? ticks/10 : null };
}
function add(bucket, ticks, gap) {
  if (gap) bucket.gaps++;
  if (ticks == null) bucket.excluded++;
  else { bucket.ticks+=ticks; bucket.intervals++; }
}

// Integer tenths avoid accumulating floating point errors. A falling counter
// cannot distinguish a reset from wraparound. Never infer a modulus correction.
export function compareRain(a,b) {
  if (!a) return { ticks:null, reason:"首条基线" };
  const minutes=(Date.parse(b.at)-Date.parse(a.at))/60000;
  const delta=Math.round(b.value*10)-Math.round(a.value*10);
  const gap=minutes > (b.period || a.period || 5)+1 || b.seq!==a.seq+1;
  const flags=[];
  if (a.boot!==b.boot) flags.push("任务重启或断电");
  if (a.profile!==b.profile) flags.push("协议变更");
  if (delta<0) flags.push(a.value>=6500 ? "疑似溢出或清零" : "回退或清零");
  // Manual: maximum throughput 8 mm/min. Allow a prefilled bucket and timestamp rounding.
  if (minutes<=0 || delta>80*(minutes+1/60)+5) flags.push("时序或增幅异常");
  if (minutes*80>=65536) flags.push("长时间缺测，无法排除溢出");
  if (flags.length) return { ticks:null, reason:flags.join("、"), gap };
  return { ticks:delta, reason:gap?"采集中断，按累计差计入":null, gap };
}

export function rainfall(db,sid,gid,query,now) {
  if (!db.prepare("SELECT 1 FROM mqtt_enrollments WHERE sensor_id=? AND gateway_id=? AND group_code='rain'").get(sid,gid))
    fail("仅适用于雨量计总组",409);
  const hour=query.hour ?? local(now);
  const page=Number(query.page ?? 1);
  if (typeof hour!=="string" || !/^\d{4}-\d\d-\d\dT\d\d$/.test(hour) || !parseIsoTime(hour+":00:00+08:00") ||
      !Number.isSafeInteger(page) || page<1) fail("请选择有效的北京时间和页码");
  const start=query.start && parseIsoTime(query.start), end=query.end && parseIsoTime(query.end);
  if ((query.start || query.end) && (!start || !end || end<=start)) fail("请选择完整的统计时段");
  const installs=listInstallations(db,{sensor_id:sid}).reverse();
  const experiments=new Map();
  for (const i of installs) experiments.set(i.experiment_id,{id:i.experiment_id,name:i.experiment_name,...sum()});
  const buckets={hour:sum(),day:sum(),month:sum(),range:sum()};
  const rows=db.prepare(`SELECT m.raw_id,m.measured_at AS at,m.value,r.profile_id AS profile,d.boot,COALESCE(json_extract(d.data,'$.sample'),d.seq) AS seq,
      json_extract(d.data,'$.interval_minutes') AS period, json_extract(d.data,'$.module_mv') AS mv
    FROM telemetry_measurements m JOIN telemetry_raw r ON r.id=m.raw_id
    JOIN dtu_reports d ON d.raw_id=m.raw_id AND d.gateway_id=r.gateway_id AND d.observed_at=m.measured_at
    WHERE m.sensor_id=? AND r.gateway_id=? AND r.rain_request=? AND r.parse_status='parsed'
      AND m.measurement_code='rainfall' AND m.unit='mm' AND m.semantics='cumulative' AND m.time_quality='valid'
      AND m.quality_status='rain_total_dtu_time_v1' AND ${trustedMeasurement()} AND m.measured_at<=?
    ORDER BY m.measured_at DESC,m.raw_id DESC`);
  let b, first, latest, count=0, cursor=installs.length-1;
  const items=[], limit=12;
  function process(a) {
    const {ticks,reason,gap}=compareRain(a,b);
    const item={raw_id:b.raw_id,at:b.at,from:a?.at,previous_id:a?.raw_id,total:b.value,
      mm:ticks==null ? null : ticks/10,reason,mv:b.mv};
    latest ??= item;
    if ((!start || b.at>=start) && (!end || b.at<=end)) {
      if (count>=limit*(page-1) && items.length<limit) items.push(item);
      count++;
    }
    if (!a) return;
    if ((!start || a.at>=start) && (!end || b.at<=end)) add(buckets.range,ticks,gap);
    // A positive difference crossing a boundary cannot be split. Mark both
    // periods incomplete. An observation exactly on the hour closes the prior hour.
    const left=local(Date.parse(a.at)), right=local(Date.parse(b.at)-1);
    for (const [key,n] of [["hour",13],["day",10],["month",7]]) {
      const target=hour.slice(0,n);
      if (left.slice(0,n)<=target && target<=right.slice(0,n))
        add(buckets[key],left.slice(0,n)===right.slice(0,n) || ticks===0 ? ticks : null,gap);
    }
    while (cursor>=0 && installs[cursor].start_at>b.at) cursor--;
    const i=installs[cursor];
    if (i && (!i.end_at || b.at<i.end_at) && a.at>=i.start_at)
      add(experiments.get(i.experiment_id),ticks,gap);
  }
  for (const a of rows.iterate(sid,gid,rainRequest,new Date(now).toISOString())) {
    if (b) process(a);
    b=a;
  }
  if (b) { first={at:b.at,value:b.value,raw_id:b.raw_id}; process(null); }
  return { hour, first, latest, count, items, page, limit, experiments:[...experiments.values()].map(total),
    totals:Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,total(v)])) };
}
