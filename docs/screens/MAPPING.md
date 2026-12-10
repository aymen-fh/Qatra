# Dashboard screen mapping (Figma Make: "Admin Dashboard for Smart Agriculture")

Source: Figma Make file `plP1UP89x3RvcAHQ0sVbNh`, read through the Figma MCP (it is a single React `App.tsx`, 19 pages, mock data, no router).
The Figma app mixes admin and security in one app. Spec §1/§9 requires two apps, enforced by RBAC in the backend (`/admin/*` = admin only, `/security/*` = super_admin only).

## A. Moves to `dashboards/security` (super_admin)
| Figma page | Security route | API (`/api/v1/security/...`) | Phase |
|---|---|---|---|
| Security Monitoring | `/overview` | `overview`, `events`, `detections`, WS `security` | 6, 8 |
| AI Threat Detection | `/ids/detections` | `detections`, `models/ids` | 6, 8 |
| Security Alerts | `/ids/alerts` (detections feed + "open case" / false positive) | `detections`, `cases` | 6, 8 |
| Incidents | `/cases`, `/cases/:id` | `cases`, `cases/{id}/timeline|actions` | 6, 8 |
| Digital Forensics | `/evidence`, `/evidence/:id/custody`, `/reports` | `cases/{id}/evidence`, `evidence/{id}/verify|download`, `cases/{id}/report` | 7, 8 |
| *(parts moved out of other pages)* | | | |
| Settings: security controls, roles, API, MQTT tiles | `/settings` | `settings` | 8 |
| Users: role matrix, admin accounts | `/users` | `users` (create/disable admins, lock/unlock; **exists now**) | 1, 8 |
| MQTT: broker security list (TLS, certs, anonymous access) | `/devices/trust` | `devices` (approve/quarantine/revoke, one-time MQTT credentials) | 6, 8 |
| System Status: "Audit" service card; links "View audit log" | `/audit` | `audit-logs`, `audit-logs/verify-chain` (**exists now**) | 1, 8 |
| Reports: Security, Incident, Forensics tiles | `/reports` | `cases/{id}/report` | 7, 8 |
| Notifications: security items | `/notifications` | `security` WS + push | 8 |
| Dashboard: "security alerts", "open incidents" cards, security activity chart | `/overview` | `overview` | 8 |

**New security pages required by spec §9.2 that Figma does not have (build in the same style):** Blocked IPs, Login attempts & active sessions (`login-attempts` exists now), Pentest reports, IDS model metrics/confusion matrix/retrain, Edge-vs-cloud IDS benchmark, Security settings (thresholds, playbooks, MFA policy, admin IP allowlist), MFA login step.

## B. Stays in `dashboards/admin` (admin)
| Figma page | Admin route | API (`/api/v1/admin/...`) | Phase |
|---|---|---|---|
| Dashboard (agri stats, sensor overview, AI card, farm table) | `/` | `stats/overview` (**exists now**), `alerts` | 5 |
| Farms + farm profile | `/farms`, `/farms/:id` | `farms`, `zones` | 5 |
| Sensors | `/readings` | `readings`, `devices` | 5 |
| Irrigation (+ manual irrigation modal) | `/irrigation` | `zones/{id}/irrigate`, `irrigation-events`, `valves`, `pumps` | 5 (needs Phase 2–3 for real control) |
| Water Usage | `/water` | `reports/water-usage` | 5 |
| AI Predictions | `/ai-model` | `models/irrigation`, `benchmarks?purpose=irrigation` | 5 |
| IoT Devices | `/devices` | `devices` (register → `pending`; **trust status is set by security**), `gateways` | 5 |
| Edge Computing | `/gateways` | `gateways`, `benchmarks?purpose=irrigation` | 5 |
| MQTT (stats, throughput, topics; read-only) | `/system/mqtt` | `stats/overview` | 5 |
| System Status (without the audit card) | `/system` | health endpoints | 5 |
| Users (farmers only) | `/farmers` | `users` (**exists now**) | 5 |
| Reports (Irrigation, Water, Sensor, AI, Edge) | `/reports` | `reports/water-usage` (CSV/PDF) | 5 |
| Notifications (agri/infra) + broadcast | `/notifications` | `notifications/broadcast` | 5 |
| Settings: profile, MFA, notification prefs, AI model, edge node tiles | `/settings` | `auth/*` | 5 |

**Admin pages required by spec §9.1 that Figma lacks (add in same style):** Crop catalog (FAO parameters, editable), Schedules, Valves & pumps (manual test), Sensor readings explorer with CSV export, Broadcast notifications.

## C. Differences to fix when implementing
- Roles: Figma has Admin / Farm Supervisor / Security Officer / Farmer; Qatra has `farmer`, `admin`, `super_admin` only.
- Remove from the admin app: every security page above, "6 security alerts" header button, security stats.
- Data: Figma mock is Jordan / Raspberry Pi 5; Qatra is Libya (Africa/Tripoli) / Banana Pi BPI-M5.
- Auth: add login page with MFA step; access token in memory, refresh token in httpOnly cookie (`X-Client: web`, already supported by the API).
- Mobile screens (React prototype) mapping to Flutter is in the plan, not repeated here.
