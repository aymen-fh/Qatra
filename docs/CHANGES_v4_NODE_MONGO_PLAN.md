# v4 — Node.js + MongoDB backend, React web, Flutter app

يلغي قرار PostgreSQL / FastAPI في v3. كل ما لم يُذكر هنا يبقى كما هو (RBAC، MFA، IDS، الأدلة، تصميم الواجهات، الجهاز الميداني، MQTT).

## قرارات (افتراضات حتى يعترض المالك — ASSUMPTIONS #70+)
| # | القرار |
|---|---|
| 1 | Backend: **Node.js 22+ / TypeScript / Fastify / Mongoose / Zod**. الاختبارات: Vitest + mongodb-memory-server. |
| 2 | قاعدة البيانات: **MongoDB** (الأساسية الوحيدة). لا PostgreSQL ولا Alembic ولا SQLite. |
| 3 | الويب: **React 18 + TS + Vite + Tailwind RTL** (اللوحتان الحاليتان `dashboards/admin` و`dashboards/security`، بلا تغيير في التصميم). |
| 4 | التطبيق: **Flutter** (كما هو، يُحدَّث لأسماء المسارات الجديدة فقط). |
| 5 | نماذج الذكاء (RF للري) والـ IDS (sklearn) تبقى **Python كخدمتين صغيرتين** `ai-engine` و`ids-sensor`؛ الـ API بـ Node يكلّمهما عبر HTTP. لا نعيد كتابة الـ ML بـ JS. |
| 6 | الـ backend القديم (Python/FastAPI) انتقل إلى `legacy/python-backend/` كمرجع. لا حذف نهائي. |
| 7 | ما كان triggers في PostgreSQL ينتقل إلى الكود: سلسلة هاش audit/custody (Mongoose hooks + فهرس unique على `seq`)، append-only (لا مسارات تعديل + صلاحية مستخدم Mongo)، interlock الصمام (فحص قبل الانتقال إلى `running`). |
| 8 | Retention بـ **TTL indexes** (قراءات 90 يوماً، api logs 14 يوماً، security_events 180 يوماً). بلا partitions. |
| 9 | البث الحي: Change Streams (يتطلب replica set أحادي العقدة على BPI) بدل LISTEN/NOTIFY. |
| 10 | المصادقة كما هي: JWT خاص (EdDSA عبر `jose`)، argon2، TOTP، جلسات refresh. |

## المجموعات (collections) — من قاعدة v3 مع الدمج
`users, sessions, login_attempts, password_resets, push_tokens, farms, irrigation_lines, irrigation_schedules, crops (+plantingWindows/soilSuitability مضمّنة), soil_types, devices (+credentials مضمّنة), sensors, sensor_readings (time-series), valves, pumps, weather_forecasts, predictions, irrigation_events, daily_water_usage, alerts, notifications, ml_models, training_jobs, benchmarks, security_events, api_request_logs, ids_detections, security_cases (+timeline/actions مضمّنة), blocked_ips, evidence, chain_of_custody, forensic_reports, audit_logs, encryption_keys, pentest_reports, security_settings, edge_gateways`.
`sensor_readings` = Mongo time-series collection (`timeField: recordedAt`, `metaField: {sensorId, lineId}`).

## الترتيب (توقّف بعد كل خطوة بتقرير)
1. **هيكل Node + الاتصال + الصحة** + اختبار (هذه الخطوة).
2. Models/Schemas + seed (مستخدم لكل دور، مزرعة، خطّان، متحكم، مضخة، صمامان، كتالوج FAO، نافذتا زراعة البطاطا).
3. Auth/RBAC/MFA/audit.
4. API المزارع + الري اليدوي (queued event) + WebSocket.
5. API الأدمن.
6. الأمن: IDS hooks، القضايا، الأدلة (AES-256-GCM)، سلسلة الحيازة، التقارير.
7. MQTT worker + ingest + failsafes + محاكي ESP32.
8. ~~خدمتا Python~~ **عُدّل بقرار المالك:** الاستدلال والطقس ومحرك الذكاء كلها في Node، وبايثون للتدريب فقط (ASSUMPTIONS #97). ✅ منجزة.
9. تحديث لوحات React وتطبيق Flutter للمسارات، docker-compose (mongo + mosquitto + api)، docs، `make demo`. ✅ منجزة (docker-compose لم يُشغَّل بعد).

## تقييم الجهد
نقل ~90 اختباراً: كل خطوة أعلاه تحمل اختباراتها الخاصة (Vitest). المنطق الحساس (hash chain، interlock، RBAC) يُنقل مع اختباراته أولاً.
