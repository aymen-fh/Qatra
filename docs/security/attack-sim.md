# Attack simulation (lab only)

`security/attack-sim/attack.py` (stdlib only). It refuses non-lab targets (loopback / private ranges) unless `--i-own-this` is passed. Run it only against your own environment.

| Scenario | Command | Expected detection → case → actions |
|---|---|---|
| Login brute force | `attack.py brute-force --email farmer@example.com` | rule `brute_force` → case (high) → lock account + block IP |
| SQLi / XSS / traversal | `attack.py injection` | HTTP IDS (model + signatures) → case (high) → block IP 24 h |
| Port scan | `attack.py port-scan --target <gateway ip>` | flow records from the gateway → `port_scan` → case (medium) → block (edge nftables + nginx) |
| Low-rate flood | `attack.py flood --rps 120 --seconds 3` | rate limit (429) → `dos` → case (critical) |
| Rogue MQTT client | `attack.py rogue-mqtt --target <broker>` | broker rejects → gateway reports → `unauthorized_access` |
| Result | `QATRA_TOKEN=<super_admin token> attack.py report` | lists cases, actions, evidence count, reports |

Then in the security dashboard: open the case → evidence is already sealed → "Verify integrity" → generate the PDF report.

## What was verified (scratch run, 2026-12-10, from 127.0.0.1)
Brute force, injection and flood produced cases with sealed evidence (7 items each). **From loopback no IP is ever blocked** (guard rail), so `block_ip` shows `failed`: this is expected; run from another lab machine to see blocks. Port scan and rogue MQTT were **not** end-to-end verified: no broker/gateway was running, and raw TCP scans are invisible to the cloud API.
The automated test `test_end_to_end_attack_to_report` covers attack → case → actions → evidence → PDF report → both chains verified, from a non-loopback address.
