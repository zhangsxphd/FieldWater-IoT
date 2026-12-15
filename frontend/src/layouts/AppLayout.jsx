import React, { useEffect, useState } from "react";
import { NavLink, Link, useLocation } from "react-router-dom";
import {
  Activity, Bell, ChartNoAxesColumn, Database, FlaskConical, House, Leaf, LogOut,
  PanelLeftClose, PanelLeftOpen, Server, Settings, UserRound, Wrench,
} from "lucide-react";
import { post } from "../shared.jsx";
import { useScope, ScopeBar } from "./Scope.jsx";

const navigation = [
  ["/", "首页总览", House, "首页"],
  ["/devices", "设备管理", Server, "设备"],
  ["/research", "试验管理", FlaskConical, "试验"],
  ["/monitor", "监测分析", ChartNoAxesColumn, "监测"],
  ["/alarms", "告警管理", Bell, "告警"],
  ["/history", "数据中心", Database, "数据"],
  ["/settings", "系统设置", Settings, "设置"],
  ["/diagnostics", "接收诊断", Activity, "诊断"],
];
const pageNames = { "/analysis": "数据分析", "/history":"历史数据", "/monitor":"实时监测" };

async function signOut() {
  try { await post("/logout", {}); }
  finally { window.location.replace("/"); }
}

export default function AppLayout({ mode, children }) {
  const { pathname, search } = useLocation();
  const scope = useScope();
  const [compact, toggle] = useState(false);
  const demo = mode === "demo";
  const title = pageNames[pathname] || navigation.find(([url]) => url === pathname)?.[1];
  const group = pathname === "/devices" && new URLSearchParams(search).get("tab") === "groups";
  const global = group || ["/diagnostics","/settings"].includes(pathname);
  const detail = !title;
  useEffect(() => {
    document.title = demo ? "田水智联 · 演示模式" : "田水智联 FieldWater IoT";
  }, [demo]);
  return <div className="workspace" data-compact={compact}>
    <aside className="rail">
      <Link to={scope.home} className="wordmark" aria-label="田水智联">
        <Leaf size={32} /><span>田水智联<small>FieldWater IoT</small></span>
      </Link>
      <nav aria-label="主导航">
        {navigation.map(([url, name, Icon, short]) => <React.Fragment key={url}>
          {url === "/diagnostics" && <div className="maintenance"><Wrench size={16} /><span>高级维护</span></div>}
          <NavLink to={url === "/" ? scope.home : scope.to(url)} end={url === "/"} title={name}
            aria-label={url === "/" ? "数据总览" : name}
            className={({isActive}) => (isActive || (pathname === "/analysis" && url === "/monitor")) ? "active" : ""}>
            <Icon size={19} /><span>{name}</span><small>{short}</small>
          </NavLink>
        </React.Fragment>)}
      </nav>
    </aside>
    <header className="top workspace-tools">
      <button className="rail-toggle" aria-label={compact ? "展开导航" : "收起导航"} onClick={() => toggle(!compact)}>
        {compact ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
      </button>
      <Link to={scope.home} className="mobile-brand"><Leaf size={19} />田水智联</Link>
      {global || detail ? <span className="workspace-area">{global ? "全平台" : pathname.startsWith("/research/map/") ? "田块图编辑" : "仪器档案"}</span> : <ScopeBar />}
      <div className="account">
        {demo && <><span className="demo-badge">演示模式</span><a href="http://127.0.0.1:5181/">返回正式平台 ↗</a></>}
        <Link to={scope.to("/alarms?status=open")} title="待处理告警" aria-label="查看待处理告警"><Bell size={19} /></Link>
        {mode === "hosted" ? <>
          <span className="operator"><UserRound size={17} />管理员</span>
          <button title="退出登录" aria-label="退出登录" onClick={signOut}><LogOut size={17} /><span>退出登录</span></button>
        </> : !demo && <Link to="/settings">本地环境</Link>}
      </div>
    </header>
    <main className="workspace-main">
      {title && pathname !== "/" && <h1 className="sr-only">{title}</h1>}
      <React.Fragment key={scope.search}>{children}</React.Fragment>
    </main>
  </div>;
}
