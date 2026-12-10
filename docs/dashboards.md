# Admin dashboard (Phase 5)

`dashboards/admin`: React 18 + TypeScript + Vite + Tailwind (RTL, dark/light), react-query, recharts. Shared code in `dashboards/packages/{api-client,ui}` (reused by the security dashboard in Phase 8).

```bash
cd dashboards && npm install
make run                       # backend on :8000 (in another terminal)
npm run admin:dev              # http://localhost:5173 (proxies /api and /ws to :8000)
npm run admin:test && npm run admin:build
```
Sign in with the seeded admin (`admin@example.com`, password in `backend/.env`). Super admin and farmer accounts are rejected.

Pages: overview, farmers, farms (+ zones with live moisture vs critical level, manual irrigate/stop with confirmation), crop catalogue (only tomato and potato active), devices and gateways (register -> pending), valves and pumps (confirmed test), schedules, irrigation log, readings explorer (+CSV), AI model (metrics, comparisons, feature importance, activate, queue retrain), water reports (+CSV), alerts, broadcast, settings (password, MFA).

Security, evidence, IDS, audit and device-credential pages do not exist here by design: they belong to `dashboards/security` (Phase 8) and the backend refuses them for admins.

# Security dashboard (Phase 8)

`dashboards/security`: same stack as the admin dashboard (shared `packages/api-client` and `packages/ui`), super_admin only, MFA mandatory, 15-minute idle timeout.

```bash
cd dashboards && npm install
make run                       # backend on :8000
npm run security:dev           # http://localhost:5174
npm run security:test && npm run security:build
```
Pages: overview (live detections over the WebSocket `security` channel, attacks by type, MTTD/MTTR), IDS detections (filters, open case, false positive), cases + case detail (status workflow, assignment, notes, actions with revert, manual IP block, evidence vault with integrity check / reasoned download / custody view, forensic reports), blocked IPs, logins and sessions, user security (lock/unlock, create/disable admins), device trust (approve, one-time MQTT credentials, quarantine, revoke), audit log (+ verify audit and custody chains), IDS models (per-class metrics, confusion matrix, dataset honesty banner, activate, retrain), pentest reports, security settings.
Not done: force password reset, edge-vs-cloud benchmarks (Phase 9). See `docs/ASSUMPTIONS.md` #56-57.
