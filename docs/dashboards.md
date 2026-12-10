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
