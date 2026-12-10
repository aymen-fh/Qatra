"""Evidence vault: collection (spec 11.2), AES-256-GCM sealing, integrity verification. Every touch writes a hash-chained custody entry."""
import hashlib
import json
import os
import uuid
from datetime import timedelta
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.forensics import applog, custody
from app.forensics.keystore import KeyStore
from app.models import Device, IdsDetection, ResponseAction, SecurityCase, SecurityEvent, User
from app.models.identity import LoginAttempt, Session as UserSession
from app.models.security import ApiRequestLog, AuditLog, CaseTimeline, Evidence

PRE, POST = timedelta(minutes=30), timedelta(minutes=10)
NOT_COLLECTED = {"system_log": "journald lives on the gateway/host; collected by the gateway agent (hardening phase)",
                 "mqtt_log": "Mosquitto logs live on the gateway; not shipped to the cloud yet",
                 "esp32_log": "the ESP32 `log` topic is not stored by the gateway yet",
                 "network_capture(pcap)": "the gateway tcpdump ring buffer is not implemented; flow features from detections are collected instead"}


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _j(rows: list[dict]) -> bytes:
    return "\n".join(json.dumps(r, ensure_ascii=False, default=str, sort_keys=True) for r in rows).encode()


class Vault:
    def __init__(self, settings) -> None:
        self.s = settings
        self.keys = KeyStore(settings)

    def _path(self, case_number: str, number: str) -> Path:
        p = Path(self.s.evidence_dir) / case_number
        p.mkdir(parents=True, exist_ok=True)
        return p / f"{number}.enc"

    async def seal(self, db: AsyncSession, case: SecurityCase, kind: str, description: str, plain: bytes, t0, t1, actor_id=None) -> Evidence:
        """SHA-256 of plaintext -> AES-256-GCM (random 96-bit nonce, evidence number bound as AAD) -> SHA-256 of ciphertext -> store -> custody collected + sealed."""
        kid = await self.keys.ensure_metadata(db)
        n = (await db.execute(select(func.count()).select_from(Evidence).where(Evidence.case_id == case.id))).scalar_one() + 1
        number = f"EV-{case.case_number}-{n:02d}"
        nonce = os.urandom(12)
        cipher = AESGCM(self.keys.get(kid)).encrypt(nonce, plain, number.encode())
        path = self._path(case.case_number, number)
        path.write_bytes(cipher)
        os.chmod(path, 0o600)
        ev = Evidence(case_id=case.id, evidence_number=number, kind=kind, description=description, time_from=t0, time_to=t1, storage_path=str(path), size_bytes=len(plain),
                      sha256_plain=sha(plain), sha256_cipher=sha(cipher), enc_alg="AES-256-GCM", key_id=kid, nonce=nonce.hex(), collected_by=actor_id)
        db.add(ev)
        await db.flush()
        await custody.append(db, ev.id, "collected", actor_id=actor_id, sha256_observed=ev.sha256_plain, integrity_ok=True, note=f"{kind}: {description}"[:500])
        await custody.append(db, ev.id, "sealed", actor_id=actor_id, sha256_observed=ev.sha256_cipher, integrity_ok=True, note=f"AES-256-GCM key {kid}")
        db.add(CaseTimeline(case_id=case.id, kind="evidence", description=f"{number} ({kind}) sha256={ev.sha256_plain[:16]}…", ref_table="evidence", ref_id=str(ev.id), actor_id=actor_id))
        return ev

    def decrypt(self, ev: Evidence) -> bytes:
        """Raises ValueError when the file is missing, altered, or fails authentication."""
        p = Path(ev.storage_path)
        if not p.exists():
            raise ValueError("blob_missing")
        cipher = p.read_bytes()
        if sha(cipher) != ev.sha256_cipher:
            raise ValueError("cipher_hash_mismatch")
        try:
            plain = AESGCM(self.keys.get(ev.key_id)).decrypt(bytes.fromhex(ev.nonce), cipher, ev.evidence_number.encode())
        except InvalidTag:
            raise ValueError("authentication_failed")
        if sha(plain) != ev.sha256_plain:
            raise ValueError("plain_hash_mismatch")
        return plain

    async def verify(self, db: AsyncSession, ev: Evidence, actor_id=None, ip: str | None = None) -> dict:
        try:
            plain, ok, why = self.decrypt(ev), True, None
            observed = sha(plain)
        except ValueError as e:
            ok, why, observed = False, str(e), (sha(Path(ev.storage_path).read_bytes()) if Path(ev.storage_path).exists() else None)
        await custody.append(db, ev.id, "verified", actor_id=actor_id, actor_ip=ip, sha256_observed=observed, integrity_ok=ok, note=why or "hash and authentication tag match")
        if not ok:
            db.add(SecurityEvent(source="system", event_type="evidence_integrity_failure", severity="critical", user_id=actor_id, raw={"evidence": ev.evidence_number, "reason": why}))
        return {"evidence_number": ev.evidence_number, "integrity_ok": ok, "reason": why, "sha256_expected": ev.sha256_plain, "sha256_observed": observed}

    # ------------------------------------------------------------------ collection
    async def collect_case(self, db: AsyncSession, case: SecurityCase, actor_id=None) -> dict:
        t0 = (case.first_seen_at or case.detected_at) - PRE
        t1 = (case.last_seen_at or case.detected_at) + POST
        ips = [str(i) for i in (case.src_ips or [])]
        made: list[Evidence] = []

        async def add(kind, desc, rows):
            if rows:
                made.append(await self.seal(db, case, kind, f"{desc} ({len(rows)})", _j(rows), t0, t1, actor_id))

        q = select(ApiRequestLog).where(ApiRequestLog.ts >= t0, ApiRequestLog.ts <= t1)
        if ips:
            q = q.where(ApiRequestLog.ip.in_(ips))
        await add("api_log", "API request log", [{"ts": r.ts, "ip": r.ip, "user_id": r.user_id, "method": r.method, "path": r.path, "query": r.query, "status": r.status, "ua": r.user_agent}
                                                 for r in (await db.execute(q.order_by(ApiRequestLog.id).limit(5000))).scalars()])
        q = select(SecurityEvent).where(SecurityEvent.created_at >= t0, SecurityEvent.created_at <= t1)
        evs = [r for r in (await db.execute(q.order_by(SecurityEvent.id).limit(5000))).scalars() if not ips or str(r.src_ip) in ips or r.src_ip is None]
        await add("app_log", "Security events", [{"ts": e.created_at, "source": e.source, "type": e.event_type, "severity": e.severity, "ip": e.src_ip, "endpoint": e.endpoint, "excerpt": e.payload_excerpt} for e in evs if e.source != "gateway"])
        await add("gateway_log", "Gateway security events", [{"ts": e.created_at, "type": e.event_type, "severity": e.severity, "ip": e.src_ip, "raw": e.raw} for e in evs if e.source == "gateway"])
        await add("app_log", "Application log (in-process ring buffer)", [{**r} for r in applog.handler.window(t0, t1)])
        await add("db_log", "Audit log rows", [{"id": a.id, "ts": a.ts, "actor": a.actor_id, "role": a.actor_role, "action": a.action, "entity": a.entity, "entity_id": a.entity_id, "ip": a.ip, "hash": a.hash}
                                                for a in (await db.execute(select(AuditLog).where(AuditLog.ts >= t0, AuditLog.ts <= t1).order_by(AuditLog.id).limit(5000))).scalars()])
        la = select(LoginAttempt).where(LoginAttempt.created_at >= t0, LoginAttempt.created_at <= t1)
        if ips:
            la = la.where(LoginAttempt.ip.in_(ips))
        await add("db_log", "Login attempts", [{"ts": r.created_at, "email": r.email_tried, "ip": r.ip, "success": r.success, "reason": r.failure_reason, "ua": r.user_agent}
                                               for r in (await db.execute(la.order_by(LoginAttempt.id).limit(5000))).scalars()])
        dets = (await db.execute(select(IdsDetection).where(IdsDetection.case_id == case.id).order_by(IdsDetection.created_at))).scalars().all()
        await add("network_capture", "Flow features / detector inputs (no pcap)", [{"ts": d.created_at, "detector": d.detector, "label": d.label, "confidence": d.confidence, "ip": d.src_ip, "features": d.features} for d in dets])
        uids = {d for d in [*(r.user_id for r in evs if r.user_id), *(r.user_id for r in (await db.execute(select(ApiRequestLog).where(ApiRequestLog.ts >= t0, ApiRequestLog.ts <= t1, ApiRequestLog.ip.in_(ips)))).scalars() if r.user_id)] if d} if ips else set()
        if case.target_kind == "account" and case.target_ref:
            try:
                uids.add(uuid.UUID(case.target_ref))
            except ValueError:
                pass
        users = []
        for u in (await db.execute(select(User).where(User.id.in_(uids)))).scalars() if uids else []:
            sess = (await db.execute(select(UserSession).where(UserSession.user_id == u.id).order_by(UserSession.created_at.desc()).limit(20))).scalars().all()
            users.append({"id": u.id, "email": u.email, "role": u.role, "status": u.status, "locked_until": u.locked_until, "failed_login_count": u.failed_login_count, "last_login_at": u.last_login_at,
                          "last_login_ip": u.last_login_ip, "sessions": [{"ip": s.ip, "created_at": s.created_at, "revoked_at": s.revoked_at, "reason": s.revoked_reason} for s in sess]})
        await add("user_info", "User snapshot (no credentials)", users)
        dev_ids = {d.target_ref for d in dets if d.target_kind == "device" and d.target_ref}
        if case.target_kind == "device" and case.target_ref:
            dev_ids.add(case.target_ref)
        devs = []
        for ref in dev_ids:
            try:
                d = await db.get(Device, uuid.UUID(ref))
            except ValueError:
                d = None
            if d:
                devs.append({"id": d.id, "client_id": d.mqtt_client_id, "type": d.type, "mac": d.mac, "trust_status": d.trust_status, "last_seen_at": d.last_seen_at, "farm_id": d.farm_id})
        await add("device_info", "Device snapshot (no credentials)", devs)
        acts = (await db.execute(select(ResponseAction).where(ResponseAction.case_id == case.id).order_by(ResponseAction.executed_at))).scalars().all()
        tl = (await db.execute(select(CaseTimeline).where(CaseTimeline.case_id == case.id, CaseTimeline.kind != "evidence").order_by(CaseTimeline.ts))).scalars().all()
        await add("timeline", "Generated incident timeline", sorted([{"ts": t.ts, "kind": t.kind, "text": t.description} for t in tl] + [{"ts": a.executed_at, "kind": "response_action", "text": f"{a.action} {a.status} {a.result or ''}"} for a in acts], key=lambda r: str(r["ts"])))
        return {"collected": [e.evidence_number for e in made], "window": [t0, t1], "not_collected": NOT_COLLECTED}
