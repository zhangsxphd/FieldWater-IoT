import { invalidStatus } from "./dtu.js";
import { getProfile } from "../profiles.js";
import { readRain } from "../modules/protocols/rain-gauge/index.js";

// FWR1 wraps, but does not change, the manufacturer's 0000H register.
// boot is the first synchronised reply time in this task instance.
export function captureRain(db, id, time, job, period) {
  let report, observed;
  return {
    readEnvelope(bytes) {
      if (bytes.length > 2048) throw Error("雨量任务报文过长");
      let d;
      try { d=JSON.parse(bytes.subarray(5).toString("utf8")); }
      catch { throw Error("雨量任务 JSON 无效"); }
      const managed=bytes.subarray(0,5).toString()==="FWR2:";
      if (!d || d.imei !== id || (!managed && Object.keys(d).some(k => !["imei","boot","seq","timestamp","hex","module_mv"].includes(k))) ||
          !Number.isSafeInteger(d.seq) || d.seq < 1 || !Number.isSafeInteger(d.boot) || d.boot < 1700000000 ||
          !Number.isSafeInteger(d.timestamp) || d.boot > d.timestamp ||
          typeof d.hex !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(d.hex))
        throw Error("雨量任务身份、帧或序号无效");
      if (Math.abs(d.timestamp * 1000 - time) > 10000) throw Error("DTU 时钟不同步或雨量回复过期");
      observed = new Date(d.timestamp * 1000).toISOString();
      report = { version:"FWR1", boot:d.boot, seq:d.seq, timestamp:d.timestamp, imei:id,
        interval_minutes:period / 60000, manual:job.onDemand };
      if (managed) {
        const {hex,sample,...status}=d;
        const reason=invalidStatus(status,id,time,"rain");
        if (reason || !Number.isSafeInteger(sample) || sample<1 || status.reply || status.completed)
          throw Error(reason || "雨量任务采样编号或状态字段错误");
        Object.assign(report,status,{sample});
      }
      if (Number.isInteger(d.module_mv) && d.module_mv >= 1000 && d.module_mv <= 6000)
        report.module_mv = d.module_mv;
      return { frame:Buffer.from(d.hex,"hex"), deviceTimestamp:observed, messageId:(managed?"FWR2:":"FWR1:")+d.boot+":"+d.seq };
    },
    parse(frame, rawId) {
      const previous = db.prepare("SELECT * FROM dtu_reports WHERE gateway_id=? ORDER BY raw_id DESC LIMIT 1").get(id);
      const lastSample=db.prepare(`SELECT observed_at,boot,json_extract(data,'$.sample') AS sample
        FROM dtu_reports WHERE gateway_id=? AND json_type(data,'$.manual') IS NOT NULL ORDER BY raw_id DESC LIMIT 1`).get(id);
      if (lastSample && (observed<=lastSample.observed_at ||
          (lastSample.boot===report.boot && report.sample!=null && report.sample<=lastSample.sample)))
        throw Error("雨量采样时间或序号倒退");
      if (previous && (observed < previous.observed_at || report.boot < previous.boot ||
        (report.boot === previous.boot && report.seq <= previous.seq)))
        throw Error("雨量任务时钟或序号倒退");
      db.prepare("INSERT INTO dtu_reports VALUES (?,?,?,?,?,?)")
        .run(rawId,id,observed,report.boot,report.seq,JSON.stringify(report));
      // VBATT is sampled by the DTU independently of the gauge's CRC.
      const reading = readRain(frame, job.request, getProfile(db, job.profile_id));
      return { ...reading, value_quality:"valid", quality_status:"rain_total_dtu_time_v1" };
    },
  };
}
