import React, { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { ScopeLink } from "../layouts/Scope.jsx";

export function PageHeader({ title, children }) {
  return <div className="workspace-heading"><h1>{title}</h1>{children}</div>;
}
export function MetricCard({ icon: Icon, label, value, tone, hint, to, onClick }) {
  const content = <><span className={"kpi-icon " + tone}><Icon size={24} /></span>
    <span>{label}<strong>{value}</strong></span></>;
  return to ? <ScopeLink className="kpi" title={hint} to={to}>{content}</ScopeLink> :
    <button className="kpi" title={hint} onClick={onClick}>{content}</button>;
}
export function DetailDrawer({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className="detail-drawer" ref={ref} aria-label={title} onCancel={close}>
    <header><h2>{title}</h2><button onClick={close} aria-label="关闭详情"><X size={19}/></button></header>
    {children}
  </dialog>;
}
