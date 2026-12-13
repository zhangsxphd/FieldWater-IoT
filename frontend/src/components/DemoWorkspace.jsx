import React, { useState } from "react";
import { Link } from "react-router-dom";
import { State, fmt, post, query, useData } from "../shared.jsx";

export const demoLevelScope = query({ sensor_id: "demo-level", measurement_code: "田面水位", unit: "cm", time_basis: "measured_at" });

export function DemoRainExercise({ onSample }) {
  const state = useData("/demo/scenario");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function addSample(quality) {
    setBusy(true);
    setError("");
    try {
      await post("/demo/rain-sample", { quality });
      state.reload();
      onSample();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="demo-exercise" aria-label="雨量告警演练">
      <State state={state}>{sample => (
        <>
          <div>
            <h2>雨量告警演练</h2>
            <small>场景时间 {fmt(sample.sample_at)} · <Link to={"/diagnostics?raw_id=" + sample.raw_id}>最近样本 #{sample.raw_id}</Link></small>
          </div>
          <button type="button" disabled={busy} onClick={() => addSample(sample.quality === "invalid" ? "valid" : "invalid")}>
            {sample.quality === "invalid" ? "补入有效雨量样本" : "再次演练异常"}
          </button>
        </>
      )}</State>
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}
