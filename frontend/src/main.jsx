import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useMatch, useSearchParams, NavLink, Routes, Route, Link, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Cpu,
  Activity,
  Database,
  ChartNoAxesCombined,
  Bell,
  Settings,
  Leaf,
  ClipboardList,
} from "lucide-react";
import { PublicPlate } from "./pages/Nameplates.jsx";
import SignIn from "./components/SignIn.jsx";
import Overview from "./pages/Overview.jsx";
import Equipment from "./pages/Equipment.jsx";
import DeviceDetail from "./pages/DeviceDetail.jsx";
import Research from "./pages/Research.jsx";
import DataWorkspace from "./pages/DataWorkspace.jsx";
import Diagnostics from "./pages/Diagnostics.jsx";
import { Alarms, Settings as SettingsPage } from "./pages/Operations.jsx";
import { Empty, RuntimeMode, State, useData, post } from "./shared.jsx";
import "./style.css";
const FieldMap = React.lazy(() => import("./map/FieldMap.jsx"));
const nav = [
  ["/", "数据总览", LayoutDashboard],
  ["/devices", "设备管理", Cpu],
  ["/research", "试验管理", Leaf],
  ["/monitor", "实时监测", Activity],
  ["/history", "历史数据", Database],
  ["/analysis", "数据分析", ChartNoAxesCombined],
  ["/diagnostics", "接收诊断", ClipboardList],
  ["/alarms", "告警管理", Bell],
  ["/settings", "系统设置", Settings],
];
function App() {
  const health = useData("/health");
  const [params] = useSearchParams();
  const device = useMatch("/devices/:id");
  return <State state={health}>{data =>
    device && data.mode === "hosted" && (params.get("plate") === "1" || (!data.authenticated && !params.has("login"))) ?
      <PublicPlate key={device.params.id} id={device.params.id} authenticated={data.authenticated} /> :
    data.mode === "hosted" && !data.authenticated
      ? <SignIn onLogin={health.reload} />
      : <Workspace mode={data.mode || "live"} />
  }</State>;
}
function Workspace({ mode }) {
  const { pathname } = useLocation();
  const current = nav.find(([path]) => path === pathname)?.[1];
  const demo = mode === "demo";
  const hosted = mode === "hosted";
  async function signOut() {
    try { await post("/logout", {}); }
    finally { window.location.replace("/"); }
  }
  useEffect(() => {
    document.title = demo ? "田水智联 · 演示模式" : "田水智联 FieldWater IoT";
  }, [demo]);
  return (
    <RuntimeMode.Provider value={mode}>
      <header className="top">
        <Link to="/" className="brand">
          <Leaf size={25} />
          <strong>田水智联</strong>
          <span>FieldWater IoT</span>
        </Link>
        {demo && <span className="demo-badge">演示模式</span>}
        <span className="top-divider" />
        <span className="top-subtitle">{demo ? "示例数据 · 重启后还原" : "农业灌溉研究监测平台"}</span>
        <div className="top-right">
          {demo ? <a href="http://127.0.0.1:5181/">返回正式平台 ↗</a> : <>
            <Link to="/diagnostics">接收诊断</Link>
            {hosted ? <button type="button" className="sign-out" onClick={signOut}>退出登录</button>
              : <Link to="/settings">本地环境</Link>}
          </>}
        </div>
      </header>
      <aside className="sidebar">
        <nav>
          {nav.map(([url, name, Icon]) => (
            <NavLink key={url} to={url} end={url === "/"} aria-label={name}>
              <Icon size={19} />
              <span>{name}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <main>
        {current && <h1 className="sr-only">{current}</h1>}
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/devices" element={<Equipment />} />
          <Route path="/devices/:id" element={<DeviceDetail />} />
          <Route path="/research" element={<Research />} />
          <Route path="/research/map/:id" element={
            <React.Suspense fallback={<p>加载田块图…</p>}><FieldMap /></React.Suspense>
          } />
          <Route path="/monitor" element={<DataWorkspace mode="monitor" />} />
          <Route path="/history" element={<DataWorkspace mode="history" />} />
          <Route path="/analysis" element={<DataWorkspace mode="analysis" />} />
          <Route path="/diagnostics" element={<Diagnostics />} />
          <Route path="/alarms" element={<Alarms />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route
            path="*"
            element={
              <Empty to="/" action="返回总览">
                页面不存在
              </Empty>
            }
          />
        </Routes>
      </main>
    </RuntimeMode.Provider>
  );
}
createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
