#!/usr/bin/env python3
"""Builds docs/Qatra_Architecture_AR.pdf (Arabic, RTL): the whole structure of Qatra from the interface down to the infrastructure.
Run with the backend venv (reportlab + arabic-reshaper + python-bidi):  backend/.venv/bin/python scripts/make_architecture_pdf.py"""
import sys
from pathlib import Path

import arabic_reshaper
from bidi.algorithm import get_display
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parents[1] / "docs" / "Qatra_Architecture_AR.pdf"
FONTS = ["/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
font = next((f for f in FONTS if Path(f).exists()), None) or sys.exit("no Arabic-capable font found")
pdfmetrics.registerFont(TTFont("F", font))
MONO = "Courier"

W, H = A4
M = 42
GREEN, DARK, MUTED, LINE, SOFT = HexColor("#265A52"), HexColor("#16322d"), HexColor("#5b6b67"), HexColor("#cfd9d6"), HexColor("#eef4f2")
reshaper = arabic_reshaper.ArabicReshaper({"delete_harakat": True})


def shape(s: str) -> str:
    return get_display(reshaper.reshape(s))


class Doc:
    def __init__(self):
        self.c = canvas.Canvas(str(OUT), pagesize=A4)
        self.c.setTitle("قطرة — البنية الكاملة للنظام")
        self.c.setAuthor("Qatra")
        self.page = 0
        self.y = 0
        self.toc: list[tuple[str, int]] = []
        self.new_page()

    # ---- pages
    def new_page(self):
        if self.page:
            self.footer()
            self.c.showPage()
        self.page += 1
        self.y = H - M - 10

    def footer(self):
        self.c.setFont("F", 8)
        self.c.setFillColor(MUTED)
        self.c.drawCentredString(W / 2, 22, shape(f"قطرة — البنية الكاملة للنظام  ·  صفحة {self.page}"))

    def need(self, h):
        if self.y - h < M + 14:
            self.new_page()

    # ---- text
    def wrap(self, text, size, width, fname="F"):
        words, lines, cur = text.split(), [], ""
        for w in words:
            t = (cur + " " + w).strip()
            if pdfmetrics.stringWidth(shape(t), fname, size) <= width or not cur:
                cur = t
            else:
                lines.append(cur)
                cur = w
        if cur:
            lines.append(cur)
        return lines or [""]

    def text(self, s, size=10.5, color=DARK, width=None, indent=0, lead=None, fname="F", align="r", x_right=None):
        width = width or (W - 2 * M - indent)
        lead = lead or size * 1.65
        xr = x_right if x_right is not None else W - M - indent
        for ln in self.wrap(s, size, width, fname):
            self.need(lead)
            self.c.setFont(fname, size)
            self.c.setFillColor(color)
            sh = shape(ln)
            if align == "r":
                self.c.drawRightString(xr, self.y, sh)
            else:
                self.c.drawString(xr - width, self.y, sh)
            self.y -= lead

    def h1(self, s):
        self.new_page()
        self.toc.append((s, self.page))
        self.c.setFillColor(GREEN)
        self.c.roundRect(M, self.y - 12, W - 2 * M, 34, 8, fill=1, stroke=0)
        self.c.setFillColor(white)
        self.c.setFont("F", 17)
        self.c.drawRightString(W - M - 14, self.y - 1, shape(s))
        self.y -= 46

    def h2(self, s):
        self.need(40)
        self.y -= 8
        self.c.setFillColor(GREEN)
        self.c.setFont("F", 13)
        self.c.drawRightString(W - M, self.y, shape(s))
        self.c.setStrokeColor(GREEN)
        self.c.setLineWidth(1.2)
        self.c.line(M, self.y - 5, W - M, self.y - 5)
        self.y -= 22

    def p(self, s, **k):
        self.text(s, **k)
        self.y -= 3

    def bullets(self, items, size=10.5):
        for it in items:
            lines = self.wrap(it, size, W - 2 * M - 16)
            self.need(size * 1.65 * min(len(lines), 2))
            self.c.setFillColor(GREEN)
            self.c.circle(W - M - 4, self.y + 3.2, 2, fill=1, stroke=0)
            self.text(it, size=size, indent=16)
        self.y -= 3

    def code(self, lines):
        size, lead = 8.6, 11.5
        h = len(lines) * lead + 12
        self.need(h)
        self.c.setFillColor(SOFT)
        self.c.setStrokeColor(LINE)
        self.c.roundRect(M, self.y - h + 8, W - 2 * M, h, 6, fill=1, stroke=1)
        self.c.setFillColor(DARK)
        self.c.setFont(MONO, size)
        yy = self.y - 4
        for ln in lines:
            self.c.drawString(M + 10, yy, ln)
            yy -= lead
        self.y -= h + 4

    # ---- table (RTL: first column on the right)
    def table(self, header, rows, widths, size=9):
        tot = sum(widths)
        widths = [w * (W - 2 * M) / tot for w in widths]

        def cell_lines(t, w, fname="F"):
            return self.wrap(t, size, w - 10, fname)

        def draw_row(cells, head=False):
            lines = [cell_lines(t, w) for t, w in zip(cells, widths)]
            lead = size * 1.55
            h = max(len(l) for l in lines) * lead + 9
            if self.y - h < M + 14:
                self.new_page()
                draw_row(header, True) if not head else None
            x_right = W - M
            top = self.y + 6
            for i, (ls, w) in enumerate(zip(lines, widths)):
                x0 = x_right - w
                self.c.setStrokeColor(LINE)
                self.c.setLineWidth(.6)
                self.c.setFillColor(GREEN if head else white)
                self.c.rect(x0, top - h, w, h, fill=1, stroke=1)
                self.c.setFillColor(white if head else DARK)
                self.c.setFont("F", size)
                yy = top - 4 - size
                for ln in ls:
                    self.c.drawRightString(x_right - 5, yy, shape(ln))
                    yy -= lead
                x_right -= w
            self.y -= h

        draw_row(header, True)
        for i, r in enumerate(rows):
            draw_row(r)
        self.y -= 10

    # ---- layered diagram
    def layers(self, layers):
        bh, gap = 50, 12
        self.need(len(layers) * (bh + gap))
        for i, (title, body, shade) in enumerate(layers):
            y0 = self.y - bh
            self.c.setFillColor(HexColor(shade))
            self.c.setStrokeColor(GREEN)
            self.c.setLineWidth(1)
            self.c.roundRect(M, y0, W - 2 * M, bh, 8, fill=1, stroke=1)
            self.c.setFillColor(GREEN)
            self.c.setFont("F", 11.5)
            self.c.drawRightString(W - M - 12, y0 + bh - 18, shape(title))
            self.c.setFillColor(DARK)
            self.c.setFont("F", 8.8)
            for j, ln in enumerate(self.wrap(body, 8.8, W - 2 * M - 24)[:2]):
                self.c.drawRightString(W - M - 12, y0 + bh - 33 - j * 11, shape(ln))
            self.y = y0
            if i < len(layers) - 1:
                self.c.setFillColor(GREEN)
                cx = W / 2
                t = self.c.beginPath()
                t.moveTo(cx - 6, y0 - 2); t.lineTo(cx + 6, y0 - 2); t.lineTo(cx, y0 - gap + 2); t.close()
                self.c.drawPath(t, fill=1, stroke=0)
                self.y -= gap
        self.y -= 14

    def finish(self):
        self.footer()
        self.c.save()


d = Doc()
c = d.c

# ------------------------------------------------------------------ cover
c.setFillColor(GREEN)
c.rect(0, H - 300, W, 300, fill=1, stroke=0)
c.setFillColor(white)
c.setFont("F", 44)
c.drawCentredString(W / 2, H - 130, shape("قطرة"))
c.setFont("F", 17)
c.drawCentredString(W / 2, H - 175, shape("منصة ري ذكي وآمن"))
c.setFont("F", 13)
c.drawCentredString(W / 2, H - 215, shape("البنية الكاملة للنظام: من الواجهة إلى البنية التحتية"))
c.setFont("Helvetica", 11)
c.drawCentredString(W / 2, H - 250, "Qatra — Secure Smart Irrigation Platform")
d.y = H - 340
d.p("مشروع تخرج (ليبيا). يربط حساسات في الأرض ببوابة محلية تقرر الري بالذكاء الاصطناعي، وبسحابة وتطبيقات ولوحات تحكم، مع طبقة أمن سيبراني كاملة (كشف تسلل، حالات، أدلة جنائية مشفّرة وتقارير).", size=11.5)
d.p("يشرح هذا الملف: كيف بُني النظام، الأدوات واللغات المستخدمة، وكيف تتصل أجزاؤه ببعضها، مرتّباً من أعلى طبقة (الواجهات) إلى أسفلها (البنية التحتية والأجهزة).", size=11.5)
d.y -= 6
d.h2("ملخص بالأرقام")
d.table(["البند", "القيمة"], [
    ["التطبيقات للمستخدم", "3: تطبيق المزارع (Flutter) + لوحة الأدمن + لوحة الأمن (React)"],
    ["اللغات", "Python · Dart · TypeScript · C++ (ESP32) · SQL · Bash · YAML"],
    ["جداول قاعدة البيانات", "41 جدول (هوية 5، زراعة 18، أمن 15، نماذج ذكاء 3)"],
    ["الأدوار", "farmer · admin · super_admin (مع MFA إجباري للأخير)"],
    ["الاختبارات الآلية", "باك إند 83 · بوابة 67 · فلاتر 26 · داشبورد أدمن 7 · داشبورد أمن 6 · نماذج ml 5"],
    ["المراحل المنفذة", "9 مراحل: الأساس، IoT+Edge، الزراعة+AI، تطبيق المزارع، الأدمن، الأمن، الأدلة، لوحة الأمن، القياس والتقوية"],
], [1.1, 3.4])
d.p("تاريخ الإصدار: 2026-12-12.", size=9.5, color=MUTED)

# ------------------------------------------------------------------ TOC placeholder page
d.new_page()
toc_page = d.page
d.y = H - M - 10
import json
TOC_FILE = Path("/tmp/qatra_toc.json") if False else OUT.with_suffix(".toc.json")
d.c.setFillColor(GREEN)
d.c.setFont("F", 20)
d.c.drawRightString(W - M, d.y - 6, shape("المحتويات"))
d.y -= 40
if TOC_FILE.exists():
    for title, pg in json.loads(TOC_FILE.read_text()):
        d.c.setFillColor(DARK)
        d.c.setFont("F", 12)
        d.c.drawRightString(W - M, d.y, shape(title))
        d.c.drawString(M, d.y, str(pg))
        d.c.setStrokeColor(LINE)
        d.c.setDash(1, 3)
        d.c.line(M + 30, d.y + 3, W - M - pdfmetrics.stringWidth(shape(title), "F", 12) - 10, d.y + 3)
        d.c.setDash()
        d.y -= 26

# ------------------------------------------------------------------ 0 overview
d.h1("الفصل 1: الصورة العامة")
d.p("النظام ست طبقات. كل طبقة تكلّم التي تحتها فقط، وكل اتصال بين طبقتين له بروتوكول ومصادقة محددة (راجع فصل «طرق التوصيل»).")
d.layers([
    ("طبقة الواجهات", "تطبيق المزارع (Flutter: iOS/Android/Web) · لوحة الأدمن (React) · لوحة الأمن (React)", "#eaf3f0"),
    ("طبقة الـ API السحابي", "FastAPI (Python): مصادقة JWT، صلاحيات RBAC، WebSocket مباشر، طابور أوامر الري، وسطاء الأمن (middleware)", "#e2eeea"),
    ("طبقة البيانات والذكاء والأمن", "PostgreSQL 16 (و SQLite للتطوير) · محرك الكشف IDS · قواعد الاستجابة · خزنة الأدلة المشفرة · نماذج التعلّم الآلي", "#d9e8e3"),
    ("طبقة الحافة (Edge)", "بوابة Banana Pi BPI-M5: Python، قرار الري، نماذج الذكاء، تحكم الصمامات (libgpiod)، قاعدة SQLite محلية", "#d0e2dc"),
    ("طبقة الاتصال اللاسلكي", "وسيط MQTT (Mosquitto) على TLS، المنفذ 8883، وصول لكل جهاز بصلاحيات محدودة", "#c7dcd5"),
    ("طبقة الأجهزة", "ESP32 + حساس رطوبة تربة + DHT11 + ريلاي + صمامات سولينويد + مضخة", "#bed6ce"),
], )
d.p("تدفق البيانات الأساسي: الحساس ← MQTT ← البوابة (تقرر وتسقي محلياً حتى لو انقطع الإنترنت) ← مزامنة إلى السحابة ← التطبيقات واللوحات. والأوامر اليدوية تسير بالاتجاه المعاكس: التطبيق ← السحابة ← (البوابة تسحبها) ← الصمام.")
d.p("مبدأ تصميمي مهم: الري لا يعتمد على الإنترنت. البوابة تتخذ القرار محلياً، والسحابة للعرض والإدارة والأمن والمزامنة.")

# ------------------------------------------------------------------ 2 interfaces
d.h1("الفصل 2: طبقة الواجهات")
d.h2("2.1 تطبيق المزارع (mobile/)")
d.table(["العنصر", "التفصيل"], [
    ["اللغة والإطار", "Dart 3.10 + Flutter 3.38 (يبني لـ iOS وAndroid والويب من كود واحد)"],
    ["إدارة الحالة", "Riverpod 2 (AsyncNotifier / Provider): حالة المزارع والمناطق والإشعارات والمصادقة"],
    ["التنقل", "go_router 14: مسارات + StatefulShellRoute للتبويبات الخمسة؛ إعادة توجيه تلقائية حسب حالة الدخول"],
    ["الشبكة", "dio 5: عميل HTTP مع interceptor يجدد التوكن مرة واحدة عند 401 ويعيد الطلب؛ web_socket_channel للبث المباشر"],
    ["التخزين", "flutter_secure_storage (Keychain / Keystore) لتوكن التجديد؛ shared_preferences للغة والمظهر وكاش القراءة دون اتصال"],
    ["الرسوم", "fl_chart: منحنى الرطوبة والتنبؤ واستهلاك المياه"],
    ["اللغات", "ملفات ARB (عربي أولاً + إنجليزي) تُولَّد منها AppLocalizations؛ RTL كامل؛ أرقام غربية؛ توقيت طرابلس UTC+2 ثابت"],
    ["الإشعارات", "FCM للدفع (حالياً stub: يسجّل فقط) + قائمة إشعارات داخل التطبيق"],
], [1, 3.6])
d.h2("بنية المجلدات (lib/)")
d.code([
    "lib/",
    "  main.dart            entry point + ProviderScope",
    "  app_router.dart      routes + floating bottom bar",
    "  core/                api_client, token interceptor, theme, format, live (WebSocket),",
    "                       floating_nav, ui/widgets, storage/",
    "  features/",
    "    auth/              login + session",
    "    farms/             home, farms, models/providers/api",
    "    zones/             zone card, details, charts, zone form",
    "    irrigation/        Irrigation tab (the only control place) + water usage",
    "    alerts/            alerts + simple-explain sheet",
    "    more/              account, password, sessions",
    "  l10n/                app_ar.arb / app_en.arb + generated code",
])
d.h2("2.2 لوحتا التحكم (dashboards/)")
d.p("مساحة عمل npm واحدة (workspaces) فيها تطبيقان وحزمتان مشتركتان، حتى لا يتكرر الكود:")
d.table(["الجزء", "الدور", "المنفذ (تطوير)"], [
    ["admin/", "لوحة الأدمن: المزارعون، المزارع والمناطق، كتالوج FAO، الأجهزة، الجداول، نموذج الري، التقارير", "5173"],
    ["security/", "لوحة الأمن (super_admin): بث مباشر للهجمات، القضايا والأدلة والتقارير، حجب IP، ثقة الأجهزة، سجل التدقيق، نماذج IDS", "5174"],
    ["packages/api-client", "عميل HTTP مشترك: التوكن في الذاكرة، تجديد تلقائي، رسائل خطأ عربية، تنزيل ملفات", "—"],
    ["packages/ui", "مكونات مشتركة: Card, Table, Badge, Pager, أدوات التنسيق والتواريخ", "—"],
], [1.2, 3.6, 0.9])
d.table(["الأداة", "الاستخدام"], [
    ["React 18 + TypeScript 5", "الواجهة وأنواع البيانات"],
    ["Vite 5", "التطوير والبناء (مع بروكسي للـ API)"],
    ["Tailwind CSS 3 (RTL)", "التنسيق، يدعم الاتجاه من اليمين"],
    ["TanStack Query 5", "جلب البيانات والكاش وإعادة التحديث"],
    ["React Router 7", "التوجيه (رُفع من 6 لسد ثغرات npm audit)"],
    ["Recharts", "الرسوم البيانية (منها مقارنة edge/cloud)"],
    ["Vitest + Testing Library + jsdom", "اختبارات الواجهة"],
], [1.4, 3])
d.p("الأمان في اللوحات: توكن الدخول في الذاكرة فقط، وتوكن التجديد في كوكي httpOnly عبر الترويسة X-Client: web؛ الصلاحيات تُفرض في الباك إند وليس بإخفاء القوائم؛ لوحة الأمن تتطلب MFA (TOTP).")

# ------------------------------------------------------------------ 3 backend
d.h1("الفصل 3: الـ API السحابي (backend/)")
d.table(["العنصر", "التفصيل"], [
    ["اللغة والإطار", "Python 3.12+ و FastAPI (غير متزامن بالكامل) خلف uvicorn، المنفذ 8000، المسار الأساسي /api/v1"],
    ["التحقق من البيانات", "Pydantic v2 + pydantic-settings (الإعدادات من .env فقط)"],
    ["قاعدة البيانات", "SQLAlchemy 2 (async) + Alembic؛ asyncpg لـ PostgreSQL، aiosqlite للتطوير والاختبار"],
    ["كلمات المرور", "Argon2id (argon2-cffi)"],
    ["الجلسات", "JWT بتوقيع EdDSA (pyjwt + cryptography)، access 15 دقيقة، refresh 7 أيام مع تدوير وكشف إعادة الاستخدام"],
    ["MFA", "TOTP (pyotp) إجباري لـ super_admin"],
    ["PDF", "reportlab + arabic-reshaper + python-bidi لتقارير الأدلة"],
    ["HTTP صادر", "httpx (للمساعد الذكي الاختياري)"],
], [1, 3.6])
d.h2("بنية الكود (app/)")
d.code([
    "app/",
    "  main.py            app factory + middleware (IP block, size limit, audit, headers, request log)",
    "  api/               auth, farms (farms/zones/irrigation/notifications), admin, edge (gateway),",
    "                     security, security_core, security_forensics, ws (WebSocket), deps (RBAC)",
    "  services/          auth, audit (hash chain), events, hub (WebSocket), push (FCM), benchmarks,"
    "                     explain",
    "  ids/               engine, rules, http_model, flow_model, signatures, response (reversible actions)",
    "  forensics/         keystore, vault (AES-256-GCM), custody (chain of custody), report (PDF), applog",
    "  models/            identity, agri, security, ml  (41 tables)",
    "  db/                sessions, base, append-only triggers",
    "  seed.py, cli_models.py, cli_benchmark.py",
])
d.h2("مجموعات الـ API")
d.table(["المجموعة", "من يستدعيها", "المحتوى"], [
    ["/auth/*", "الجميع", "دخول، MFA، تجديد، خروج، جلسات، كلمة المرور"],
    ["/farms, /zones, /notifications", "farmer", "بيانات المزارع، قراءات، توصيات، ري يدوي، إشعارات وشرحها"],
    ["/admin/*", "admin", "إدارة الزراعة: مستخدمون، مزارع، محاصيل، أجهزة، جداول، نماذج، تقارير"],
    ["/security/*", "super_admin", "أحداث، كشوفات، قضايا، أدلة، حجب IP، جلسات، أجهزة، تدقيق، نماذج IDS، benchmarks"],
    ["/edge/*", "البوابة فقط", "مزامنة القراءات والأحداث والأوامر، تحميل النماذج، قائمة الحجب"],
    ["/ws", "التطبيقات", "اتصال WebSocket واحد دائم؛ قنوات farm:/zone:/security"],
], [1.2, 0.9, 3.4])
d.h2("الصلاحيات (RBAC)")
d.bullets([
    "farmer: مزارعه ومناطقه فقط (أي مورد غيره يردّ 404 وليس 403 لتجنب كشف وجوده).",
    "admin: كل الزراعة. ممنوع عليه: الأمن، الأدلة، IDS، التدقيق، حجب IP، بيانات اعتماد الأجهزة، إدارة الأدمن.",
    "super_admin: كل الأمن. ممنوع عليه: تعديل بيانات الزراعة أو تشغيل الري.",
    "اختبار آلي يتأكد أن كل route له dependency للمصادقة صريح، وإلا يفشل البناء.",
])
d.h2("ما يحدث لكل طلب (middleware)")
d.bullets([
    "رفض الحجم الزائد (حتى لو لم يُرسل Content-Length).",
    "فحص حجب IP وتحديد المعدل (داخل الذاكرة) قبل أي معالجة.",
    "ترويسات الأمان: CSP، HSTS، X-Frame-Options، Referrer-Policy، Cache-Control: no-store.",
    "تسجيل الطلب في api_request_logs، وتحليله بعد الرد (لا يبطئ المستخدم) بمحرك الكشف.",
    "كل كتابة تحت /admin و /security تُسجَّل في audit_logs بسلسلة هاش (أي تعديل يكسرها فيُكشف).",
])

# ------------------------------------------------------------------ 4 data
d.h1("الفصل 4: طبقة البيانات")
d.table(["العنصر", "التفصيل"], [
    ["المحرك", "PostgreSQL 16 (+ Timescale للسلاسل الزمنية) في الإنتاج؛ SQLite (WAL) للتطوير والاختبار والبوابة"],
    ["التهجير", "Alembic: 5 إصدارات (0001 الأساس، 0002 المزامنة، 0003 أوامر الري، 0004 كاشف التوقيعات، 0005 طلب مساعدة)، كل واحد ملف SQL + غلاف Python"],
    ["المفاتيح", "UUID لكل جدول؛ created_at/updated_at؛ حذف ناعم حيث يلزم؛ enum عبر VARCHAR + CHECK (قابل للنقل)"],
    ["Redis", "موجود في docker-compose لكن الكود لا يستخدمه بعد (محدد المعدل في الذاكرة): بند مؤجل"],
], [1, 3.6])
d.table(["المجال", "الجداول الرئيسية"], [
    ["الهوية (5)", "users، sessions، login_attempts، mfa، push_tokens"],
    ["الزراعة (18)", "farms، zones، crops (28 محصول FAO، المفعّل طماطم وبطاطا)، sensors، sensor_readings، devices، edge_gateways، valves، pumps، irrigation_events، irrigation_schedules، irrigation_commands، predictions، alerts، notifications ..."],
    ["الأمن (15)", "security_events، ids_detections، security_cases، case_timeline، response_actions، blocked_ips، evidence، chain_of_custody، forensic_reports، encryption_keys، audit_logs، api_request_logs، pentest_reports، security_settings ..."],
    ["الذكاء (3)", "ml_models، inference_benchmarks، training_jobs"],
], [1, 3.6])
d.p("الجداول التي لا يجوز تعديلها (audit_logs، chain_of_custody) محمية بـ trigger على SQLite، وعلى PostgreSQL بسحب صلاحيات UPDATE/DELETE (ملف grants.sql: مكتوب ولم يُشغَّل).")

# ------------------------------------------------------------------ 5 security
d.h1("الفصل 5: طبقة الأمن السيبراني")
d.h2("5.1 الكشف (IDS)")
d.table(["الكاشف", "كيف يعمل", "ماذا يكشف"], [
    ["محرك القواعد (Rules)", "قواعد حتمية قابلة للتفسير", "تخمين كلمات المرور (5 فاشلة/5 دقائق)، إعادة استخدام refresh، توكن غير صالح، عميل MQTT مجهول، تلاعب بقراءات الحساس، إغراق الطلبات"],
    ["نموذج HTTP", "TF-IDF على n-gram للأحرف + انحدار لوجستي (بايثون صرف، يُدرَّب بـ sklearn ويُصدَّر JSON)", "sql_injection، xss، suspicious_api"],
    ["طبقة التوقيعات", "تعابير نمطية على النص بعد التطبيع", "تغطي ما يفوّته النموذج؛ النتيجة مع النموذج F1 = 0.97 على عائلات هجمات لم يرها"],
    ["نموذج الشبكة (Flow)", "غابة عشوائية مُصدَّرة كأشجار JSON", "port_scan، dos، ddos، brute_force، unauthorized_access"],
], [1.1, 1.9, 2.3])
d.p("تنبيه علمي: بيانات تدريب النماذج اصطناعية بالكامل (لا مجموعة بيانات حقيقية)، والأرقام تعكس ذلك ويجب ذكره في الأطروحة.")
d.h2("5.2 الاستجابة والأدلة")
d.bullets([
    "كل كشف يفتح قضية بالرقم QTR-YYYY-NNNN (بدون تكرار) ثم تنفَّذ إجراءات تلقائية قابلة للتراجع وبمدة انتهاء: قفل حساب، حجب IP، سحب جلسات، حجر جهاز، وضع آمن للمنطقة.",
    "حواجز أمان: لا يُحجب IP محلي أو في القائمة البيضاء، ولا يُقفل آخر super_admin، ولا تُسحب جلسات admin/super_admin تلقائياً.",
    "عند فتح القضية تُجمع الأدلة آلياً: سجل الطلبات، الأحداث، سجل التطبيق، التدقيق، محاولات الدخول، مدخلات الكاشف، لقطة المستخدم/الجهاز، والخط الزمني.",
    "كل دليل: SHA-256 للنص الأصلي ← تشفير AES-256-GCM (nonce عشوائي 96 بت، رقم الدليل كـ AAD) ← SHA-256 للمشفّر ← تخزين ← إدخال في سلسلة حيازة (chain of custody) مرتبطة بالهاش.",
    "أي عرض/تنزيل/تحقق يُسجَّل في السلسلة؛ التنزيل يتطلب سبباً. تقارير PDF (عربي + إنجليزي) بإصدارات وهاش محفوظ.",
])
d.h2("5.3 حماية الأجهزة (MQTT)")
d.bullets([
    "TLS فقط (المنفذ 8883) بدون منفذ نص صريح؛ مستخدم/كلمة مرور لكل جهاز؛ client id = اسم المستخدم (لا يمكن انتحاله).",
    "ACL: كل جهاز يكتب في مواضيعه فقط ويقرأ أوامره فقط.",
    "تسجيل الجهاز يمر بثلاث خطوات: الأدمن يسجّل ← super_admin يعتمد ← تُصدَر بيانات الاعتماد مرة واحدة.",
    "البوابة ترفض الأجهزة المجهولة والحمولات الفاسدة والطوابع القديمة (>60 ثانية) والتكرار (replay).",
])

# ------------------------------------------------------------------ 6 ai
d.h1("الفصل 6: الذكاء الاصطناعي والتعلّم الآلي (ml/)")
d.table(["النموذج", "الأداة", "الغرض", "أين يعمل"], [
    ["توقّع الرطوبة + قرار الري", "scikit-learn: Random Forest (وLinear/Logistic كخطوط أساس) + قاعدة FAO", "يتنبأ برطوبة +1/3/6/12 ساعة ويصنّف: ري فوري / خلال ساعات / لا حاجة", "على البوابة (joblib يُتحقق من SHA-256 قبل التحميل) مع بديل قواعد FAO عند غياب النموذج"],
    ["IDS HTTP + Flow", "sklearn للتدريب، JSON للتشغيل", "كشف الهجمات", "السحابة (بايثون صرف بدون numpy)، ويصلح للبوابة"],
    ["مساعد شرح الإشعارات", "Claude عبر Anthropic API (اختياري، بمفتاح AI_API_KEY)", "تبسيط الإشعار للمزارع", "السحابة؛ بدون مفتاح يُستخدم دليل مدمج ولا يخرج شيء من الخادم"],
], [1.1, 1.5, 1.6, 1.5])
d.bullets([
    "منطق الزراعة FAO-24/56 (ET0 بطريقة Hargreaves، Kc، TAW/RAW، حد الاستنزاف) مصدر واحد في edge/qatra_edge/fao.py يستورده المحاكي والمدرِّب والبوابة (لا انحراف بين التدريب والتشغيل).",
    "بيانات التدريب من محاكي ماء التربة (مناخ طرابلس) لأن البيانات الحقيقية لم تُجمع بعد؛ تُدرَّب على المناطق كاملة (بلا تسريب).",
    "الطقس: البوابة تقرأ توقعات المطر من Open-Meteo (مجاني بدون مفتاح، HTTPS) وتؤجّل الري التلقائي لو متوقع ≥ 1 ملم باحتمال ≥ 50% خلال 6 ساعات، إلا إذا كانت التربة جافة جداً. لا يتأثر الري اليدوي، وإذا فشل الإنترنت يستمر الري عادياً.",
    "قياس الأداء: سكربت واحد (ml/benchmarks) يُشغَّل على كل جهاز (edge/cloud) ويقيس latency وF1 وCPU وRAM، ويُستورد إلى inference_benchmarks ويعرضه الداشبورد مع تصدير CSV. لا توجد نتيجة من Banana Pi بعد.",
])

# ------------------------------------------------------------------ 7 edge
d.h1("الفصل 7: طبقة الحافة: بوابة Banana Pi (edge/)")
d.table(["العنصر", "التفصيل"], [
    ["الجهاز", "Banana Pi BPI-M5 (Amlogic S905X3، arm64) + نظام Debian"],
    ["اللغة", "Python (asyncio)، حاوية Docker بصورة python:3.12-slim + libgpiod"],
    ["التخزين", "SQLite بوضع WAL: القراءات، الأحداث، التنبؤات، outbox المزامنة"],
    ["الصمامات", "libgpiod (وليس RPi.GPIO) عبر ريلاي؛ نسخة محاكاة (SIMULATE_HARDWARE=true) تعمل على اللابتوب بدون عتاد"],
    ["واجهة محلية", "FastAPI على 127.0.0.1:8100 (لا تُكشف للشبكة)"],
    ["MQTT", "aiomqtt: يشترك بقراءات الأجهزة ويرسل أوامر المضخة"],
], [1, 3.6])
d.table(["الملف", "الدور"], [
    ["ingest.py", "يستقبل القراءات من MQTT ويتحقق منها (نطاق، قفزة مستحيلة، replay، طابع زمني) ويعلّم المشبوه suspect"],
    ["engine.py", "محرك القرار كل 5 دقائق: يبني 23 خاصية، يتنبأ، يختار نافذة باردة (5–8 صباحاً أو 6–9 مساءً)، يحسب الحجم والمدة، يُشعر المزارع بالعربية، يؤجّل للمطر"],
    ["forecast.py / features.py / fao.py", "نموذج RF مع بديل FAO، وبناء الخصائص، وحسابات FAO"],
    ["irrigation.py / valves.py / pump.py", "تنفيذ الري مع الأقفال: صمام واحد في الوقت، زمن أقصى، إيقاف طارئ، تأكيد المضخة، إغلاق آمن عند أي فشل"],
    ["sync.py", "وكيل المزامنة مع السحابة عبر mTLS: يرسل outbox ويسحب الأوامر والنماذج"],
    ["weather.py", "توقعات المطر (Open-Meteo)"],
    ["sim.py", "محاكي حساسات ومضخة لتجربة كل النظام بدون عتاد"],
], [1.4, 3.4])

# ------------------------------------------------------------------ 8 iot
d.h1("الفصل 8: طبقة IoT والأجهزة (firmware/ + الهاردوير)")
d.table(["العنصر", "التفصيل"], [
    ["اللغة والأداة", "C++ (Arduino framework) على PlatformIO، لوحة ESP32 DevKitC 38 pin"],
    ["المكتبات", "PubSubClient (MQTT)، ArduinoJson 7، Adafruit DHT"],
    ["العقدة 1: sensor-node", "تقرأ رطوبة التربة (ADC1 فقط، GPIO34) وDHT11 (GPIO4)، وتغذي الحساس فقط وقت القياس لتقليل التآكل، وتنشر JSON موقّعاً بطابع زمني"],
    ["العقدة 2: pump-controller", "تستقبل أوامر تشغيل/إيقاف، ترفض الأوامر القديمة والمكررة (nonce)، وتؤكد التنفيذ"],
    ["الأمان", "TLS مع CA خاص (شهادة public مضمّنة في البرنامج)، مستخدم/كلمة مرور فريدة لكل جهاز"],
], [1, 3.6])
d.table(["القطعة", "الموديل", "ملاحظة"], [
    ["المتحكم", "ESP32 DevKitC 32D", "ADC1 فقط مع Wi-Fi"],
    ["حساس التربة", "مقاوم (Resistive)", "26 قطعة؛ يتآكل مع الوقت فيُغذّى وقت القياس فقط"],
    ["حرارة/رطوبة الهواء", "DHT11", "دقة ±2°C و ±5%"],
    ["الريلاي", "وحدة 5V قناة واحدة", "صمام لكل منطقة + ريلاي للمضخة (الأرخص 4 قنوات)"],
    ["الصمامات", "سولينويد 12V NC", "يحتاج مصدر 12V منفصل + ديود flyback"],
    ["المضخة", "لم تُحدَّد بعد", "غير مشتراة؛ البرنامج يعمل بالمحاكي"],
    ["حساس التدفق", "YF-S401", "0.3–6 لتر/دقيقة، يُعايَر"],
], [1.2, 1.5, 2.6])
d.p("حالة البرامج الثابتة: مكتوبة ولم تُترجَم (compile) ولم تُجرَّب على لوحة فعلية بعد.", color=MUTED, size=9.8)

# ------------------------------------------------------------------ 9 infra
d.h1("الفصل 9: البنية التحتية والنشر (infra/ + scripts/)")
d.table(["المكوّن", "الأداة", "الدور"], [
    ["حاويات السحابة", "Docker Compose (db, redis, backend)", "PostgreSQL+Timescale، Redis، API؛ الأسرار عبر Docker secrets"],
    ["حاويات الحافة", "Docker Compose (mosquitto, edge)", "للتشغيل على Banana Pi بمعمارية arm64"],
    ["وكيل عكسي", "nginx", "إنهاء TLS، ملفات اللوحتين الثابتة، تحديد معدل /auth أشد، ترويسات أمنية، حجب IP، ويمرّر هوية شهادة العميل للـ API"],
    ["وسيط الرسائل", "Eclipse Mosquitto 2", "TLS على 8883 + ACL + كلمات مرور"],
    ["الشهادات", "OpenSSL (scripts/pki)", "CA خاص + شهادات الخادم والعملاء (ECDSA P-256)؛ شُغّلت وفُحصت"],
    ["صلاحيات قاعدة البيانات", "infra/postgres/grants.sql", "دور التطبيق DML فقط بدون DDL، ودور منفصل للأدلة، وسحب UPDATE/DELETE من الجداول المحمية"],
    ["النسخ الاحتياطي", "pg_dump + openssl (scripts/backup)", "نسخ ليلي مشفّر AES-256 مع checksum واحتفاظ 14 يوماً + سكربت استعادة"],
    ["أتمتة", "Makefile", "venv, seed, test, run, train-ids, bench-cloud, attack-demo, mobile-web ..."],
], [1.2, 1.5, 2.6])
d.h2("محاكي الهجمات (security/attack-sim)")
d.p("سكربت Python بدون مكتبات خارجية يولّد: تخمين كلمات المرور، حقن SQL/XSS، مسح منافذ، إغراق بطيء، وعميل MQTT مزيّف. يرفض أي هدف غير محلي. الهدف إظهار السلسلة: كشف ← قضية ← إجراءات ← دليل ← تقرير.")

# ------------------------------------------------------------------ 10 connections
d.h1("الفصل 10: طرق التوصيل بين الأجزاء")
d.table(["من", "إلى", "البروتوكول / المنفذ", "المصادقة والحماية"], [
    ["تطبيق المزارع", "API السحابي", "HTTPS REST (JSON)، /api/v1", "Bearer JWT (EdDSA، 15 دقيقة)؛ التجديد بـ refresh متدوّر مخزّن في Keychain/Keystore"],
    ["لوحتا الويب", "API السحابي", "HTTPS REST، نفس الأصل (same-origin)", "JWT في الذاكرة + refresh في كوكي httpOnly (SameSite=Strict)؛ MFA للأمن"],
    ["التطبيقات", "API السحابي (بث مباشر)", "WebSocket /ws على نفس المنفذ", "التوكن عند الاتصال؛ كل قناة تتحقق من ملكية المزرعة/الدور"],
    ["API السحابي", "قاعدة البيانات", "TCP 5432 (asyncpg) / ملف SQLite", "دور تطبيق بصلاحيات DML فقط"],
    ["البوابة", "API السحابي", "HTTPS مع mTLS عبر nginx، /api/v1/edge", "شهادة عميل للبوابة + سر مشترك للوكيل؛ نمط outbox (إرسال) وpull (سحب أوامر/نماذج)"],
    ["API السحابي", "البوابة (أوامر الري)", "لا اتصال مباشر: طابور irrigation_commands تسحبه البوابة", "البوابة هي التي تبادر بالاتصال (لا منفذ مفتوح عليها)"],
    ["ESP32", "Mosquitto على البوابة", "MQTT على TLS 1.2+، 8883", "مستخدم/كلمة مرور لكل جهاز + ACL + CA خاص"],
    ["البوابة", "Mosquitto", "MQTT 8883 (aiomqtt)", "نفس الاعتماد؛ تتحقق من الحمولات والطوابع"],
    ["البوابة", "Open-Meteo", "HTTPS GET", "لا مفتاح؛ يُرسل خط العرض/الطول فقط"],
    ["API السحابي", "Anthropic API (اختياري)", "HTTPS POST", "مفتاح من .env؛ يُرسل نص الإشعار والسؤال فقط"],
    ["API السحابي", "FCM", "HTTPS (Firebase)", "حساب خدمة؛ حالياً stub يسجل فقط"],
    ["البوابة", "صمامات/مضخة", "GPIO عبر libgpiod / أمر MQTT للمضخة", "أقفال برمجية: صمام واحد، مدة قصوى، إيقاف طارئ"],
], [1, 1.1, 1.5, 2])
d.h2("مسار الري الآلي")
d.bullets([
    "1) ESP32 ينشر القراءة عبر MQTT/TLS، والبوابة تتحقق منها (نطاق، طابع زمني، تكرار) وتخزنها في SQLite.",
    "2) كل 5 دقائق يبني محرك القرار الخصائص، ويتنبأ بنموذج RF مع قاعدة FAO، ثم يصنّف الحالة.",
    "3) إن كان المطر متوقعاً قريباً يؤجّل الري ويُشعر المزارع؛ وإلا يختار نافذة باردة (صباحاً أو مساءً).",
    "4) تنفيذ الري: فتح الصمام ← تشغيل المضخة ← قياس الرطوبة ← إيقاف المضخة ← إغلاق الصمام.",
    "5) وكيل المزامنة يرسل القراءات والأحداث والإشعارات إلى السحابة عبر mTLS.",
    "6) السحابة تبثّ التحديث للتطبيق عبر WebSocket وترسل إشعار دفع.",
], size=9.6)
d.h2("مسار الحادث الأمني")
d.bullets([
    "1) المهاجم يرسل طلباً؛ الـ middleware يفحص الحجب والمعدل ويردّ على المستخدم دون تأخير.",
    "2) بعد الرد: محرك القواعد ونموذج HTTP وطبقة التوقيعات تحلل الطلب.",
    "3) عند الكشف تُفتح قضية برقم QTR-... وتُنفَّذ إجراءات قابلة للتراجع (حجب، قفل، سحب جلسات).",
    "4) تُجمع الأدلة: SHA-256 ← تشفير AES-GCM ← إدخال في سلسلة الحيازة.",
    "5) يصل إشعار للمسؤولين وبث مباشر على قناة security في لوحة الأمن.",
    "6) super_admin يتحقق من سلامة الأدلة ويولّد تقرير PDF بهاش محفوظ.",
], size=9.6)

# ------------------------------------------------------------------ 11 languages
d.h1("الفصل 11: اللغات والأدوات (ملخص)")
d.table(["اللغة", "أين", "لماذا"], [
    ["Python 3.12+", "الباك إند، البوابة، التدريب، السكربتات", "نظام بيئي قوي للـ AI، وFastAPI غير متزامن"],
    ["Dart (Flutter)", "تطبيق المزارع", "كود واحد لـ iOS وAndroid والويب"],
    ["TypeScript (React)", "لوحتا الأدمن والأمن", "أنواع صارمة تقلّل الأخطاء"],
    ["C++ (Arduino)", "برنامج ESP32", "الأقرب للعتاد ومكتبات الحساسات"],
    ["SQL", "الهجرات، grants، الاستعلامات", "Alembic + PostgreSQL"],
    ["Bash / Makefile / YAML", "الأتمتة والنشر والحاويات", "تشغيل موحّد: make ..."],
], [1.2, 1.8, 2])
d.table(["الفئة", "الأدوات"], [
    ["أطر العمل", "FastAPI، Flutter، React، Tailwind، Vite"],
    ["البيانات", "PostgreSQL 16، Timescale، SQLite، SQLAlchemy 2، Alembic"],
    ["الذكاء", "scikit-learn، numpy، joblib، (Claude API اختياري)"],
    ["الأمن", "Argon2id، JWT/EdDSA، TOTP، AES-256-GCM، SHA-256، TLS/mTLS، OpenSSL"],
    ["الاتصال", "HTTPS، WebSocket، MQTT، GPIO"],
    ["النشر", "Docker Compose، nginx، Mosquitto، cron"],
    ["الاختبار", "pytest، Vitest، flutter test، pip-audit، npm audit"],
], [1, 3.6])

# ------------------------------------------------------------------ 12 status
d.h1("الفصل 12: الحالة الفعلية: ما اختُبر وما لم يُختبر")
d.p("للأمانة العلمية في الأطروحة: هذا الفصل يفرّق بين ما شُغّل وفُحص وما كُتب فقط.")
d.table(["شُغّل واختُبر فعلاً", "مكتوب ولم يُجرَّب بعد"], [
    ["باك إند كامل على SQLite مع 83 اختبار (RBAC/IDOR، قفل الحساب، إعادة استخدام التوكن، سلسلتا التدقيق والحيازة)", "PostgreSQL: لم يُشغَّل أي هجرة عليه (غير متوفر على الجهاز)"],
    ["البوابة بالمحاكاة (64+ اختبار) مع محرك القرار والصمامات الوهمية", "Docker Compose بنوعيه، nginx، Mosquitto، النسخ الاحتياطي، grants.sql"],
    ["اللوحتان تعملان ببناء Vite واختبارات Vitest؛ تطبيق المزارع على الويب في متصفح ومحاكي iOS (Safari)", "تطبيق iOS الأصلي (يحتاج CocoaPods)، والدفع FCM"],
    ["نماذج IDS والري وقياس الأداء على اللابتوب", "برنامج ESP32 (لم يُترجم)، وقياس الأداء على Banana Pi"],
    ["محاكي الهجمات: قوة غاشمة وحقن وإغراق أنتجت قضايا وأدلة", "مسح المنافذ وعميل MQTT المزيف (لا broker شغّال)؛ حجب IP من خارج الجهاز نفسه"],
], [1.7, 1.7])
d.p("حدود مهمة: نماذج الكشف دُرِّبت على بيانات اصطناعية؛ نموذج الري على محاكي وليس قراءات حقيقية؛ المساعد الذكي لم يُجرَّب على الـ API الحقيقي (لا مفتاح)؛ الأمان المنزلي (Redis للمعدل، تدوير المفاتيح، تطبيق nftables على البوابة) بنود مؤجلة.", size=10)

d.h2("آخر ما أُضيف على الواجهة والنظام")
d.bullets([
    "قياس edge مقابل cloud (سكربت + API + رسم وتصدير CSV) ومحاكي هجمات وملفات التقوية والنسخ الاحتياطي.",
    "توقّع المطر: تأجيل الري التلقائي عند مطر قريب.",
    "تبسيط الواجهة: التحكم بالري في تبويب «الري» فقط (إزالة التكرار)، وشريط سفلي عائم جديد.",
    "زر «ما فهمت؟ اشرح لي» لكل إشعار: شرح مبسّط ← سؤال المساعد ← التواصل مع المدير (يصله طلب مساعدة في لوحته).",
], size=10)

d.finish()
TOC_FILE.write_text(json.dumps(d.toc))
print("pages", d.page, "toc", len(d.toc))
