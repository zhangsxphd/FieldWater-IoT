import React, { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Link } from "react-router-dom";

export function MetricCard({ icon: Icon, label, value, unit, tone, badge, hint, to, onClick }) {
  const content = (
    <>
      <span className={"kpi-icon " + tone}>
        <Icon size={24} />
      </span>
      <span>
        {label}
        <strong>
          {value}
          {unit && <small> {unit}</small>}
          {badge && <span className="metric-rate">{badge}</span>}
        </strong>
      </span>
    </>
  );
  return to ? (
    <Link className="kpi" title={hint} to={to}>
      {content}
    </Link>
  ) : !onClick ? (
    <div className="kpi">{content}</div>
  ) : (
    <button className="kpi" title={hint} onClick={onClick}>
      {content}
    </button>
  );
}
export function DetailDrawer({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog className="detail-drawer" ref={ref} aria-label={title} onCancel={close} onClick={event=>{
        if(event.target!==event.currentTarget) return;
        const r=event.currentTarget.getBoundingClientRect();
        if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)close();
      }}>
      <header>
        <h2>{title}</h2>
        <button onClick={close} aria-label="关闭详情">
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function FormDialog({ title, saving, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="equipment-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(event) => (saving ? event.preventDefault() : close())}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" aria-label="关闭" disabled={saving} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
