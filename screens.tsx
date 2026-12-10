import { useState, type CSSProperties } from "react";
import { getAlerts, type AlertCategory } from "./alerts";
import { activePreset, cropName, liters, type Crop } from "./crops";
import { farmName, farmPlace, type Farm, type IrrigationRecord } from "./farms";
import IrrigationControl, { FlowDiagramCard } from "./control";
import { Button, Card, Chevron, EmptyState, Icon, List, Pill, Row, SectionTitle, Stat, TankLevel, useLang, type IconName, type Panel, type Tab } from "./ui";

type Open = (panel: Panel) => void;

/* ---------- Chrome: top bar + navigation ---------- */

export function TopBar({ onHome, onProfile }: { onHome: () => void; onProfile: () => void }) {
  const { t, isArabic } = useLang();
  return <header className="topbar">
    <button type="button" className="brand" aria-label={t.home} onClick={onHome}>
      <span className="brand-mark"><Icon name="leaf" size={22}/></span>
      <span className="brand-name">{isArabic ? "قَطْرَة" : "Qatra"}<small>SMART FARM</small></span>
    </button>
    <button type="button" className="avatar" onClick={onProfile} aria-label={t.profile}>و</button>
  </header>;
}

export function Navigation({ tab, setTab, unreadCount }: { tab: Tab; setTab: (tab: Tab) => void; unreadCount: number }) {
  const { t } = useLang();
  const tabs: [Tab, IconName, string][] = [["home", "home", t.home], ["farms", "farm", t.farms], ["irrigation", "drop", t.irrigation], ["alerts", "bell", t.alerts], ["more", "menu", t.more]];
  const tabWidth = 100 / tabs.length;
  const indicatorStyle = {
    "--nav-tab-width": `${tabWidth}%`,
    "--nav-indicator-offset": `${tabs.findIndex(([key]) => key === tab) * tabWidth}%`,
  } as CSSProperties;
  return <nav className="nav" aria-label="Main" style={indicatorStyle}>
    <span className="nav-indicator" aria-hidden="true"><span key={tab}/></span>
    {tabs.map(([key, icon, label]) =>
    <button type="button" key={key} className={tab === key ? "active" : ""} aria-current={tab === key ? "page" : undefined} onClick={() => setTab(key)}>
      <span className="nav-icon"><Icon name={icon}/>{key === "alerts" && unreadCount > 0 && <i className="dot"/>}</span><strong>{label}</strong>
    </button>)}</nav>;
}

/* ---------- Home ---------- */

export function Home({ setTab, open, crops, crop, farm, onStart, irrigating }: { setTab: (tab: Tab) => void; open: Open; crops: Crop[]; crop: Crop; farm: Farm; onStart: () => void; irrigating: boolean }) {
  const { t, ar, isArabic } = useLang();
  const preset = activePreset(crop);
  const links: [IconName, string, string, () => void][] = [
    ["sensor", t.sensors, `3 ${t.online}`, () => open("sensors")],
    ["leaf", ar("المحاصيل", "Crops"), ar("إعدادات الري الجاهزة", "Ready irrigation presets"), () => open("crops")],
    ["cpu", t.system, t.allConnected, () => open("system")],
  ];
  return <div className="page">
    <button type="button" className="farm-switch" onClick={() => setTab("farms")}>
      <span className="ico tone-green farm-switch-icon"><Icon name="farm"/></span>
      <span className="row-text"><small>{t.currentFarm}</small><strong>{farmName(farm, isArabic)}</strong></span>
      <span className="link-text">{ar("تغيير", "Change")}</span><Chevron/>
    </button>
    <div className="home-grid">
      <div className="col">
        <Card className="next-card priority-card">
          <div className="card-head"><span className="ico tone-green"><Icon name="spark"/></span><div className="grow"><p className="label">{t.ai}</p><h2>{t.soon}</h2></div><Pill tone="amber">{ar("خلال 6 ساعات", "Within 6 hours")}</Pill></div>
          <div className="facts two-facts">
            <div><Icon name="clock" size={18}/><small>{t.next}</small><strong>{t.tomorrow}</strong></div>
            <div><Icon name="drop" size={18}/><small>{t.water}</small><strong>{liters(preset.liters, isArabic)}</strong></div>
          </div>
          <div className="btn-row">
            <Button variant="primary" icon="drop" disabled={irrigating} onClick={onStart}>{irrigating ? ar("الري قيد التنفيذ", "Irrigation in progress") : t.start}</Button>
            <Button onClick={() => open("ai")}>{t.details}</Button>
          </div>
        </Card>
        <Card>
          <div className="card-head"><div className="grow"><p className="label">{t.status}</p><h2 className="ok-title"><span className="ok-check"><Icon name="check" size={16}/></span>{t.healthy}</h2></div><Pill dot>{t.connection}</Pill></div>
          <div className="stats"><Stat icon="drop" tone="blue" label={t.soil} value="42%"/><Stat icon="thermometer" tone="amber" label={t.temp} value="27°C"/><Stat icon="humidity" tone="teal" label={t.humidity} value="61%"/></div>
          <div className="card-foot"><span className="muted"><i className="live-dot"/>{t.updated}</span><button type="button" className="link-btn" onClick={() => open("sensors")}>{t.sensors}<Chevron/></button></div>
        </Card>
      </div>
      <div className="col">
        <TankLevel level={68} compact onOpen={() => open("water")}/>
        <FlowDiagramCard crops={crops} onAdd={() => open("addCropRoute")}/>
        <div>
          <SectionTitle>{t.quick}</SectionTitle>
          <div className="tiles">{links.map(([icon, title, sub, go]) => <button type="button" className="tile" key={title} onClick={go}><span className="ico tone-green"><Icon name={icon}/></span><strong>{title}</strong><small>{sub}</small></button>)}</div>
        </div>
      </div>
    </div>
  </div>;
}

/* ---------- Farms ---------- */

export function Farms({ open, farms, activeFarmId, onSelect, onView }: { open: Open; farms: Farm[]; activeFarmId: string; onSelect: (id: string) => void; onView: (id: string) => void }) {
  const { t, ar, isArabic } = useLang();
  return <div className="page">
    <header className="page-head"><div><p className="eyebrow">{t.farms}</p><h1>{t.assigned}</h1></div><Button variant="primary" icon="plus" onClick={() => open("addFarm")}>{ar("إضافة مزرعة", "Add farm")}</Button></header>
    <div className="grid-2">{farms.map((farm) => <Card className={`farm-card ${farm.id === activeFarmId ? "active-farm" : ""}`} key={farm.id}>
      <div className="card-head"><span className={`ico tone-${farm.ok ? "green" : "amber"}`}><Icon name="farm"/></span><div className="grow"><h2>{farmName(farm, isArabic)}</h2><p className="muted"><Icon name="map" size={14}/>{farmPlace(farm, isArabic)}</p></div>{farm.id === activeFarmId ? <Pill dot>{ar("الحالية", "Current")}</Pill> : <Pill tone={farm.ok ? "green" : "amber"}>{farm.ok ? t.healthy : t.soon}</Pill>}</div>
      <div className="mini-stats"><div><small>{t.soil}</small><strong>{farm.moisture}%</strong></div><div><small>{t.temp}</small><strong>{farm.temp}°C</strong></div><div><small>{t.devices}</small><strong>{farm.devicesOnline} / {farm.devicesTotal}</strong></div></div>
      <div className="farm-actions"><Button onClick={() => onView(farm.id)}>{t.farmDetails}</Button>{farm.id !== activeFarmId && <Button variant="primary" icon="check" onClick={() => onSelect(farm.id)}>{ar("تعيين كحالية", "Set as current")}</Button>}</div>
    </Card>)}</div>
  </div>;
}

/* ---------- Irrigation ---------- */

export function Irrigation({ onStart, open, crops, crop, irrigating, history }: { onStart: () => void; open: Open; crops: Crop[]; crop: Crop; irrigating: boolean; history: IrrigationRecord[] }) {
  const { t, ar, isArabic } = useLang();
  const preset = activePreset(crop);
  const kindLabel = (kind: IrrigationRecord["kind"]) => kind === "ai" ? t.aiTrigger : kind === "manual" ? t.manual : t.scheduled;
  return <div className="page">
    <header className="page-head"><div><p className="eyebrow">{t.farm}</p><h1>{t.irrigation}</h1></div><Pill dot>{t.online}</Pill></header>
    <IrrigationControl crops={crops} onAdd={() => open("addCropRoute")}/>
    <div className="two-col">
      <div className="col">
        <Card className="irr-status">
          <div className="irr-top"><span className={`orb ${irrigating ? "on" : ""}`}><Icon name="drop" size={26}/></span><div><p className="label">{t.irrigationStatus}</p><h2>{irrigating ? ar("جاري الري", "Irrigating") : t.notIrrigating}</h2><p className={irrigating ? "muted" : "hint"}>{irrigating ? ar("تم إرسال الأمر عبر الخادم الآمن", "Command sent through the secure backend") : t.soon}</p></div></div>
          <Button variant="primary" full icon="drop" disabled={irrigating} onClick={onStart}>{irrigating ? ar("الري قيد التنفيذ", "Irrigation in progress") : t.start}</Button>
          <p className="foot-note"><Icon name="shield" size={15}/>{t.permission}</p>
        </Card>
        <div>
          <SectionTitle>{ar("المحصول المُروى", "Crop to irrigate")}</SectionTitle>
          <List><Row icon="leaf" title={cropName(crop, isArabic)} subtitle={`${isArabic ? preset.ar : preset.en} · ${liters(preset.liters, isArabic)} · ${preset.minutes} ${ar("د", "min")}`} trailing={<span className="link-text">{ar("تغيير", "Change")}<Chevron/></span>} onClick={() => open("crops")}/></List>
        </div>
      </div>
      <div className="col">
        <div className="facts-grid">
          <div className="fact"><span className="ico tone-blue"><Icon name="clock"/></span><small>{t.lastIrrigation}</small><strong>{ar("أمس · 09:10", "Yesterday · 09:10")}</strong></div>
          <div className="fact"><span className="ico tone-blue"><Icon name="water"/></span><small>{t.next}</small><strong>{t.tomorrow}</strong></div>
          <div className="fact"><span className="ico tone-blue"><Icon name="drop"/></span><small>{t.water}</small><strong>{liters(preset.liters, isArabic)} · {preset.minutes} {ar("د", "min")}</strong></div>
        </div>
        <details className="card more-info device-details"><summary><span><Icon name="cpu" size={18}/>{ar("حالة الأجهزة", "Device status")}</span><Pill dot>{t.allConnected}</Pill><Chevron/></summary><div className="devices">
          {[[t.pumpStatus, t.ready], [t.valveStatus, t.ready], [t.edge, t.online]].map(([label, value]) => <div key={label}><small>{label}</small><strong><i/>{value}</strong></div>)}
        </div></details>
      </div>
    </div>
    <div>
      <SectionTitle action={t.details} onAction={() => open("history")}>{t.history}</SectionTitle>
      <List>{history.slice(0, 2).map((record) => <Row key={record.id} icon={record.kind === "manual" ? "user" : "spark"} tone={record.kind === "manual" ? "blue" : "green"} title={`${isArabic ? record.dayAr : record.dayEn} · ${record.time}`} subtitle={kindLabel(record.kind)} trailing={<strong className="value">{liters(record.liters, isArabic)}</strong>}/>)}</List>
    </div>
    <p className="secure-note"><Icon name="shield" size={14}/>{t.secure}</p>
  </div>;
}

/* ---------- Alerts ---------- */

export function Alerts({ open, unread, markRead, markAllRead }: { open: (alertId: number) => void; unread: number[]; markRead: (id: number) => void; markAllRead: () => void }) {
  const { t, ar } = useLang();
  const [filter, setFilter] = useState<"all" | AlertCategory>("all");
  const alerts = getAlerts(t, ar);
  const filters: ["all" | AlertCategory, string][] = [["all", t.all], ["agri", t.agriculture], ["system", t.systemCategory], ["security", t.securityCategory]];
  const shown = alerts.filter((a) => filter === "all" || a.cat === filter);
  return <div className="page">
    <header className="page-head"><div><p className="eyebrow">{t.notifications}</p><h1>{t.alertCenter}</h1></div>
      {unread.length > 0 ? <Button variant="ghost" icon="check" onClick={markAllRead}>{ar("تحديد الكل كمقروء", "Mark all read")}</Button> : <Pill tone="gray">{ar("الكل مقروء", "All read")}</Pill>}
    </header>
    <div className="filters" role="group" aria-label={t.alertCenter}>{filters.map(([key, label]) => {
      const count = alerts.filter((a) => (key === "all" || a.cat === key) && unread.includes(a.id)).length;
      return <button type="button" key={key} className={filter === key ? "active" : ""} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}{count > 0 && <b>{count}</b>}</button>;
    })}</div>
    {shown.length === 0
      ? <EmptyState icon="bell" title={ar("لا توجد تنبيهات", "No alerts")} text={ar("لا توجد تنبيهات في هذا التصنيف حالياً.", "There are no alerts in this category right now.")} action={<Button onClick={() => setFilter("all")}>{t.all}</Button>}/>
      : <List>{shown.map((a) => <Row key={a.id} icon={a.icon} tone={a.tone} unread={unread.includes(a.id)} meta={`${a.farm} · ${a.time}`} title={a.title} subtitle={a.text} onClick={() => { markRead(a.id); open(a.id); }}/>)}</List>}
  </div>;
}

/* ---------- More ---------- */

export function More({ isDark, toggleTheme, onLanguage, open }: { isDark: boolean; toggleTheme: () => void; onLanguage: () => void; open: Open }) {
  const { t, ar, isArabic } = useLang();
  return <div className="page">
    <header className="page-head"><div><p className="eyebrow">{t.more}</p><h1>{ar("حسابي والإعدادات", "Account & settings")}</h1></div></header>
    <button type="button" className="card profile-card" onClick={() => open("profile")}>
      <span className="avatar big">و</span>
      <span className="grow"><strong>الوجدي</strong><small>wajdi@agrifarm.ly</small></span><Chevron/>
    </button>
    <div className="two-col">
      <div className="col">
        <SectionTitle>{t.theme}</SectionTitle>
        <List>
          <Row icon="globe" title={t.language} subtitle={isArabic ? "العربية" : "English"} onClick={onLanguage} trailing={<Pill tone="gray">{isArabic ? "AR" : "EN"}</Pill>}/>
          <Row icon={isDark ? "moon" : "sun"} title={ar("الوضع الداكن", "Dark mode")} subtitle={isDark ? t.dark : t.light} on={isDark} onClick={toggleTheme}/>
        </List>
        <SectionTitle>{t.settings}</SectionTitle>
        <List>
          <Row icon="settings" title={t.settings} subtitle={ar("اللغة، الأمان، الجلسات", "Language, security, sessions")} onClick={() => open("settings")}/>
          <Row icon="bell" title={t.notifications} subtitle={t.pushEmail} onClick={() => open("notifications")}/>
          <Row icon="cpu" title={t.system} subtitle={t.allConnected} onClick={() => open("system")}/>
        </List>
      </div>
      <div className="col">
        <SectionTitle>{ar("المساعدة", "Help")}</SectionTitle>
        <List>
          <Row icon="spark" title={ar("آلية عمل النظام", "How the system works")} subtitle={ar("من الحساس إلى إشعار الري", "From sensor to irrigation alert")} onClick={() => open("workflow")}/>
          <Row icon="help" title={t.support} subtitle={ar("الأسئلة الشائعة والاتصال", "FAQ and contact")} onClick={() => open("support")}/>
          <Row icon="shield" title={t.about} subtitle={`${isArabic ? "قطرة" : "Qatra"} v1.0`} onClick={() => open("about")}/>
        </List>
        <Button variant="danger" full icon="logout" onClick={() => open("logout")}>{t.logout}</Button>
        <p className="secure-note">{isArabic ? "قطرة" : "Qatra"} · v1.0.0</p>
      </div>
    </div>
  </div>;
}
