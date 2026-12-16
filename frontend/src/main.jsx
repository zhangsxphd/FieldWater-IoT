import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useMatch, useSearchParams, Routes, Route } from "react-router-dom";
import AppLayout from "./layouts/AppLayout.jsx";
import { ScopeProvider } from "./layouts/Scope.jsx";
import { PublicPlate } from "./pages/Nameplates.jsx";
import SignIn from "./components/SignIn.jsx";
import Overview from "./pages/Overview.jsx";
import Equipment from "./pages/Equipment.jsx";
import DeviceDetail from "./pages/DeviceDetail.jsx";
import DataWorkspace from "./pages/DataWorkspace.jsx";
import Maintenance from "./pages/Maintenance.jsx";
import { Alarms } from "./pages/Operations.jsx";
import { Empty, RuntimeMode, State, useData } from "./shared.jsx";
import "./style.css";
import "./styles/workspace.css";
import "./styles/instruments.css";
import "./styles/motion.css";
const SettingsPage = React.lazy(() => import("./pages/Settings.jsx"));
const Research = React.lazy(() => import("./pages/Research.jsx"));
const FieldMap = React.lazy(() => import("./map/FieldMap.jsx"));
function App() {
  const health = useData("/health", 30000, true);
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
  return (
    <RuntimeMode.Provider value={mode}>
      <ScopeProvider>
        <AppLayout mode={mode}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/devices" element={<Equipment />} />
            <Route path="/devices/:id" element={<DeviceDetail />} />
            <Route path="/research" element={
              <React.Suspense fallback={<p>加载试验管理…</p>}><Research /></React.Suspense>
            } />
            <Route path="/research/map/:id" element={
              <React.Suspense fallback={<p>加载田块图…</p>}><FieldMap /></React.Suspense>
            } />
            <Route path="/monitor" element={<DataWorkspace mode="monitor" />} />
            <Route path="/history" element={<DataWorkspace mode="history" />} />
            <Route path="/analysis" element={<DataWorkspace mode="analysis" />} />
            <Route path="/export" element={<DataWorkspace mode="export" />} />
            <Route path="/diagnostics" element={<Maintenance />} />
            <Route path="/maintenance/:section" element={<Maintenance />} />
            <Route path="/alarms" element={<Alarms />} />
            <Route path="/settings" element={<React.Suspense fallback={<p>加载系统设置…</p>}><SettingsPage /></React.Suspense>} />
            <Route
              path="*"
              element={
                <Empty to="/" action="返回总览">
                  页面不存在
                </Empty>
              }
            />
          </Routes>
        </AppLayout>
      </ScopeProvider>
    </RuntimeMode.Provider>
  );
}
createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
