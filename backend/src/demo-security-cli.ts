/**
 * DEMO security data for a presentation. The attacks are real requests pushed through this app's own pipeline (IDS -> case -> playbook -> sealed evidence), from
 * documentation-only addresses (TEST-NET, RFC 5737), against a throw-away demo account. Nothing leaves this machine.
 *    npm run demo:security                 fills an empty security database (refuses when cases already exist)
 *    npm run demo:security -- --live       sends a few harmless attack-shaped requests to the API on localhost, to watch the live feed react
 */
import { randomBytes } from "node:crypto";
import { loadConfig } from "./config.js";
import { connectDb, disconnectDb } from "./db.js";
import { hashPassword } from "./security/passwords.js";

const cfg = loadConfig();
if (cfg.NODE_ENV === "production") { console.error("refused: demo data is for development only"); process.exit(1); }
const SQLI = "/api/v1/farms?q=%27%20UNION%20SELECT%20NULL%2Cusername%2Cpassword%20FROM%20users--";
const XSS = "/api/v1/farms?q=%3Cscript%3Ealert(document.cookie)%3C%2Fscript%3E";
const TRAVERSAL = "/api/v1/files?path=..%2F..%2F..%2Fetc%2Fpasswd";

if (process.argv.includes("--live")) {
  const base = `http://127.0.0.1:${process.env.PORT ?? 8000}`;   // loopback only, by design
  for (const u of [SQLI, XSS, TRAVERSAL]) { const r = await fetch(base + u); console.log(r.status, decodeURIComponent(u).slice(0, 80)); await new Promise((s) => setTimeout(s, 1500)); }
  for (let i = 0; i < 6; i++) await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "nobody@example.com", password: "wrong-guess" }) });
  console.log("brute force: 6 failed logins");
  process.exit(0);
}

const { buildApp } = await import("./app.js");
const { Device, IdsDetection, PentestReport, SecurityCase, CaseTimeline, User } = await import("./models/index.js");
const { generateReport } = await import("./forensics/report.js");
await connectDb(cfg.MONGO_URL);
if (await SecurityCase.exists({})) { console.log("security cases already exist: nothing changed"); await disconnectDb(); process.exit(0); }
const officer = await User.findOne({ role: "super_admin" });
if (!officer) { console.error("run `npm run seed` first"); await disconnectDb(); process.exit(1); }

const app = buildApp({ ...cfg, WEATHER_ENABLED: false });
await app.ready();
await app.models.reload();
await app.security.ensureLoaded();
const hit = (ip: string, url: string, o: { method?: "GET" | "POST"; json?: object; ua?: string; token?: string } = {}) => app.inject({ method: o.method ?? "GET", url, payload: o.json, remoteAddress: ip,
  headers: { "user-agent": o.ua ?? "Mozilla/5.0", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) } });

// earlier days: detections only (no case, no evidence), so the trend chart has a history. Marked features.demo.
const DAY = 86_400_000, past: object[] = [];
const kinds = [["brute_force", "rule", "medium"], ["suspicious_api", "signature", "medium"], ["port_scan", "flow_model", "medium"], ["sql_injection", "http_model", "high"], ["xss", "signature", "high"]] as const;
for (let d = 1; d <= 13; d++) for (let i = 0; i < 1 + ((d * 7) % 5); i++) {
  const [label, detector, severity] = kinds[(d + i * 2) % kinds.length]!;
  past.push({ label, detector, severity, confidence: detector === "rule" ? 1 : 0.86 + ((d + i) % 12) / 100, src_ip: `198.51.100.${10 + ((d * 3 + i) % 9)}`, target_kind: "endpoint", target_ref: "/api/v1/auth/login", features: { demo: true }, created_at: new Date(Date.now() - d * DAY - i * 3_700_000) });
}
await IdsDetection.insertMany(past);

const victim = await User.findOneAndUpdate({ email: "demo-target@example.com" }, { $setOnInsert: { full_name: "حساب تجريبي (هدف الهجوم)", role: "farmer", password_hash: await hashPassword(randomBytes(24).toString("base64")) } }, { upsert: true, returnDocument: "after" });
for (let i = 0; i < 7; i++) await hit("203.0.113.21", "/api/v1/auth/login", { method: "POST", json: { email: victim.email, password: `guess-${i}` }, ua: "python-requests/2.32" });
await app.security.drain();
await hit("203.0.113.7", SQLI, { ua: "sqlmap/1.8" });
await app.security.drain();
await hit("203.0.113.45", XSS);
await app.security.drain();
await hit("198.51.100.77", TRAVERSAL, { ua: "Nikto/2.5" });
await app.security.drain();
for (let i = 0; i < Number(app.security.cfg("invalid_token_threshold")) + 1; i++) await hit("192.0.2.60", "/api/v1/farms", { token: "forged.jwt.value", ua: "curl/8.6" });
await app.security.drain();
await Promise.all(Array.from({ length: Number(app.security.cfg("dos_rps")) + 25 }, () => hit("192.0.2.150", "/api/v1/health", { ua: "ab/2.3" })));
await app.security.drain();
await app.security.onFlowDetection("port_scan", 0.96, "192.0.2.99", "gateway", { dst_ports: 412, duration_s: 9, syn_ratio: 0.98 });
await app.security.onEvent({ event_type: "mqtt_unknown_client", ip: "192.0.2.33", raw: { client_id: "esp32-unknown-01", topic: "farms/+/telemetry" } });
const ctl = await Device.findOne({ trust_status: "approved" });
if (ctl) await app.security.onSensorAnomaly({ device_id: ctl.id, kind: "soil_moisture", value: 4, reason: "impossible_jump" });
await app.security.drain();

// two cases already worked on by the officer: one closed with a report, one under investigation
const step = async (c: any, to: string) => { await CaseTimeline.create({ case_id: c.id, kind: "status_change", description: `${c.status} ← ${to}`, actor_id: officer.id }); c.status = to; };   // eslint-disable-line @typescript-eslint/no-explicit-any
const done = await SecurityCase.findOne({ attack_type: "sql_injection" });
if (done) {
  done.assigned_to = officer.id;
  for (const s of ["investigating", "contained", "eradicated", "recovered"]) await step(done, s);
  done.summary = "طلب GET على ‎/farms يحمل حقن UNION SELECT لسحب جدول المستخدمين. كشفه الـ IDS وحُجب المصدر تلقائياً.";
  done.root_cause = "محاولة خارجية آلية (sqlmap). لم تنجح: الواجهة تستعمل MongoDB باستعلامات مُتحقق منها بـ Zod، والطلب رُفض 401.";
  done.lessons_learned = "إبقاء التوقيعات مع النموذج، ومراجعة سجل الطلبات للعنوان نفسه قبل انتهاء الحجب.";
  await step(done, "closed"); done.closed_at = new Date(); done.closed_by = officer.id; await done.save();
  await generateReport(app.vault, done, officer.id, "127.0.0.1");
}
const busy = await SecurityCase.findOne({ attack_type: "brute_force" });
if (busy) { busy.assigned_to = officer.id; await step(busy, "investigating"); await busy.save(); await CaseTimeline.create({ case_id: busy.id, kind: "note", description: "المحاولات كلها من عنوان واحد وعلى حساب واحد؛ لا يوجد دخول ناجح بعدها.", actor_id: officer.id }); }

// findings that are true of this project today (docs/thesis/CHANGES_AR.md); no invented CVSS scores
if (!(await PentestReport.exists({}))) await PentestReport.create({ title: "مراجعة أمنية داخلية أولية", scope: "واجهة API واللوحات والبوابة", methodology: "OWASP API Security Top 10 (مراجعة كود)", tools: "مراجعة يدوية", performed_at: new Date(), performed_by: officer.id, findings: [
  { title: "المصادقة الثنائية اختيارية لحساب المشرف", severity: "medium", cvss: null, component: "auth", description: "الأدمن يقدر يدخل بكلمة المرور فقط.", recommendation: "إلزام الأدمن بـ TOTP مثل مشرف الأمن.", status: "open" },
  { title: "أوامر الصمامات عبر MQTT بلا توقيع HMAC", severity: "medium", cvss: null, component: "mqtt", description: "الحماية الحالية TLS وصلاحيات ACL فقط.", recommendation: "توقيع كل أمر بمفتاح الجهاز مع طابع زمني.", status: "in_progress" },
  { title: "زر تخطي تسجيل الدخول في نسخة التطوير", severity: "low", cvss: null, component: "dashboards / mobile", description: "موجود في خادم التطوير فقط ولا يدخل نسخة الإنتاج.", recommendation: "حذفه قبل التسليم.", status: "accepted" }] });

console.log(`security demo ready: ${await SecurityCase.countDocuments()} cases, ${await IdsDetection.countDocuments()} detections`);
await app.close();
await disconnectDb();
