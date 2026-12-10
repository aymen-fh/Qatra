# IDS and incident response (Phase 6)

Pipeline: request/event → rules + ML detectors → `ids_detections` → case (`QTR-YYYY-NNNN`, deduped per attack type and IP over 24 h) → playbook → notifications.

| Detector | Input | Classes |
|---|---|---|
| HTTP model (hashed char n-gram TF-IDF + logistic regression) | method, path, query, masked body | normal, sql_injection, xss, suspicious_api |
| Flow model (random forest, 15 features) | gateway flow records | normal, port_scan, dos, ddos, brute_force, unauthorized_access |
| Rules | login attempts, token reuse, MQTT ACL/unknown client, request rate, sensor plausibility | brute_force, unauthorized_access, dos, sensor_tampering |

Playbooks (all reversible, time-boxed, toggled by `playbook.<label>` settings): brute_force → lock account + block IP; sql_injection/xss → block IP 24 h; port_scan → block (edge+cloud); dos/ddos → rate-limit, then block on repeat; unauthorized_access → revoke sessions / quarantine device + revoke credentials; sensor_tampering → readings suspect, zone to manual, farmer alert.

Training: `make train-ids` (ml venv), `make register-ids`. **Data is synthetic**; metrics files state `real_datasets_used: false`. Retraining on CICIDS2017 / Edge-IIoTset / ToN-IoT uses `app/ids/labels.py`.
