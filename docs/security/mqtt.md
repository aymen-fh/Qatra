# MQTT security (Phase 2)

| Control | Where | Status |
|---|---|---|
| TLS only, port 8883; no 1883 listener | `infra/mosquitto/mosquitto.conf` | written, **not run** (no Mosquitto on the dev machine) |
| Per-device username/password (`scripts/mqtt/add_device.sh`, password shown once) | broker `passwd` | written, not run |
| Client id = username (`use_username_as_clientid`) so ACL `%c` cannot be spoofed | broker | written, not run |
| Topic ACL: a device writes only its own telemetry/status/log/ack and reads only its own `cmd` + heartbeat | `infra/mosquitto/acl.template` | written, not run |
| Private CA + broker cert + optional client certs (ECDSA P-256) | `scripts/pki/*.sh` | **run and verified with openssl** |
| Gateway rejects unknown / unapproved device ids, bad payloads, stale `ts` (>60 s), replays | `edge/qatra_edge/ingest.py` | tested (simulator) |
| Pump controller rejects stale `ts` and repeated `nonce` | firmware + `SimPumpController` | simulator tested, firmware not compiled |
| Out-of-range / impossible-jump sensor values marked `suspect`/`invalid` + `sensor_tampering` event | ingest | tested |

Replay rule for telemetry: the device timestamp must move forward (a reboot resets `seq`, so `seq` alone cannot be used). An old or duplicate (`ts`,`seq`) is a `replay_detected` event.
Known limit: the ACL `+`-free farm id is rendered per deployment; a compromised device can still publish *its own* topics with bad data, which the validation above is meant to catch.
Security events written locally (`security_events`) are queued in `sync_outbox` for the cloud (sync agent: Phase 3).
