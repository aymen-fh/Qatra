import { useId, useState, type ReactNode } from "react";
import { getAlerts } from "./alerts";
import { PLANTS, activePreset, cropName, getPresets, liters, type Crop } from "./crops";
import { farmName, farmPlace, type Farm, type IrrigationRecord } from "./farms";
import { Button, Card, Chevron, EmptyState, Field, Icon, List, Pill, Row, Segmented, SectionTitle, Stat, TankLevel, useLang, useToast, type IconName, type Panel, type Tone } from "./ui";

type Open = (panel: Panel) => void;

function Banner({ icon = "shield", tone = "green", title, text }: { icon?: IconName; tone?: Tone; title: string; text: string }) {
  return <div className={`banner tone-${tone}`}><Icon name={icon}/><p><strong>{title}</strong>{text}</p></div>;
}

function LineChart({ values, labels }: { values: number[]; labels: string[] }) {
  const id = useId().replace(/:/g, "");
  const w = 400, h = 140;
  const max = Math.max(...values), min = Math.min(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, 16 + (1 - (v - min) / span) * (h - 44)]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return <div className="chart" dir="ltr">
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".22"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
      <path d={`${line} V${h} H0Z`} fill={`url(#${id})`}/><path d={line} className="chart-line"/>
    </svg>
    <div className="chart-axis">{labels.map((l) => <span key={l}>{l}</span>)}</div>
  </div>;
}

/* ---------- Individual screens ---------- */

function SensorsPanel() {
  const { t, ar } = useLang();
  const [range, setRange] = useState<"24H" | "7D" | "30D">("24H");
  const data = {
    "24H": { v: [44, 45, 43, 41, 42, 40, 41, 43, 44, 42, 42], l: ["00:00", "06:00", "12:00", "18:00", ar("الآن", "Now")] },
    "7D": { v: [50, 47, 45, 48, 44, 43, 42], l: [ar("قبل 7 أيام", "7d ago"), ar("قبل 3 أيام", "3d ago"), ar("الآن", "Now")] },
    "30D": { v: [55, 52, 49, 51, 47, 45, 44, 42], l: [ar("قبل 30 يوماً", "30d ago"), ar("قبل 15 يوماً", "15d ago"), ar("الآن", "Now")] },
  }[range];
  return <>
    <Card className="summary"><span className="ico tone-green big"><Icon name="sensor" size={26}/></span><div className="grow"><p className="label">{ar("صحة المستشعرات", "Sensor health")}</p><h2>{ar("جميع المستشعرات تعمل", "All sensors operational")}</h2><p className="muted">{t.updated}</p></div><Pill dot>{t.online}</Pill></Card>
    <div className="stats stats-card">{[[t.soil, "42%", "drop", "blue"], [t.temp, "27°C", "thermometer", "amber"], [t.humidity, "61%", "humidity", "teal"]].map(([label, value, icon, tone]) => <Stat key={label} icon={icon as IconName} tone={tone as Tone} label={label} value={value}/>)}</div>
    <div><div className="section-title"><h2>{t.soil}</h2><Segmented label={t.soil} value={range} onChange={setRange} options={[{ value: "24H", label: "24H" }, { value: "7D", label: "7D" }, { value: "30D", label: "30D" }]}/></div>
      <Card><LineChart values={data.v} labels={data.l}/></Card></div>
    <Banner title={ar("البيانات موثقة من الخادم", "Backend-verified data")} text={ar("لا يتصل التطبيق بالمستشعرات مباشرة.", "The app does not connect directly to sensors.")}/>
  </>;
}

function WaterPanel() {
  const { t, ar, isArabic } = useLang();
  const [range, setRange] = useState<"7D" | "30D">("7D");
  const week = isArabic ? ["س", "ح", "ن", "ث", "ر", "خ", "ج"] : ["S", "M", "T", "W", "T", "F", "S"];
  const bars: [number, string][] = range === "7D" ? [48, 66, 55, 78, 62, 86, 70].map((v, i) => [v, week[i]]) : [[62, ar("أ1", "W1")], [71, ar("أ2", "W2")], [58, ar("أ3", "W3")], [80, ar("أ4", "W4")]];
  return <>
    <TankLevel level={68}/>
    <Card className="consumption"><p className="label">{ar("استهلاك اليوم", "Today's consumption")}</p><h2 className="big-number">1,250 <small>{ar("لتر", "L")}</small></h2><p className="muted"><Icon name="clock" size={15}/>{t.updated}</p></Card>
    <div className="kpis">{[[ar("هذا الأسبوع", "This week"), liters("8,430", isArabic)], [ar("هذا الشهر", "This month"), liters("31,250", isArabic)], [ar("الفترة السابقة", "Previous period"), "+12%"]].map(([l, v]) => <div key={l}><small>{l}</small><strong>{v}</strong></div>)}</div>
    <div><div className="section-title"><h2>{ar("نظرة عامة", "Overview")}</h2><Segmented label={t.waterUsage} value={range} onChange={setRange} options={[{ value: "7D", label: "7D" }, { value: "30D", label: "30D" }]}/></div>
      <Card><div className="bars" key={range}>{bars.map(([v, l], i) => <div key={i}><span style={{ height: `${v}%` }}/><small>{l}</small></div>)}</div></Card></div>
    <Banner icon="activity" tone="blue" title={ar("مقارنة محايدة", "Neutral comparison")} text={ar("لم يتم تحديد هدف للاستهلاك، لذلك لا يصنف التغيير على أنه جيد أو سيئ.", "No usage target is defined, so this change is not classified as good or bad.")}/>
  </>;
}

function SystemPanel() {
  const { t, ar } = useLang();
  const systems: [IconName, string, string, string][] = [["cpu", t.edge, t.online, "Raspberry Pi 5"], ["sensor", t.sensors, t.online, "3 / 3"], ["wifi", "ESP32", t.online, "MQTT via Edge"], ["pump", ar("المضخة والصمام", "Pump & valve"), t.ready, ar("متاح", "Available")]];
  return <>
    <Card className="hero-ok"><span className="pulse"><Icon name="check" size={30}/></span><h2>{t.allConnected}</h2><p className="muted">{t.lastSync}</p></Card>
    <List>{systems.map(([icon, name, status, sub]) => <Row key={name} icon={icon} title={name} subtitle={sub} trailing={<Pill dot>{status}</Pill>}/>)}</List>
    <div><SectionTitle>{ar("أداء العقدة الطرفية", "Edge Node performance")}</SectionTitle>
      <div className="meters">{[["CPU", 24], ["RAM", 48], [ar("التخزين", "Storage"), 36], ["MQTT", 100]].map(([label, v]) => <Card key={label as string} className="meter"><div><span>{label}</span><strong>{v === 100 ? t.online : `${v}%`}</strong></div><i><b style={{ width: `${v}%` }}/></i></Card>)}</div></div>
  </>;
}

function AiPanel({ crops, activeCrop, setCrops, setActiveCropId, open }: { crops: Crop[]; activeCrop: Crop; setCrops: (c: Crop[]) => void; setActiveCropId: (id: string) => void; open: Open }) {
  const { t, ar, isArabic } = useLang();
  const toast = useToast();
  const presets = getPresets(activeCrop.key);
  const current = activePreset(activeCrop);
  const changePreset = (preset: string) => { setCrops(crops.map((c) => c.id === activeCrop.id ? { ...c, preset } : c)); toast(ar("تم تحديث التوصية", "Recommendation updated")); };
  return <>
    <Card className="hero-ai"><span className="ico tone-green big"><Icon name="spark" size={26}/></span><p className="label">{t.ai}</p><h2>{t.soon}</h2><Pill tone="amber">{ar("إجراء خلال 6 ساعات", "Action within 6 hours")}</Pill></Card>
    <Card className="form-card">
      <Field label={ar("المحصول", "Crop")}><select value={activeCrop.id} onChange={(e) => { setActiveCropId(e.target.value); toast(ar("تم تحديث التوصية", "Recommendation updated")); }}>{crops.map((c) => <option key={c.id} value={c.id}>{cropName(c, isArabic)}</option>)}</select></Field>
      <div className="field"><span className="field-label">{ar("إعداد الري", "Irrigation preset")}</span><Segmented label={ar("إعداد الري", "Irrigation preset")} value={current.id} onChange={changePreset} options={presets.map((p) => ({ value: p.id, label: isArabic ? p.ar : p.en }))}/><small className="field-hint">{isArabic ? current.dAr : current.dEn} · <button type="button" className="link-btn inline" onClick={() => open("crops")}>{ar("إدارة المحاصيل", "Manage crops")}</button></small></div>
    </Card>
    <Card className="trend-card"><div><small>{t.current}</small><strong>42%</strong><span>{t.soil}</span></div><span className="arrow"><Chevron/></span><div><small>{t.predicted}</small><strong>31%</strong><span>{t.soil}</span></div></Card>
    <List>
      <Row icon="clock" title={t.tomorrow} subtitle={t.next}/>
      <Row icon="drop" title={`${liters(current.liters, isArabic)} · ${current.minutes} ${ar("د", "min")}`} subtitle={t.water}/>
      <Row icon="humidity" title={`${current.threshold}%`} subtitle={ar("الحد الأدنى للرطوبة", "Moisture threshold")}/>
      <Row icon="spark" title="94%" subtitle={t.confidence}/>
    </List>
    <Card className="explain"><h3><Icon name="spark" size={18}/>{t.why}</h3><p>{t.explanation}</p><div className="tags"><b>{t.soil}</b><b>{ar("اتجاه الطقس", "Weather trend")}</b><b>{ar("بيانات سابقة", "Historical data")}</b></div></Card>
    <Banner title={t.aiSource} text={ar("يعرض التطبيق التوصية الرسمية فقط، ولا يقوم بأي تنبؤ محلي.", "The app only displays the official recommendation and performs no local prediction.")}/>
  </>;
}

function FarmPanel({ open, farm }: { open: Open; farm: Farm }) {
  const { t, ar, isArabic } = useLang();
  return <>
    <Card className="summary"><span className="ico tone-green big"><Icon name="farm" size={26}/></span><div className="grow"><h2>{farmName(farm, isArabic)}</h2><p className="muted"><Icon name="map" size={14}/>{farmPlace(farm, isArabic)}</p></div><Pill tone={farm.ok ? "green" : "amber"}>{farm.ok ? t.healthy : t.soon}</Pill></Card>
    <div><SectionTitle>{t.conditions}</SectionTitle><div className="stats stats-card"><Stat icon="drop" tone="blue" label={t.soil} value={`${farm.moisture}%`}/><Stat icon="thermometer" tone="amber" label={t.temp} value={`${farm.temp}°C`}/><Stat icon="humidity" tone="teal" label={t.humidity} value="61%"/></div></div>
    <List>
      <Row icon="sensor" title={t.sensors} subtitle={`3 ${t.online}`} onClick={() => open("sensors")}/>
      <Row icon="cpu" title={t.system} subtitle={t.allConnected} onClick={() => open("system")}/>
      <Row icon="water" title={t.waterUsage} subtitle={`${liters("1,250", isArabic)} ${t.today}`} onClick={() => open("water")}/>
      <Row icon="leaf" title={ar("المحاصيل وإعدادات الري", "Crops & irrigation presets")} subtitle={ar("إدارة المحاصيل", "Manage crops")} onClick={() => open("crops")}/>
      <Row icon="spark" title={t.ai} subtitle={t.soon} onClick={() => open("ai")}/>
    </List>
  </>;
}

function HistoryPanel({ records }: { records: IrrigationRecord[] }) {
  const { t, ar, isArabic } = useLang();
  const kindLabel = (kind: IrrigationRecord["kind"]) => kind === "ai" ? t.aiTrigger : kind === "manual" ? t.manual : t.scheduled;
  const total = records.reduce((sum, record) => sum + record.liters, 0);
  return <>
    <div className="kpis two"><div><small>{ar("إجمالي السجل", "History total")}</small><strong>{liters(total.toLocaleString("en"), isArabic)}</strong></div><div><small>{ar("جلسات الري", "Irrigation sessions")}</small><strong>{records.length}</strong></div></div>
    {records.length ? <List>{records.map((record) => <Row key={record.id} icon={record.kind === "manual" ? "user" : "spark"} tone={record.kind === "manual" ? "blue" : "green"} title={`${isArabic ? record.dayAr : record.dayEn} · ${record.time}`} subtitle={`${kindLabel(record.kind)} · ${record.minutes} ${ar("د", "min")}`} trailing={<strong className="value">{liters(record.liters, isArabic)}</strong>}/>)}</List> : <EmptyState icon="clock" title={ar("لا يوجد سجل بعد", "No history yet")} text={ar("ستظهر جلسات الري المكتملة هنا.", "Completed irrigation sessions will appear here.")}/>}
  </>;
}

function AlertPanel({ alertId, open }: { alertId: number; open: Open }) {
  const { t, ar } = useLang();
  const alert = getAlerts(t, ar).find((a) => a.id === alertId);
  if (!alert) return <EmptyState icon="bell" title={ar("التنبيه غير موجود", "Alert not found")} text={ar("ربما تم حذف هذا التنبيه.", "This alert may have been removed.")}/>;
  return <>
    <Card className="alert-hero"><span className={`ico big tone-${alert.tone}`}><Icon name={alert.icon} size={26}/></span><Pill tone={alert.tone === "red" ? "red" : alert.tone}>{alert.level}</Pill><h2>{alert.title}</h2><p className="muted">{alert.text}</p></Card>
    <List><Row icon="farm" title={alert.farm} subtitle={t.farms}/><Row icon="sensor" title={alert.device} subtitle={ar("الجهاز المرتبط", "Related device")}/><Row icon="clock" title={alert.time} subtitle={ar("وقت التنبيه", "Alert time")}/></List>
    <Card className="explain"><h3><Icon name="spark" size={18}/>{ar("الإجراء المقترح", "Recommended action")}</h3><p>{alert.action}</p></Card>
    <Button variant="primary" full icon="chevron" onClick={() => open(alert.cta)}>{alert.ctaLabel}</Button>
  </>;
}

function ProfilePanel() {
  const { ar } = useLang();
  const toast = useToast();
  const [form, setForm] = useState({ name: "الوجدي", email: "wajdi@agrifarm.ly", phone: "+218 91 234 5678" });
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const save = () => {
    const next: typeof errors = {};
    if (!form.name.trim()) next.name = ar("الاسم مطلوب", "Name is required");
    if (!/^\S+@\S+\.\S+$/.test(form.email)) next.email = ar("أدخل بريداً إلكترونياً صحيحاً", "Enter a valid email address");
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    window.setTimeout(() => { setSaving(false); toast(ar("تم حفظ التغييرات", "Changes saved")); }, 700);
  };
  return <>
    <Card className="profile-head"><span className="avatar big">و</span><div><h2>{form.name || "—"}</h2><p className="muted">{form.email}</p></div></Card>
    <Card className="form-card">
      <Field label={ar("الاسم الكامل", "Full name")} error={errors.name}><input value={form.name} onChange={(e) => set("name", e.target.value)} autoComplete="name"/></Field>
      <Field label={ar("البريد الإلكتروني", "Email address")} error={errors.email}><input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} autoComplete="email"/></Field>
      <Field label={ar("رقم الهاتف", "Phone number")}><input dir="ltr" value={form.phone} onChange={(e) => set("phone", e.target.value)} autoComplete="tel"/></Field>
      <Field label={ar("المزارع المخصصة", "Assigned farms")} hint={ar("يديرها المسؤول", "Managed by your administrator")}><input value="3" disabled/></Field>
    </Card>
    <Button variant="primary" full icon="check" loading={saving} onClick={save}>{ar("حفظ التغييرات", "Save changes")}</Button>
  </>;
}

function SettingsPanel({ isDark, toggleTheme, onLanguage, farm }: { isDark: boolean; toggleTheme: () => void; onLanguage: () => void; farm: Farm }) {
  const { t, ar, isArabic } = useLang();
  return <>
    <List>
      <Row icon="globe" title={t.language} subtitle={isArabic ? "العربية" : "English"} onClick={onLanguage} trailing={<Pill tone="gray">{isArabic ? "AR" : "EN"}</Pill>}/>
      <Row icon={isDark ? "moon" : "sun"} title={ar("الوضع الداكن", "Dark mode")} subtitle={isDark ? t.dark : t.light} on={isDark} onClick={toggleTheme}/>
      <Row icon="farm" title={ar("المزرعة الافتراضية", "Default farm")} subtitle={farmName(farm, isArabic)}/>
      <Row icon="settings" title={ar("وحدات القياس", "Measurement units")} subtitle={ar("متري", "Metric")}/>
    </List>
    <div><SectionTitle>{ar("الأمان", "Security")}</SectionTitle>
      <List>
        <Row icon="shield" title={ar("المصادقة الثنائية", "Two-factor authentication")} subtitle={ar("موصى بها", "Recommended")} trailing={<Pill dot>{ar("مفعلة", "On")}</Pill>}/>
        <Row icon="activity" title={ar("الجلسات النشطة", "Active sessions")} subtitle={`2 ${ar("جهاز", "devices")}`}/>
      </List></div>
  </>;
}

function NotificationsPanel() {
  const { ar } = useLang();
  const [on, setOn] = useState<Record<string, boolean>>(() => {
    try { return { irrigation: true, alerts: true, security: true, weekly: false, ...JSON.parse(localStorage.getItem("qatra-notify") ?? "{}") }; } catch { return { irrigation: true, alerts: true, security: true, weekly: false }; }
  });
  const flip = (key: string) => setOn((cur) => { const next = { ...cur, [key]: !cur[key] }; localStorage.setItem("qatra-notify", JSON.stringify(next)); return next; });
  const rows: [string, IconName, string][] = [["irrigation", "drop", ar("توصيات الري", "Irrigation recommendations")], ["alerts", "sensor", ar("تنبيهات المستشعرات", "Sensor alerts")], ["security", "shield", ar("تنبيهات الأمان", "Security alerts")], ["weekly", "activity", ar("الملخص الأسبوعي", "Weekly summary")]];
  return <List>{rows.map(([key, icon, label]) => <Row key={key} icon={icon} title={label} subtitle={on[key] ? ar("مفعّل", "On") : ar("متوقف", "Off")} on={on[key]} onClick={() => flip(key)}/>)}</List>;
}

function WorkflowPanel() {
  const { ar } = useLang();
  const steps: [IconName, string, string][] = [
    ["sensor", ar("جمع البيانات", "Data collection"), ar("تستخدم المنظومة حساسات دقيقة لقياس رطوبة التربة، وتُرسل هذه البيانات مباشرة إلى لوحة التحكم أو وحدة الحوسبة الطرفية.", "Precise sensors measure soil moisture and send readings directly to the control unit or Edge Node.")],
    ["spark", ar("المعادلة الذكية وترشيد الاستهلاك", "Smart analysis and water efficiency"), ar("يحدد النظام كمية المياه المطلوبة تقريباً بناءً على القراءات، لضمان الحفاظ على رطوبة التربة مع ترشيد استهلاك المياه.", "The system estimates the required water from sensor readings, maintaining soil moisture while improving water efficiency.")],
    ["pump", ar("التحكم الآلي والتنفيذ", "Automated control and execution"), ar("تتحكم وحدة الترحيل (Relay Module) في تشغيل مضخة المياه تلقائياً وبدء عملية السقي.", "A Relay Module automatically controls the water pump and starts irrigation.")],
    ["bell", ar("التنبيهات التفاعلية", "Interactive notifications"), ar("بمجرد اكتمال عملية الري، يرسل النظام إشعاراً فورياً للمستخدم لتأكيد انتهاء العملية بنجاح.", "Once irrigation is complete, the system immediately notifies the user that the operation finished successfully.")],
  ];
  return <>
    <Card className="hero-ai"><span className="ico tone-green big"><Icon name="leaf" size={26}/></span><p className="label">{ar("من الحساس إلى المضخة", "From sensor to pump")}</p><h2>{ar("ري ذكي، آلي وموفّر للمياه", "Smart, automated, water-efficient irrigation")}</h2><p className="muted">{ar("دورة عمل مترابطة تجمع القياس والتحليل والتنفيذ والتنبيه.", "A connected workflow combining measurement, analysis, execution, and notification.")}</p></Card>
    <div className="flow">{[["sensor", ar("الحساس", "Sensor")], ["cpu", ar("العقدة الطرفية", "Edge Node")], ["pump", ar("المضخة", "Pump")], ["bell", ar("إشعار", "Alert")]].map(([icon, label], i, all) => <span key={label}><span className="ico tone-green"><Icon name={icon as IconName}/></span><small>{label}</small>{i < all.length - 1 && <Chevron/>}</span>)}</div>
    <Card className="steps">{steps.map(([icon, title, text], i) => <div key={title}><span className="step-no">{i + 1}</span><span className="ico tone-green"><Icon name={icon}/></span><div><h3>{title}</h3><p>{text}</p></div></div>)}</Card>
    <details className="card more-info"><summary>{ar("نظرة عامة مفصلة", "Detailed overview")}<Chevron/></summary><p>{ar("يعتمد النظام على حساسات مثبتة لقياس رطوبة التربة، والتي تقوم بإرسال قراءاتها اللحظية إلى لوحة التحكم المركزية أو وحدة الحوسبة الطرفية. بناءً على هذه القراءات، تقوم الوحدة بتحليل البيانات وتحديد كمية المياه المطلوبة تقريباً، مما يوازن بين الحفاظ على المستويات المثالية لرطوبة التربة والمساهمة في ترشيد استهلاك المياه. ولتنفيذ أمر الري فعلياً، تم ربط النظام بوحدة ترحيل (Relay Module) تتولى التحكم الآلي في تشغيل مضخة المياه. وفور انتهاء عملية السقي، يقوم النظام بإرسال إشعارات فورية عبر التطبيق لتأكيد إتمام الري بنجاح.", "The system uses installed sensors to measure soil moisture and send real-time readings to the central control unit or Edge Node. Based on these readings, the unit analyzes the data and estimates the required water quantity, balancing optimal soil moisture with efficient water consumption. A Relay Module then controls the water pump automatically. Once irrigation is complete, the app sends an immediate notification confirming successful completion.")}</p></details>
    <Banner title={ar("تنفيذ آمن عبر البنية المعتمدة", "Secure execution through the approved architecture")} text={ar("التطبيق يعرض البيانات والإشعارات ويرسل الأوامر المصرح بها عبر الخادم، ولا يتصل بالمضخة أو الحساسات مباشرة.", "The app displays data and sends authorized commands through the backend; it never connects directly to sensors or the pump.")}/>
  </>;
}

function SupportPanel() {
  const { ar } = useLang();
  const toast = useToast();
  const faq: [string, string][] = [
    [ar("كيف تعمل توصيات الري؟", "How do irrigation recommendations work?"), ar("تقرأ العقدة الطرفية رطوبة التربة والحرارة من المستشعرات، ويحلل نموذج الذكاء الاصطناعي هذه القراءات مع نوع النبات واتجاه الطقس ليقترح موعد الري وكمية المياه المناسبة.", "The Edge Node reads soil moisture and temperature from the sensors, and the AI model analyzes them with the plant type and weather trend to suggest when to irrigate and how much water to use.")],
    [ar("ماذا يحدث عند انقطاع الإنترنت؟", "What happens when the internet is offline?"), ar("تواصل العقدة الطرفية العمل محلياً وتحتفظ بالقراءات، ثم تزامنها مع الخادم فور عودة الاتصال. قد لا تصلك الإشعارات الجديدة خلال فترة الانقطاع.", "The Edge Node keeps working locally and stores readings, then syncs them to the server once the connection returns. New notifications may be delayed during the outage.")],
    [ar("كيف أضيف مزرعة جديدة؟", "How do I add a new farm?"), ar("افتح تبويب «المزارع» واضغط إضافة مزرعة، ثم أدخل الاسم والموقع واربطها بالعقدة الطرفية. وإن لم يظهر الخيار فتواصل مع الدعم لتفعيله لحسابك.", "Open the Farms tab and tap Add farm, then enter its name and location and link it to an Edge Node. If the option is missing, contact support to enable it for your account.")],
    [ar("كيف أبدأ الري يدوياً؟", "How do I start irrigation manually?"), ar("من تبويب «الري» اضغط «بدء الري» وأكّد المدة والكمية. يُرسل الأمر عبر الخادم إلى المضخة، وستصلك رسالة عند اكتمال العملية.", "From the Irrigation tab tap Start irrigation and confirm the duration and volume. The command goes through the backend to the pump, and you'll be notified when it finishes.")],
    [ar("لماذا لا أرى قراءة محدثة لأحد المستشعرات؟", "Why is a sensor reading not updating?"), ar("قد يكون المستشعر خارج التغطية أو بطاريته منخفضة. افتح «حالة النظام» للتحقق من اتصاله، وإن استمرت المشكلة فتواصل مع الدعم.", "The sensor may be out of range or low on battery. Open System status to check its connection, and contact support if the problem continues.")],
    [ar("كيف أتحكم في الإشعارات التي أستلمها؟", "How do I control which notifications I receive?"), ar("من «المزيد ← الإشعارات» يمكنك تفعيل أو إيقاف إشعارات الري والتنبيهات والأمان والتقرير الأسبوعي.", "Go to More → Notifications to turn irrigation, alert, security and weekly report notifications on or off.")],
  ];
  return <>
    <Card className="hero-ai"><span className="ico tone-blue big"><Icon name="help" size={26}/></span><h2>{ar("كيف يمكننا مساعدتك؟", "How can we help?")}</h2><p className="muted">{ar("فريق الدعم متاح لمساعدتك في استخدام المنصة.", "Our support team is available to help you use the platform.")}</p></Card>
    <div className="grid-2">
      <button type="button" className="card contact" onClick={() => toast(ar("تم إرسال طلبك", "Request sent"))}><span className="ico tone-green"><Icon name="bell"/></span><strong>{ar("محادثة الدعم", "Support chat")}</strong><small>{ar("الرد خلال دقائق", "Replies in minutes")}</small></button>
      <a className="card contact" href="tel:+218912345678"><span className="ico tone-blue"><Icon name="wifi"/></span><strong>{ar("اتصل بالدعم", "Call support")}</strong><small dir="ltr">+218 91 234 5678</small></a>
    </div>
    <div><SectionTitle>{ar("الأسئلة الشائعة", "Frequently asked questions")}</SectionTitle>
      <div className="card faq">{faq.map(([q, a]) => <details key={q}><summary>{q}<Chevron/></summary><p>{a}</p></details>)}</div></div>
  </>;
}

function AboutPanel({ open }: { open: Open }) {
  const { ar } = useLang();
  return <>
    <Card className="about-hero"><span className="brand-mark big"><Icon name="leaf" size={30}/></span><h2>{ar("قطرة", "Qatra")}</h2><p className="muted">{ar("منصة الزراعة الذكية الآمنة", "Secure Smart Agriculture Platform")}</p><Pill tone="gray">Version 1.0.0</Pill></Card>
    <Card className="explain"><h3>{ar("زراعة أذكى وأكثر أماناً", "Smarter, safer agriculture")}</h3><p>{ar("منصة احترافية تجمع إنترنت الأشياء والحوسبة الطرفية والذكاء الاصطناعي لمساعدة المزارعين على اتخاذ قرارات أفضل.", "A professional platform combining IoT, Edge Computing, and AI to help farmers make better decisions.")}</p></Card>
    <List>
      <Row icon="shield" title={ar("سياسة الخصوصية", "Privacy policy")} onClick={() => open("privacy")}/>
      <Row icon="help" title={ar("الشروط والأحكام", "Terms and conditions")} onClick={() => open("terms")}/>
      <Row icon="cpu" title={ar("تراخيص المصادر المفتوحة", "Open-source licenses")} onClick={() => open("licenses")}/>
    </List>
  </>;
}

function AddFarmPanel({ farms, setFarms, setActiveFarmId, onDone }: { farms: Farm[]; setFarms: (farms: Farm[]) => void; setActiveFarmId: (id: string) => void; onDone: () => void }) {
  const { ar } = useLang();
  const toast = useToast();
  const [name, setName] = useState("");
  const [place, setPlace] = useState("");
  const [errors, setErrors] = useState<{ name?: string; place?: string }>({});
  const add = () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = ar("اسم المزرعة مطلوب", "Farm name is required");
    if (!place.trim()) next.place = ar("الموقع مطلوب", "Location is required");
    setErrors(next);
    if (Object.keys(next).length) return;
    const id = `f${Date.now()}`;
    const farm: Farm = { id, nameAr: name.trim(), nameEn: name.trim(), placeAr: place.trim(), placeEn: place.trim(), moisture: 40, temp: 27, devicesOnline: 0, devicesTotal: 0, ok: true };
    setFarms([...farms, farm]);
    setActiveFarmId(id);
    toast(ar("تمت إضافة المزرعة وتعيينها كحالية", "Farm added and set as current"));
    onDone();
  };
  return <><Banner icon="farm" title={ar("إضافة مزرعة إلى حسابك", "Add a farm to your account")} text={ar("أدخل المعلومات الأساسية. يمكن ربط الأجهزة لاحقاً عبر المسؤول.", "Enter the basic details. Devices can be linked later by your administrator.")}/>
    <Card className="form-card">
      <Field label={ar("اسم المزرعة", "Farm name")} error={errors.name}><input value={name} onChange={(e) => setName(e.target.value)} placeholder={ar("مثال: مزرعة الأمل", "e.g. Al-Amal Farm")}/></Field>
      <Field label={ar("الموقع", "Location")} error={errors.place}><input value={place} onChange={(e) => setPlace(e.target.value)} placeholder={ar("المدينة، المنطقة", "City, district")}/></Field>
      <Button variant="primary" full icon="plus" onClick={add}>{ar("إضافة المزرعة", "Add farm")}</Button>
    </Card></>;
}

function LegalPanel({ kind }: { kind: "privacy" | "terms" | "licenses" }) {
  const { ar } = useLang();
  const content = {
    privacy: [
      [ar("البيانات التي نستخدمها", "Data we use"), ar("يعرض التطبيق بيانات الحساب والمزارع والحساسات وسجل الري الواردة من الخادم المعتمد. لا يتصل التطبيق بالحساسات مباشرة.", "The app displays account, farm, sensor and irrigation data received from the approved backend. It does not connect directly to sensors.")],
      [ar("حماية البيانات", "Data protection"), ar("تُنقل الأوامر والبيانات عبر واجهة Backend API آمنة. لا تُشارك بياناتك مع أطراف أخرى من داخل التطبيق.", "Commands and data are transferred through a secure Backend API. The app does not share your data with third parties.")],
      [ar("خياراتك", "Your choices"), ar("يمكنك التحكم في الإشعارات واللغة والمظهر من الإعدادات، والتواصل مع الدعم للاستفسار عن بيانات حسابك.", "You can control notifications, language and appearance in Settings, and contact support about your account data.")],
    ],
    terms: [
      [ar("الاستخدام المصرح", "Authorized use"), ar("يُستخدم التطبيق لإدارة المزارع المخصصة لحسابك فقط. لا تشارك بيانات الدخول أو تحاول الوصول إلى مزارع غير مصرح بها.", "Use the app only for farms assigned to your account. Do not share credentials or access unauthorized farms.")],
      [ar("أوامر الري", "Irrigation commands"), ar("راجع المحصول والكمية والمدة قبل تأكيد الري. يُرسل التطبيق الأمر إلى الخادم، ويظل التنفيذ الفعلي تابعاً لحالة النظام والأجهزة.", "Review the crop, volume and duration before confirming irrigation. Commands are sent to the backend; execution depends on system and device status.")],
      [ar("دقة التوصيات", "Recommendation accuracy"), ar("توصيات الذكاء الاصطناعي أدوات مساعدة مبنية على البيانات المتاحة، ولا تغني عن خبرة المزارع أو متابعة الظروف الميدانية.", "AI recommendations are decision-support tools based on available data and do not replace farmer expertise or field checks.")],
    ],
    licenses: [
      [ar("React", "React"), "MIT License"],
      [ar("Vite", "Vite"), "MIT License"],
      [ar("Tailwind CSS", "Tailwind CSS"), "MIT License"],
      [ar("خطوط Google", "Google Fonts"), ar("مرخصة وفق تراخيص الخطوط المفتوحة الخاصة بها.", "Licensed under their respective open font licenses.")],
    ],
  }[kind];
  return <><p className="lead">{kind === "licenses" ? ar("المكونات مفتوحة المصدر المستخدمة في بناء التطبيق.", "Open-source components used to build the app.") : ar("آخر تحديث: الإصدار 1.0.0", "Last updated: version 1.0.0")}</p>
    <div className="legal-list">{content.map(([title, text]) => <Card className="legal-card" key={title}><h2>{title}</h2><p>{text}</p></Card>)}</div>
    {kind !== "licenses" && <Banner title={ar("هل لديك سؤال؟", "Have a question?")} text={ar("تواصل مع فريق الدعم للمزيد من المعلومات.", "Contact the support team for more information.")}/>}</>;
}

function LogoutPanel({ onCancel, onLogout }: { onCancel: () => void; onLogout: () => void }) {
  const { t, ar } = useLang();
  return <Card className="logout"><span className="ico tone-red big"><Icon name="logout" size={28}/></span><h2>{ar("هل تريد تسجيل الخروج؟", "Log out of your account?")}</h2><p className="muted">{ar("ستحتاج إلى تسجيل الدخول مرة أخرى للوصول إلى بيانات مزارعك.", "You will need to sign in again to access your farm data.")}</p><div className="btn-row"><Button onClick={onCancel}>{t.cancel}</Button><Button variant="danger" onClick={onLogout}>{t.logout}</Button></div></Card>;
}

function AddCropForm({ crops, onAdd }: { crops: Crop[]; onAdd: (crop: Crop) => void }) {
  const { ar } = useLang();
  const toast = useToast();
  const [newKey, setNewKey] = useState("");
  const [newName, setNewName] = useState("");
  const [newArea, setNewArea] = useState("1000");
  const [errors, setErrors] = useState<{ key?: string; name?: string; area?: string }>({});
  const add = () => {
    const next: typeof errors = {};
    const area = Number(newArea);
    if (!newKey || (newKey !== "other" && crops.some((crop) => crop.key === newKey))) next.key = ar("اختر نوع محصول متاحًا", "Choose an available crop type");
    if (newKey === "other" && !newName.trim()) next.name = ar("أدخل اسم المحصول", "Enter the crop name");
    if (!Number.isFinite(area) || area <= 0) next.area = ar("أدخل مساحة صحيحة", "Enter a valid area");
    setErrors(next);
    if (Object.keys(next).length) return;
    onAdd({ id: `c${Date.now()}`, key: newKey, custom: newKey === "other" ? newName.trim() : undefined, area, preset: "balanced" });
    setNewKey("");
    setNewName("");
    toast(ar("تمت إضافة المحصول ومسار الري", "Crop and irrigation route added"));
  };
  return <Card className="form-card">
    <Field label={ar("نوع المحصول", "Crop type")} error={errors.key}>
      <select value={newKey} onChange={(e) => setNewKey(e.target.value)}>
        <option value="" disabled>{ar("اختر نوع المحصول", "Choose a crop type")}</option>
        {PLANTS.map(([key, arName, enName]) => <option key={key} value={key} disabled={key !== "other" && crops.some((crop) => crop.key === key)}>{ar(arName, enName)}</option>)}
      </select>
    </Field>
    {newKey === "other" && <Field label={ar("اسم المحصول", "Crop name")} error={errors.name}><input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={ar("مثال: فراولة", "e.g. Strawberry")}/></Field>}
    <Field label={ar("المساحة (م²)", "Area (m²)")} error={errors.area} hint={ar("يحصل كل محصول على ثلاثة إعدادات ري جاهزة: اقتصادي، متوازن، مكثف.", "Every crop includes three ready presets: Water saver, Balanced, Intensive.")}><input type="number" min="1" inputMode="numeric" value={newArea} onChange={(e) => setNewArea(e.target.value)}/></Field>
    <Button variant="primary" full icon="plus" onClick={add}>{ar("إضافة مسار ري ومحصول", "Add irrigation route and crop")}</Button>
  </Card>;
}

function CropsPanel({ crops, setCrops, activeCropId, setActiveCropId, onAdd }: { crops: Crop[]; setCrops: (c: Crop[]) => void; activeCropId: string; setActiveCropId: (id: string) => void; onAdd: (crop: Crop) => void }) {
  const { ar, isArabic } = useLang();
  const toast = useToast();
  const remove = (id: string) => {
    const rest = crops.filter((c) => c.id !== id);
    setCrops(rest);
    if (id === activeCropId && rest[0]) setActiveCropId(rest[0].id);
    toast(ar("تم حذف المحصول", "Crop removed"));
  };
  return <>
    <p className="lead">{ar("اختر إعداد ري جاهزاً لكل محصول. المحصول النشط هو الذي يُستخدم في التوصية وبدء الري.", "Pick a ready irrigation preset for each crop. The active crop is used for recommendations and starting irrigation.")}</p>
    <div className="crop-list">{crops.map((crop) => {
      const presets = getPresets(crop.key);
      const cur = activePreset(crop);
      const active = crop.id === activeCropId;
      return <Card key={crop.id} className={`crop ${active ? "active" : ""}`}>
        <div className="card-head"><span className="ico tone-green"><Icon name="leaf"/></span><div className="grow"><h3>{cropName(crop, isArabic)}</h3><p className="muted">{crop.area.toLocaleString()} {ar("م²", "m²")}</p></div>{active && <Pill dot>{ar("نشط", "Active")}</Pill>}</div>
        <Segmented label={ar("إعدادات الري الجاهزة", "Ready irrigation presets")} value={cur.id} onChange={(preset) => setCrops(crops.map((c) => c.id === crop.id ? { ...c, preset } : c))} options={presets.map((p) => ({ value: p.id, label: isArabic ? p.ar : p.en }))}/>
        <p className="muted">{isArabic ? cur.dAr : cur.dEn}</p>
        <div className="mini-stats"><div><small>{ar("حد الرطوبة", "Moisture limit")}</small><strong>{cur.threshold}%</strong></div><div><small>{ar("المياه", "Water")}</small><strong>{liters(cur.liters, isArabic)}</strong></div><div><small>{ar("المدة", "Duration")}</small><strong>{cur.minutes} {ar("د", "min")}</strong></div></div>
        {(!active || crops.length > 1) && <div className="btn-row">{!active && <Button icon="check" onClick={() => setActiveCropId(crop.id)}>{ar("تعيين كنشط", "Set as active")}</Button>}{crops.length > 1 && <Button variant="ghost" icon="close" className="danger-text" onClick={() => remove(crop.id)}>{ar("حذف", "Remove")}</Button>}</div>}
      </Card>;
    })}</div>
    <div><SectionTitle>{ar("إضافة مسار ري ومحصول", "Add irrigation route and crop")}</SectionTitle>
      <AddCropForm crops={crops} onAdd={onAdd}/>
    </div>
  </>;
}

/* ---------- Shell ---------- */

export type DetailProps = {
  panel: Exclude<Panel, null>; setPanel: Open; onHome: () => void; onLogout: () => void;
  crops: Crop[]; setCrops: (c: Crop[]) => void; activeCropId: string; setActiveCropId: (id: string) => void;
  alertId: number; isDark: boolean; toggleTheme: () => void; onLanguage: () => void;
  farms: Farm[]; setFarms: (farms: Farm[]) => void; selectedFarm: Farm; setActiveFarmId: (id: string) => void;
  history: IrrigationRecord[];
};

export function DetailPanel(p: DetailProps) {
  const { t, ar } = useLang();
  const activeCrop = p.crops.find((c) => c.id === p.activeCropId) ?? p.crops[0];
  const addCrop = (crop: Crop) => {
    p.setCrops([...p.crops, crop]);
    p.setActiveCropId(crop.id);
    if (p.panel === "addCropRoute") p.setPanel(null);
  };
  const titles: Record<Exclude<Panel, null>, string> = {
    farm: t.farmDetails, sensors: t.sensors, water: t.waterUsage, system: t.system, ai: t.ai, history: t.history,
    alert: ar("تفاصيل التنبيه", "Alert details"), profile: t.profile, settings: t.settings, notifications: t.notifications,
    support: t.support, workflow: ar("آلية عمل النظام", "How the system works"), about: t.about, logout: t.logout,
    crops: ar("المحاصيل وإعدادات الري", "Crops & irrigation presets"), addFarm: ar("إضافة مزرعة", "Add farm"),
    addCropRoute: ar("إضافة مسار ري ومحصول", "Add irrigation route and crop"),
    privacy: ar("سياسة الخصوصية", "Privacy policy"), terms: ar("الشروط والأحكام", "Terms and conditions"), licenses: ar("تراخيص المصادر المفتوحة", "Open-source licenses"),
  };
  let content: ReactNode;
  switch (p.panel) {
    case "sensors": content = <SensorsPanel/>; break;
    case "water": content = <WaterPanel/>; break;
    case "system": content = <SystemPanel/>; break;
    case "ai": content = <AiPanel crops={p.crops} activeCrop={activeCrop} setCrops={p.setCrops} setActiveCropId={p.setActiveCropId} open={p.setPanel}/>; break;
    case "farm": content = <FarmPanel open={p.setPanel} farm={p.selectedFarm}/>; break;
    case "history": content = <HistoryPanel records={p.history}/>; break;
    case "alert": content = <AlertPanel alertId={p.alertId} open={p.setPanel}/>; break;
    case "profile": content = <ProfilePanel/>; break;
    case "settings": content = <SettingsPanel isDark={p.isDark} toggleTheme={p.toggleTheme} onLanguage={p.onLanguage} farm={p.selectedFarm}/>; break;
    case "notifications": content = <NotificationsPanel/>; break;
    case "workflow": content = <WorkflowPanel/>; break;
    case "support": content = <SupportPanel/>; break;
    case "about": content = <AboutPanel open={p.setPanel}/>; break;
    case "crops": content = <CropsPanel crops={p.crops} setCrops={p.setCrops} activeCropId={p.activeCropId} setActiveCropId={p.setActiveCropId} onAdd={addCrop}/>; break;
    case "addCropRoute": content = <AddCropForm crops={p.crops} onAdd={addCrop}/>; break;
    case "addFarm": content = <AddFarmPanel farms={p.farms} setFarms={p.setFarms} setActiveFarmId={p.setActiveFarmId} onDone={() => p.setPanel(null)}/>; break;
    case "privacy": content = <LegalPanel kind="privacy"/>; break;
    case "terms": content = <LegalPanel kind="terms"/>; break;
    case "licenses": content = <LegalPanel kind="licenses"/>; break;
    default: content = <LogoutPanel onCancel={() => p.setPanel(null)} onLogout={p.onLogout}/>;
  }
  return <div className="detail" role="dialog" aria-modal="true" aria-label={titles[p.panel]}>
    <header className="detail-bar">
      <button type="button" className="icon-btn back" aria-label={ar("رجوع", "Back")} onClick={() => p.setPanel(["privacy", "terms", "licenses"].includes(p.panel) ? "about" : null)}><Chevron/></button>
      <h1>{titles[p.panel]}</h1>
      <button type="button" className="icon-btn" aria-label={t.home} title={t.home} onClick={p.onHome}><Icon name="home" size={20}/></button>
    </header>
    <div className="detail-body">{content}</div>
  </div>;
}
