# Thesis figures (Mermaid; render with any Mermaid viewer)

## Architecture
```mermaid
flowchart LR
  ESP[ESP32 sensors/pump] -- MQTT TLS --> BPI[Banana Pi edge: ingest, AI, valves]
  BPI -- mTLS sync --> API[FastAPI cloud + Postgres]
  API --> APP[Flutter farmer app]
  API --> ADM[Admin dashboard]
  API --> SEC[Security dashboard]
```
## Irrigation sequence
```mermaid
sequenceDiagram
  participant S as ESP32
  participant E as Edge
  participant C as Cloud
  participant F as Farmer
  S->>E: soil/air readings (MQTT)
  E->>E: FAO + RF forecast, interlocks
  E->>E: open valve, run pump, log event
  E->>C: sync readings/events
  C->>F: notification + live update
  F->>C: manual irrigate command
  C->>E: queued command (pulled)
```
## Incident response sequence
```mermaid
sequenceDiagram
  participant A as Attacker
  participant API as API middleware
  participant IDS as Rule engine + IDS
  participant IR as Playbooks
  participant V as Evidence vault
  participant SA as Super admin
  A->>API: malicious requests
  API->>IDS: events (async)
  IDS->>IR: detection -> case
  IR->>IR: reversible actions (block, lock)
  IR->>V: collect, SHA-256, AES-GCM, custody
  IR->>SA: notification / live feed
  SA->>V: verify integrity, generate PDF report
```
