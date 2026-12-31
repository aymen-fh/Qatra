import { ago, Icon, Spinner, useTheme } from "@qatra/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ALLOWED, List, api, useGet } from "./lib";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import { FarmDetail, Farms } from "./pages/Farms";
import { FarmerDetail, Farmers } from "./pages/Farmers";
import LineDetail from "./pages/LineDetail";
import Crops from "./pages/Crops";
import Devices from "./pages/Devices";
import ValvesPumps from "./pages/ValvesPumps";
import Schedules from "./pages/Schedules";
import IrrigationLog from "./pages/IrrigationLog";
import Readings from "./pages/Readings";
import AiModel from "./pages/AiModel";
import Reports from "./pages/Reports";
import Alerts from "./pages/Alerts";
import Broadcast from "./pages/Broadcast";
import Settings from "./pages/Settings";

// Grouped like the Figma design. Security has its own dashboard (separate app, super_admin only), so there is no security group here.
const NAV: { group: string; items: [string, string, string][] }[] = [
  { group: "الزراعة", items: [["/", "لوحة التحكم", "grid"], ["/farms", "المزارع وخطوط الري", "leaf"], ["/readings", "قراءات الحساسات", "pulse"], ["/irrigation", "سجل الري", "drop"],
    ["/reports", "استهلاك المياه", "waves"], ["/ai", "نموذج الري الذكي", "spark"], ["/crops", "كتالوج المحاصيل", "leaf"]] },
  { group: "البنية التحتية", items: [["/devices", "الأجهزة والبوابات", "cpu"], ["/valves", "الصمامات والمضخات", "valve"], ["/schedules", "الجداول", "clock"]] },
  { group: "الإدارة", items: [["/farmers", "المزارعون", "users"], ["/alerts", "التنبيهات", "alert"], ["/broadcast", "إشعارات عامة", "megaphone"], ["/settings", "الإعدادات", "settings"]] },
];
const TITLES = Object.fromEntries(NAV.flatMap((g) => g.items.map(([to, label]) => [to, label])));
const IDLE_MS = 30 * 60 * 1000;

function useSession() {
  const user = useSyncExternalStore((cb) => api.onChange(cb), () => api.user);
  const [ready, setReady] = useState(false);
  useEffect(() => { api.restore([...ALLOWED]).finally(() => setReady(true)); }, []);
  return { user, ready };
}

export default function App() {
  const { user, ready } = useSession();
  const { dark, toggle } = useTheme();
  const nav = useNavigate();
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("qatra-sidebar-collapsed") === "true");
  const loc = useLocation();
  const stats = useGet<{ open_alerts: number; devices: number; devices_online: number }>([], "/admin/stats/overview", undefined, { enabled: !!user, refetchInterval: 30_000 });
  const openAlerts = useGet<List<{ id: string; message_ar: string; severity: string; created_at: string }>>([], "/admin/alerts", { open_only: true, limit: 5 }, { enabled: !!user && bell });
  const title = TITLES[loc.pathname] ?? TITLES["/" + loc.pathname.split("/")[1]] ?? (loc.pathname.startsWith("/lines/") ? "خط الري" : "لوحة التحكم");
  useEffect(() => { localStorage.setItem("qatra-sidebar-collapsed", String(collapsed)); }, [collapsed]);
  useEffect(() => setBell(false), [loc.pathname]);
  const toggleSidebar = () => (window.matchMedia("(max-width: 900px)").matches ? setMenu((m) => !m) : setCollapsed((c) => !c));

  // session timeout: any input resets the timer
  useEffect(() => {
    if (!user) return;
    let t = setTimeout(() => api.logout(), IDLE_MS);
    const reset = () => { clearTimeout(t); t = setTimeout(() => api.logout(), IDLE_MS); };
    const ev = ["pointerdown", "keydown", "visibilitychange"] as const;
    ev.forEach((e) => window.addEventListener(e, reset));
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [user]);

  if (!ready) return <Spinner />;
  if (!user) return <Login />;

  return (
    <div className="app-shell">
      {menu && <div className="sidebar-overlay" onClick={() => setMenu(false)} />}
      <aside className={`app-aside ${menu ? "open" : ""} ${collapsed ? "collapsed" : ""}`}>
        <div className="brand"><span className="brand-mark"><Icon name="leaf" size={23} /><i /></span><div><b>قطرة</b><small>لوحة الإدارة</small></div></div>
        <nav className="app-nav">{NAV.map((g) => (
          <div className="nav-group" key={g.group}><small>{g.group}</small>
            {g.items.map(([to, label, icon]) => (
              <NavLink key={to} to={to} end={to === "/"} title={label} onClick={() => setMenu(false)} className={({ isActive }) => (isActive ? "active" : "")}>
                <Icon name={icon} /><span>{label}</span>{to === "/alerts" && !!stats.data?.open_alerts && <em>{stats.data.open_alerts}</em>}
              </NavLink>))}
          </div>))}
        </nav>
        <div className="side-footer">
          {stats.data && <div className={`system-health ${stats.data.devices_online < stats.data.devices ? "warn" : ""}`}><span><i />{stats.data.devices_online === stats.data.devices ? "النظام يعمل" : "النظام يعمل مع تنبيه"}</span>
            <small>الأجهزة المتصلة {stats.data.devices_online}/{stats.data.devices}</small></div>}
          <div className="profile"><span className="avatar">{user.full_name.trim().charAt(0)}</span><div><b>{user.full_name}</b><small>مشرف النظام</small></div>
            <button title="تسجيل الخروج" aria-label="تسجيل الخروج" onClick={async () => { await api.logout(); nav("/"); }}><Icon name="logout" size={18} /></button></div>
        </div>
      </aside>
      <div className={`app-main ${collapsed ? "collapsed" : ""}`}>
        <header className="app-header">
          <div className="header-start">
            <button className="menu-btn" aria-label="إظهار أو إخفاء القائمة الجانبية" onClick={toggleSidebar}><Icon name="menu" /></button>
            <div className="breadcrumb"><span>المنصة</span><Icon name="arrow" size={14} /><b>{title}</b></div>
          </div>
          <div className="header-actions">
            <button className="icon-btn notification-btn" aria-label="التنبيهات" aria-expanded={bell} onClick={() => setBell((b) => !b)}><Icon name="bell" size={19} />{!!stats.data?.open_alerts && <i>{stats.data.open_alerts}</i>}</button>
            <button className="icon-btn" aria-label="تبديل المظهر" onClick={toggle}><Icon name={dark ? "sun" : "moon"} size={18} /></button>
            <span className="header-separator" />
            <div className="header-profile"><span className="avatar">{user.full_name.trim().charAt(0)}</span><div><b>{user.full_name}</b><small>مشرف النظام</small></div></div>
            {bell && (
              <div className="notification-popover" role="dialog" aria-label="آخر التنبيهات">
                <div className="section-head" style={{ marginBottom: 6 }}><div><h2>التنبيهات المفتوحة</h2></div></div>
                {(openAlerts.data?.items ?? []).map((a) => (
                  <Link key={a.id} to="/alerts" onClick={() => setBell(false)}><span className={a.severity === "high" || a.severity === "critical" ? "crit" : ""}><Icon name="alert" size={16} /></span>
                    <div><b>{a.message_ar}</b><small>{ago(a.created_at)}</small></div></Link>))}
                {openAlerts.data && !openAlerts.data.items.length && <p className="py-4 text-center text-sm text-slate-500">لا توجد تنبيهات مفتوحة</p>}
                <Link to="/alerts" className="mt-2 block text-center text-sm font-bold text-brand-600" onClick={() => setBell(false)}>عرض كل التنبيهات</Link>
              </div>)}
          </div>
        </header>
        <main className="app-content">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/farmers" element={<Farmers />} />
            <Route path="/farmers/:id" element={<FarmerDetail />} />
            <Route path="/lines/:id" element={<LineDetail />} />
            <Route path="/farms" element={<Farms />} />
            <Route path="/farms/:id" element={<FarmDetail />} />
            <Route path="/crops" element={<Crops />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/valves" element={<ValvesPumps />} />
            <Route path="/schedules" element={<Schedules />} />
            <Route path="/irrigation" element={<IrrigationLog />} />
            <Route path="/readings" element={<Readings />} />
            <Route path="/ai" element={<AiModel />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/broadcast" element={<Broadcast />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
