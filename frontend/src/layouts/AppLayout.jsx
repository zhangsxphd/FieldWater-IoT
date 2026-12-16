import { usePreferences } from "../preferences.js";
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import {
  Activity,
  Bell,
  ChartNoAxesColumn,
  ChartPie,
  Download,
  FlaskConical,
  House,
  Landmark,
  Leaf,
  LogOut,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  TrendingUp,
  UserRound,
  Wrench,
} from "lucide-react";
import { post } from "../shared.jsx";
import { useScope } from "./Scope.jsx";

const ToolSlot = React.createContext(null);

// Keep the actions with the page that owns its data, including during navigation.
export function PageTools({ children }) {
  const slot = React.useContext(ToolSlot);
  return slot && createPortal(children, slot);
}

export const monitorTabs = [
  ["/monitor", "实时监测", Activity],
  ["/history", "历史趋势", TrendingUp],
  ["/analysis", "数据分析", ChartPie],
  ["/export", "导出预览", Download],
];
const navigation = [
  ["/", "首页总览", House, "首页"],
  ["/devices", "设备管理", Monitor, "设备"],
  ["/research", "试验管理", FlaskConical, "试验"],
  ["/monitor", "监测数据", ChartNoAxesColumn, "监测"],
  ["/alarms", "告警管理", Bell, "告警"],
  ["/settings", "系统设置", Settings, "设置"],
  ["/diagnostics", "高级维护", Wrench, "维护"],
];

async function signOut() {
  try {
    await post("/logout", {});
  } finally {
    window.location.replace("/");
  }
}

export default function AppLayout({ mode, children }) {
  const { density, refresh } = usePreferences();
  const { pathname, search } = useLocation();
  const { catalog } = useScope();
  const [compact, toggle] = useState(false);
  const [tools, setTools] = useState(null);
  const main = React.useRef(null);
  const demo = mode === "demo";
  const monitoring = monitorTabs.some(([url]) => url === pathname);
  const current = monitoring
    ? "/monitor"
    : pathname.startsWith("/maintenance/")
      ? "/diagnostics"
      : "/" + pathname.split("/")[1];
  const sites = catalog.data?.sites;
  useEffect(() => {
    document.title = demo ? "田水智联 · 演示模式" : "田水智联 FieldWater IoT";
  }, [demo]);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (!window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    const entrance = main.current.animate([{ opacity: 0.68 }, { opacity: 1 }], {
      duration: 200,
      easing: "ease-out",
    });
    return () => entrance.cancel();
  }, [pathname]);
  return (
    <div className="workspace" data-density={density} data-compact={compact}>
      <aside className="rail">
        <Link to="/" className="wordmark" aria-label="田水智联">
          <Leaf size={36} />
          <span>
            田水智联<small>FieldWater IoT</small>
          </span>
        </Link>
        <nav aria-label="主导航">
          {navigation.map(([url, name, Icon, short]) => (
            <Link
              key={url}
              to={url === "/monitor" && monitoring ? url + search : url}
              title={name}
              aria-label={name}
              aria-current={current === url ? "page" : undefined}
              className={(current === url ? "active " : "") + (url === "/diagnostics" ? "maintenance" : "")}
            >
              <Icon size={21} />
              <span>{name}</span>
              <small>{short}</small>
            </Link>
          ))}
        </nav>
      </aside>
      <header className="top workspace-tools">
        <button
          className="rail-toggle"
          aria-label={compact ? "展开导航" : "收起导航"}
          onClick={() => toggle(!compact)}
        >
          {compact ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
        </button>
        <Link to="/" className="mobile-brand">
          <Leaf size={19} />
          田水智联
        </Link>
        <span className="workspace-area">
          {pathname === "/research" ? (
            "试验管理"
          ) : pathname === "/settings" ? (
            "系统设置"
          ) : pathname === "/devices" ? (
            <>
              <Monitor size={20} />
              设备管理
            </>
          ) : (
            <>
              <Landmark size={21} />
              {sites?.length === 1 ? sites[0].name : "田间监测平台"}
            </>
          )}
        </span>
        <div className="page-tools" ref={setTools} />
        <div className="account">
          {pathname === "/monitor" && (
            <span className="refresh-rate">
              <RefreshCw size={17} />
              自动刷新 · {refresh} 秒
            </span>
          )}
          {demo && (
            <>
              <span className="demo-badge">演示模式</span>
              <a
                className="return-platform"
                aria-label="返回正式平台"
                title="返回正式平台"
                href="http://127.0.0.1:5181/"
              >
                <span>返回正式平台</span> ↗
              </a>
            </>
          )}
          <Link to="/alarms" title="待处理告警" aria-label="查看待处理告警">
            <Bell size={20} />
          </Link>
          {mode === "hosted" ? (
            <>
              <span className="operator">
                <UserRound size={18} />
                管理员
              </span>
              <button title="退出登录" aria-label="退出登录" onClick={signOut}>
                <LogOut size={17} />
                <span>退出登录</span>
              </button>
            </>
          ) : (
            !demo && (
              <Link to="/settings">
                <UserRound size={18} />
                本地环境
              </Link>
            )
          )}
        </div>
      </header>
      <ToolSlot.Provider value={tools}>
        <main className="workspace-main" ref={main}>
          {children}
        </main>
      </ToolSlot.Provider>
    </div>
  );
}
