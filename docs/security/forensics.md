# Forensics (Phase 7)

New case -> evidence collected for window `first_seen-30min ... last_seen+10min` -> per item: SHA-256(plain) -> AES-256-GCM (random 96-bit nonce, key id recorded) -> SHA-256(cipher) -> file in `EVIDENCE_DIR/<case>/EV-...enc` -> custody `collected` + `sealed`.
Every view / verify / download / decrypt appends a hash-chained custody entry (observed hash + integrity result). `GET /security/custody/verify-chain` detects rewritten history.
Reports: `POST /security/cases/{id}/report` re-verifies all evidence, stores versioned JSON + PDF (Arabic/English headings) with its SHA-256.
Limits and gaps: see `docs/ASSUMPTIONS.md` #52-55. Attack demo scripts (`security/attack-sim/`) and the UI are later phases.
