import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
export default function MapDialog({ kind, mode, count, onClose, apply }) {
  const ref = useRef(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  const metric = mode === "metric",
    u = metric ? "米" : "格",
    array = kind === "array";
  function submit(e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    for (const k in data) if (k !== "prefix") data[k] = Number(data[k]);
    if (array && data.rows * data.cols + count > 200)
      return setError("图元总数最多 200 个，请减少行列数。");
    const issue = apply(data);
    if (issue) setError(issue);
    else onClose();
  }
  return (
    <dialog
      className="fm-modal"
      ref={ref}
      aria-label={array ? "批量阵列" : "绘图比例"}
      onCancel={onClose}
    >
      <form onSubmit={submit}>
        <div className="fm-row">
          <h2>{array ? "批量阵列" : metric ? "切换为自由示意" : "设置实地比例"}</h2>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </div>
        {array ? (
          <>
            <p>按行连续编号。新阵列排在已有图形下方，保存时为每块田新建小区。</p>
            <div className="fm-pair">
              <label>
                行数
                <input name="rows" type="number" min="1" max="200" required defaultValue="3" />
              </label>
              <label>
                列数
                <input name="cols" type="number" min="1" max="200" required defaultValue="4" />
              </label>
              <label>
                宽（{u}）
                <input
                  name="w"
                  type="number"
                  min="0.01"
                  max="10000"
                  step="0.01"
                  required
                  defaultValue="5"
                />
              </label>
              <label>
                长（{u}）
                <input
                  name="h"
                  type="number"
                  min="0.01"
                  max="10000"
                  step="0.01"
                  required
                  defaultValue="8"
                />
              </label>
              <label>
                间距（{u}）
                <input
                  name="gap"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.01"
                  required
                  defaultValue="0.5"
                />
              </label>
              <label>
                编号前缀
                <input name="prefix" maxLength="12" required pattern=".*\S.*" defaultValue="A" />
              </label>
            </div>
          </>
        ) : metric ? (
          <p>所有图形位置与大小保持不变，1 米转换为 1 格。示意模式下不显示实际面积。</p>
        ) : (
          <>
            <p>请输入已知比例。所有田块、设施和仪器同步转换，保留两位小数。结果仅代表输入尺寸。</p>
            <label>
              每格对应的米数
              <input
                name="factor"
                type="number"
                step="0.01"
                min="0.01"
                max="10000"
                defaultValue="1"
                required
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="fm-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary">{array ? "生成田块" : "确认转换"}</button>
        </div>
      </form>
    </dialog>
  );
}
