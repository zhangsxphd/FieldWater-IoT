import { displayName } from "../labels.js";
import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { State, useData, post } from "../shared.jsx";
import { useScope } from "../layouts/Scope.jsx";

export default function StartLayout({ experiment, selected, onClose }) {
  const dialog = useRef(null);
  const { filters, catalog } = useScope();
  const experiments = useData("/experiments?" + new URLSearchParams(filters));
  const navigate = useNavigate();
  const [choice, choose] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const id = choice ?? experiment ?? experiments.data?.[0]?.id ?? "";
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);

  async function start(e) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    report("");
    try {
      const target =
        id ||
        (
          await post("/experiments", {
            id: form.get("id"),
            name: form.get("name"),
            site_id: filters.site_id,
          })
        ).id;
      if (!id) catalog.reload();
      navigate("/research/map/" + encodeURIComponent(target), {
        state: { layout: form.get("layout"), selected },
      });
    } catch (e) {
      report(e.message);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="site-dialog"
      aria-label="编辑田块图"
      onCancel={(e) => (busy ? e.preventDefault() : onClose())}
    >
      <form onSubmit={start}>
        <header>
          <h2>编辑田块图</h2>
          <button type="button" disabled={busy} aria-label="关闭" onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <State state={experiments}>
          {(items) => (
            <>
              {items.length > 0 && (
                <label>
                  所属试验
                  <select value={id} onChange={(e) => choose(e.target.value)}>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {displayName(item)}
                      </option>
                    ))}
                    <option value="">新建试验</option>
                  </select>
                </label>
              )}
              {!id && (
                <>
                  <label>
                    试验编号
                    <input
                      name="id"
                      required
                      maxLength={100}
                      pattern="[A-Za-z0-9][A-Za-z0-9_.\-]*"
                      title="字母或数字开头，可含点、下划线和连字符"
                    />
                  </label>
                  <label>
                    试验名称
                    <input name="name" required maxLength={200} />
                  </label>
                </>
              )}
              <label>
                初始布局
                <select name="layout">
                  <option value="template">使用当前模板（2 排 × 5 块）</option>
                  <option value="empty">空白画布</option>
                </select>
              </label>
              <p>保存田块图后才会建立小区。已有田块图会直接打开。</p>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <footer>
                <button type="button" disabled={busy} onClick={onClose}>
                  取消
                </button>
                <button className="primary" disabled={busy}>
                  {id ? "开始编辑" : "新建试验并编辑"}
                </button>
              </footer>
            </>
          )}
        </State>
      </form>
    </dialog>
  );
}
