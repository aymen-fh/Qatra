# قطرة (Qatra) — قواعد المشروع

المواصفات الرسمية: `docs/spec/Qatra_Master_Prompt.md` (المرجع عند أي تعارض). الهاردوير الفعلي: `docs/hardware/hardware.md`.
منصة ري ذكي وآمن (مشروع تخرج، ليبيا): ESP32 ← MQTT/TLS ← Banana Pi BPI-M5 (edge: ذكاء ري + قرار + صمامات) ← Cloud (FastAPI + Postgres 16) ← تطبيق Flutter + داشبوردين.

## الأدوار (تُفرض في الـ backend بـ RBAC، ليس بإخفاء القوائم)
- `farmer` (Flutter): مزارعه/مناطقه فقط، قراءات، توصيات، ري يدوي لمناطقه. ممنوع: بيانات غيره، أي صفحة admin/security.
- `admin` (dashboards/admin): المزارعون، المزارع/المناطق، كتالوج FAO، تسجيل الأجهزة (pending)، صمامات/مضخات، جداول، نموذج الري، تقارير. ممنوع: الأمن، الأدلة، IDS، audit، حجب IP، بيانات اعتماد الأجهزة، إدارة الأدمن.
- `super_admin` (dashboards/security): كل الأمن والقضايا والأدلة والـ audit، قفل/فتح الحسابات، اعتماد الأجهزة، إنشاء/تعطيل الأدمن. ممنوع: تعديل البيانات الزراعية أو تشغيل الري. **MFA (TOTP) إجباري.**

## التقنيات
Backend: Python 3.12, FastAPI, SQLAlchemy 2 async, Alembic, Pydantic v2, PostgreSQL 16 (+Timescale), Redis. Edge: Python, SQLite WAL, Mosquitto TLS, libgpiod (ليس RPi.GPIO). Firmware: PlatformIO/Arduino. Mobile: Flutter (Riverpod, dio, go_router). Dashboards: React 18 + TS + Vite + Tailwind RTL. JWT خاص بنا (Firebase لـ FCM فقط). Monorepo حسب Repository layout في المواصفات.

## المراحل (بالترتيب؛ لا تنتقل للتالية إلا بإذن صريح)
1 Foundation · 2 IoT+Edge · 3 Agronomy+AI · 4 Farmer app · 5 Admin dashboard · 6 Security core · 7 Forensics · 8 Security dashboard · 9 Benchmarks+hardening+docs.

## قواعد دائمة
- عربي أولاً/RTL، أرقام غربية، توقيت Africa/Tripoli.
- لا أسرار في الكود: `.env` + `.env.example` فقط. المفاتيح في `secrets/` (مستثناة من git).
- لا أوامر خارج فولدر المشروع (إلا بطلب صريح)، ويُسأل المستخدم قبل أي حذف ملفات أو تغيير إعدادات النظام.
- ما تفترضه يُكتب في `docs/ASSUMPTIONS.md`.
- **نهاية كل مرحلة:** تشغيل + اختبارات + تحديث README + commit + تقرير قصير (ما يعمل وما هو mock) ثم التوقف وانتظار إذن المستخدم.
- كود React في `mobile/_prototype/` مرجع تصميم فقط للتطبيق الحقيقي (Flutter).
