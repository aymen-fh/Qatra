"""SecurityEngine: request logging, in-memory rate limiting / IP blocking, the deterministic rule engine, the ML detectors, detection -> case ->
playbook, and notifications. One instance per app (`app.state.security`).

Nothing here blocks a request on ML scoring: analysis runs in background tasks after the response (`spawn`); only the cheap checks
(blocked IP, rate limit) run inline. Tests call `await engine.drain()` to wait for the background work.
"""
import asyncio
import logging
import re
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.ids import response, signatures
from app.ids.flow_model import FlowModel
from app.ids.http_model import HttpModel, normalize
from app.ids.labels import ATTACK_AR, SEV_ORDER, SEVERITY
from app.ids.settings import load_settings
from app.models import (Alert, BlockedIP, CaseTimeline, IdsDetection, LoginAttempt, MLModel, Notification, ResponseAction, SecurityCase, SecurityEvent, User)
from app.models.identity import Session as UserSession
from app.models.security import ApiRequestLog
from app.services.push import send_push

log = logging.getLogger("qatra.security")
OPEN = ("open", "investigating", "contained")
SECRET_FIELD = re.compile(r'("(?:password|current_password|new_password|refresh_token|access_token|mfa_token|code|secret)"\s*:\s*")[^"]*(")', re.I)
BODY_EXCERPT = 800
DEDUPE_S = 60


def mask(text: str) -> str:
    """PII/secret masking for anything stored as a payload excerpt."""
    return SECRET_FIELD.sub(r"\1[masked]\2", text)


class SecurityEngine:
    def __init__(self, app) -> None:
        self.app = app
        self.settings: dict[str, object] = {}
        self._settings_at = 0.0
        self.blocked: dict[str, datetime | None] = {}
        self.penalty: dict[str, datetime] = {}
        self._hits: dict[str, deque] = defaultdict(deque)
        self._auth_hits: dict[str, deque] = defaultdict(deque)
        self._bad_tokens: dict[str, deque] = defaultdict(deque)
        self._recent: dict[tuple[str, str | None], tuple[float, uuid.UUID]] = {}
        self._tasks: set[asyncio.Task] = set()
        self._loaded = False
        self._new_case: uuid.UUID | None = None
        self._lock = asyncio.Lock()               # detections are serialised: unique case numbers, no duplicate cases from racing tasks
        self.pending: list = []                   # coroutines queued by the synchronous inline check
        self.http: HttpModel | None = None
        self.flow: FlowModel | None = None
        self.models_info: dict[str, str] = {}
        # A single shared in-memory SQLite connection (tests) cannot serve two sessions at once, so there the work runs inline instead of in the background.
        self.inline = ":memory:" in app.state.settings.database_url

    # ------------------------------------------------------------------ plumbing
    def spawn(self, coro) -> None:
        t = asyncio.ensure_future(coro)
        self._tasks.add(t)
        t.add_done_callback(lambda x: (self._tasks.discard(x), x.exception() and log.warning("security task failed: %r", x.exception())))

    async def run(self, coro) -> None:
        """Background in production, inline when the DB cannot take concurrent sessions (in-memory SQLite in tests)."""
        if self.inline:
            try:
                await coro
            except Exception as e:  # noqa: BLE001
                log.warning("security task failed: %r", e)
        else:
            self.spawn(coro)

    async def flush_pending(self) -> None:
        pending, self.pending = self.pending, []
        for c in pending:
            await self.run(c)

    async def drain(self) -> None:
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    def session(self):
        return self.app.state.session_factory()

    async def ensure_loaded(self) -> None:
        if self._loaded and time.monotonic() - self._settings_at < 30:
            return
        async with self.session() as db:
            self.settings = await load_settings(db)
            now = utcnow()
            self.blocked = {str(b.ip): b.expires_at for b in (await db.execute(select(BlockedIP))).scalars() if b.expires_at is None or b.expires_at > now}
            if not self._loaded:
                await self._load_models(db)
        self._settings_at, self._loaded = time.monotonic(), True

    async def _load_models(self, db: AsyncSession) -> None:
        for purpose, cls, attr in (("ids_http", HttpModel, "http"), ("ids_flow", FlowModel, "flow")):
            m = (await db.execute(select(MLModel).where(MLModel.purpose == purpose, MLModel.is_active.is_(True)).order_by(MLModel.trained_at.desc()).limit(1))).scalar_one_or_none()
            if m is None or not m.file_path or not Path(m.file_path).exists():
                continue
            try:
                setattr(self, attr, cls.load(m.file_path, m.sha256))  # hash-verified; a tampered model file is refused and logged
                self.models_info[purpose] = str(m.id)
            except Exception as e:  # noqa: BLE001
                log.error("IDS model %s refused: %s", purpose, e)
                db.add(SecurityEvent(source="system", event_type="ids_model_integrity_failure", severity="critical", raw={"model_id": str(m.id), "error": str(e)}))
                await db.commit()

    def reload_models(self) -> None:
        self._loaded = False

    def cfg(self, key: str):
        from app.ids.settings import DEFAULTS
        return self.settings.get(key, DEFAULTS[key])

    # ------------------------------------------------------------------ inline checks (no DB, no ML)
    def inline_check(self, ip: str | None, path: str) -> tuple[int, str] | None:
        """Returns (status, detail) to reject the request right away, else None. Expired blocks are dropped lazily."""
        if not ip:
            return None
        exp = self.blocked.get(ip, False)
        if exp is not False:
            if exp is None or exp > utcnow():
                return 403, "blocked"
            self.blocked.pop(ip, None)
        now = time.monotonic()
        limit = float(self.cfg("dos_rps"))
        pen = self.penalty.get(ip)
        if pen is not None:
            if pen > utcnow():
                limit = max(1.0, limit / 5)
            else:
                self.penalty.pop(ip, None)
        q = self._hits[ip]
        q.append(now)
        while q and now - q[0] > 1.0:
            q.popleft()
        if len(q) > limit:
            self.pending.append(self.detect("dos", "rule", 1.0, ip, "service", "api", {"rps": len(q), "limit": limit}))
            return 429, "rate_limited"
        if path.startswith("/api/v1/auth/"):
            aq = self._auth_hits[ip]
            aq.append(now)
            while aq and now - aq[0] > 10.0:
                aq.popleft()
            if len(aq) > int(self.cfg("auth_rate_limit")):
                return 429, "rate_limited"
        return None

    # ------------------------------------------------------------------ request analysis
    async def on_request(self, *, ip, user_id, method, path, query, status, latency_ms, req_bytes, res_bytes, user_agent, request_id, body: str | None) -> None:
        await self.ensure_loaded()
        async with self.session() as db:
            db.add(ApiRequestLog(ip=ip, user_id=user_id, method=method, path=path[:500], query=(query or None) and query[:1000], status=status, latency_ms=latency_ms,
                                 req_bytes=req_bytes, res_bytes=res_bytes, user_agent=(user_agent or "")[:400], request_id=request_id))
            await db.commit()
        if status == 401 and ip and not path.startswith("/api/v1/auth/login"):
            q = self._bad_tokens[ip]
            now = time.monotonic()
            q.append(now)
            while q and now - q[0] > 300:
                q.popleft()
            if len(q) >= int(self.cfg("invalid_token_threshold")):
                q.clear()
                await self.detect("unauthorized_access", "rule", 1.0, ip, "endpoint", path[:200], {"rule": "invalid_tokens", "count": int(self.cfg("invalid_token_threshold"))}, user_id=user_id)
        if self.http is None:
            return
        label, conf, probs = self.http.predict(method, path, query, body)
        detector = "http_model"
        if label == "normal" or conf < float(self.cfg("http_min_confidence")):
            sig = signatures.match(normalize(method, path, query, body))  # the model misses unseen payload families; signatures catch the textbook ones
            if sig is None:
                return
            label, conf, detector = sig, 0.9, "signature"
        excerpt = mask(f"{method} {path}{'?' + query if query else ''} {body or ''}")[:BODY_EXCERPT]
        await self.detect(label, detector, conf, ip, "endpoint", path[:200], {"probs": {k: round(v, 3) for k, v in probs.items()}, "status": status, "excerpt": excerpt},
                          user_id=user_id, model=self.models_info.get("ids_http") if detector == "http_model" else None, excerpt=excerpt, method=method, status_code=status)

    async def on_event(self, *, event_type: str, ip: str | None, user_id=None, raw: dict | None = None, source: str = "auth") -> None:
        """Rules fed by security_events written elsewhere (auth service, gateway)."""
        await self.ensure_loaded()
        raw = raw or {}
        if event_type == "login_failed":
            await self._brute_force(ip, raw.get("email"))
        elif event_type == "refresh_token_reuse":
            await self.detect("unauthorized_access", "rule", 1.0, ip, "account", str(user_id) if user_id else None, {"rule": "refresh_token_reuse"}, user_id=user_id)
        elif event_type in ("mqtt_unknown_client", "mqtt_acl_denied", "revoked_gateway_attempt", "unauthorized_mqtt_client"):
            dev = raw.get("device_id") or raw.get("client_id") or raw.get("gateway_id")
            await self.detect("unauthorized_access", "rule", 1.0, raw.get("src_ip") or ip, "device", str(dev) if dev else None, {"rule": event_type, **{k: raw[k] for k in ("client_id", "topic") if k in raw}},
                              device_id=raw.get("device_id"))

    async def _brute_force(self, ip: str | None, email: str | None) -> None:
        thr, win = int(self.cfg("brute_force_threshold")), int(self.cfg("brute_force_window_s"))
        since = utcnow() - timedelta(seconds=win)
        async with self.session() as db:
            by_ip = by_acc = 0
            if ip:
                by_ip = (await db.execute(select(func.count()).select_from(LoginAttempt).where(LoginAttempt.ip == ip, LoginAttempt.success.is_(False), LoginAttempt.created_at >= since))).scalar_one()
            if email:
                by_acc = (await db.execute(select(func.count()).select_from(LoginAttempt).where(LoginAttempt.email_tried == email.lower(), LoginAttempt.success.is_(False), LoginAttempt.created_at >= since))).scalar_one()
            uid = (await db.execute(select(User.id).where(func.lower(User.email) == (email or "").lower()))).scalar_one_or_none() if email else None
        if by_ip >= thr or by_acc >= thr:
            await self.detect("brute_force", "rule", 1.0, ip, "account" if uid else "endpoint", str(uid) if uid else "/auth/login",
                              {"rule": "failed_logins", "by_ip": by_ip, "by_account": by_acc, "window_s": win, "threshold": thr}, user_id=uid)

    async def on_flow(self, flow: dict, ip: str | None, gateway_id=None) -> dict | None:
        await self.ensure_loaded()
        if self.flow is None:
            return None
        label, conf, probs = self.flow.predict(flow)
        if label != "normal" and conf >= float(self.cfg("flow_min_confidence")):
            await self.detect(label, "flow_model", conf, ip, "service", flow.get("service") or "network", {"probs": {k: round(v, 3) for k, v in probs.items()}, "flow": {k: flow.get(k) for k in self.flow.features}},
                              model=self.models_info.get("ids_flow"))
        return {"label": label, "confidence": round(conf, 3)}

    async def on_sensor_anomaly(self, *, line_id, device_id, kind: str, value: float, reason: str, line_name: str | None = None) -> None:
        await self.ensure_loaded()
        await self.detect("sensor_tampering", "rule", 1.0, None, "device", str(device_id) if device_id else None, {"rule": reason, "kind": kind, "value": value, "line_id": str(line_id) if line_id else None, "line": line_name},
                          device_id=device_id, line_id=line_id)

    # ------------------------------------------------------------------ detection -> case -> playbook
    async def detect(self, label: str, detector: str, confidence: float, ip: str | None, target_kind: str | None, target_ref: str | None, features: dict | None = None, *,
                     user_id=None, device_id=None, line_id=None, model=None, excerpt: str | None = None, method: str | None = None, status_code: int | None = None) -> uuid.UUID | None:
        await self.ensure_loaded()
        key = (label, str(user_id) if (label == "brute_force" and user_id) else (ip or target_ref))  # one brute-force detection per targeted account
        async with self._lock:
            now = time.monotonic()
            prev = self._recent.get(key)
            if prev and now - prev[0] < DEDUPE_S:  # a flood of identical detections is one detection
                async with self.session() as db:
                    d = await db.get(IdsDetection, prev[1])
                    if d is not None:
                        d.features = {**(d.features or {}), "repeat_count": int((d.features or {}).get("repeat_count", 1)) + 1}
                        await db.commit()
                return prev[1]
            sev = SEVERITY.get(label, "medium")
            async with self.session() as db:
                ev = SecurityEvent(source="api" if detector != "flow_model" else "network", event_type=f"ids_{label}", severity=sev, src_ip=ip, user_id=user_id,
                                   endpoint=target_ref if target_kind == "endpoint" else None, http_method=method, status_code=status_code, payload_excerpt=excerpt,
                                   raw={"detector": detector, "confidence": round(confidence, 3)})
                db.add(ev)
                await db.flush()
                det = IdsDetection(detector=detector, label=label, confidence=float(confidence), severity=sev, src_ip=ip, target_kind=target_kind, target_ref=target_ref,
                                   model_id=uuid.UUID(model) if model else None, features=features, event_ids=[ev.id])
                db.add(det)
                await db.flush()
                self._new_case = None
                if self.cfg(f"playbook.{label}"):
                    await self._playbook(db, det, user_id=user_id, device_id=device_id, line_id=line_id)
                await db.commit()
                if self._new_case:  # spec 11.2: forensics runs when a case is created (after the playbook, so the actions are part of the evidence)
                    await self.collect_evidence(self._new_case)
                self._recent[key] = (now, det.id)
                self.app.state.hub.publish("security", {"type": "detection", "id": str(det.id), "label": label, "severity": sev, "confidence": round(confidence, 3), "src_ip": ip, "case_id": str(det.case_id) if det.case_id else None})
                return det.id

    async def _next_case_number(self, db: AsyncSession) -> str:
        year = utcnow().year
        nums = (await db.execute(select(SecurityCase.case_number).where(SecurityCase.case_number.like(f"QTR-{year}-%")))).scalars().all()
        return f"QTR-{year}-{max((int(x.rsplit('-', 1)[1]) for x in nums), default=0) + 1:04d}"

    async def _case_for(self, db: AsyncSession, det: IdsDetection, title: str) -> tuple[SecurityCase, bool]:  # (case, is_new)
        """One open case per (attack type, source IP or target) in the last 24 h: repeated detections extend it instead of spamming new cases."""
        q = select(SecurityCase).where(SecurityCase.attack_type == det.label, SecurityCase.status.in_(OPEN), SecurityCase.last_seen_at >= utcnow() - timedelta(hours=24))
        for c in (await db.execute(q)).scalars():
            if (det.src_ip and det.src_ip in (c.src_ips or [])) or (not det.src_ip and c.target_ref == det.target_ref):
                c.last_seen_at = utcnow()
                if det.src_ip and det.src_ip not in (c.src_ips or []):
                    c.src_ips = [*(c.src_ips or []), det.src_ip]
                if SEV_ORDER[det.severity] > SEV_ORDER[c.severity]:
                    c.severity, det.features = det.severity, {**(det.features or {}), "escalated": True}
                c.ai_confidence = max(c.ai_confidence or 0, det.confidence)
                return c, False
        now = utcnow()
        c = SecurityCase(case_number=await self._next_case_number(db), title=title, attack_type=det.label, severity=det.severity, status="open", detected_at=now, first_seen_at=now,
                         last_seen_at=now, src_ips=[det.src_ip] if det.src_ip else [], target_kind=det.target_kind, target_ref=det.target_ref, ai_confidence=det.confidence)
        db.add(c)
        await db.flush()
        return c, True

    async def _playbook(self, db: AsyncSession, det: IdsDetection, *, user_id=None, device_id=None, line_id=None) -> SecurityCase:
        cfg, label, ip = self.cfg, det.label, det.src_ip
        title = f"{ATTACK_AR.get(label, label)}" + (f" من {ip}" if ip else "") + (f" على {det.target_ref}" if det.target_ref and det.target_kind not in ("endpoint", "account") else "")
        case, new = await self._case_for(db, det, title)
        det.case_id = case.id
        db.add(CaseTimeline(case_id=case.id, kind="detection", description=f"{det.detector}: {label} (ثقة {det.confidence:.2f})", ref_table="ids_detections", ref_id=str(det.id)))
        acts: list[ResponseAction] = []
        allow = list(cfg("admin_ip_allowlist"))
        if label == "brute_force":
            if user_id:
                acts.append(await response.lock_account(db, self, case.id, user_id, float(cfg("lock_minutes"))))
            if ip:
                acts.append(await response.block_ip(db, self, case.id, ip, float(cfg("block_hours_brute_force")), "brute_force"))
        elif label in ("sql_injection", "xss"):
            if ip:
                acts.append(await response.block_ip(db, self, case.id, ip, float(cfg("block_hours_injection")), label))
        elif label == "port_scan":
            if ip:
                acts.append(await response.block_ip(db, self, case.id, ip, float(cfg("block_hours_scan")), "port_scan", scope="both"))
        elif label in ("dos", "ddos"):
            if ip:
                acts.append(await response.rate_limit_ip(db, self, case.id, ip, float(cfg("rate_limit_minutes"))))
                if not new:  # still attacking after the first response: escalate to a block
                    acts.append(await response.block_ip(db, self, case.id, ip, float(cfg("block_hours_dos")), label))
        elif label == "unauthorized_access":
            if user_id:
                acts.append(await response.revoke_sessions(db, self, case.id, user_id))
            if device_id:
                did = uuid.UUID(str(device_id))
                acts.append(await response.quarantine_device(db, self, case.id, did))
                acts.append(await response.revoke_device_credentials(db, self, case.id, did))
        elif label == "suspicious_api":
            u = await db.get(User, user_id) if user_id else None
            if u is not None and u.role == "farmer":  # an automatic verdict never logs out an admin/super_admin: a case is opened for a human instead
                acts.append(await response.revoke_sessions(db, self, case.id, user_id))
        elif label == "sensor_tampering" and line_id:
            a = await response.set_line_safe_mode(db, case.id, uuid.UUID(str(line_id)))
            if a:
                acts.append(a)
        _ = allow
        for a in acts:
            db.add(CaseTimeline(case_id=case.id, kind="action", description=f"{'تلقائي' if a.automatic else 'يدوي'}: {a.action} ({a.status}) {a.result or ''}", ref_table="response_actions", ref_id=str(a.id)))
        if new or (det.features or {}).get("escalated"):  # one notification per case (plus one when it escalates), not one per repeated detection
            await self._notify(db, case, det, user_id=user_id if label in ("brute_force",) else None, line_id=line_id if label == "sensor_tampering" else None)
        if new:
            self._new_case = case.id
        return case

    async def _notify(self, db: AsyncSession, case: SecurityCase, det: IdsDetection, *, user_id=None, line_id=None) -> None:
        if SEV_ORDER[det.severity] < SEV_ORDER[str(self.cfg("notify_min_severity"))] and not user_id and not line_id:
            return
        title = f"🛡️ {case.case_number}: {ATTACK_AR.get(det.label, det.label)}"
        body = f"خطورة {det.severity} · ثقة {det.confidence:.0%}" + (f" · المصدر {det.src_ip}" if det.src_ip else "")
        targets: list[tuple[uuid.UUID, str, str]] = []
        if SEV_ORDER[det.severity] >= SEV_ORDER[str(self.cfg("notify_min_severity"))]:
            for sid in (await db.execute(select(User.id).where(User.role == "super_admin", User.status == "active", User.deleted_at.is_(None)))).scalars():
                targets.append((sid, title, body))
        if user_id:
            targets.append((user_id, "🛡️ تم رصد محاولات دخول متكررة على حسابك", "تم قفل الحساب مؤقتاً. إذا لم تكن أنت، تواصل مع مسؤول النظام."))
        if line_id:
            from app.models import Farm, IrrigationLine
            z = await db.get(IrrigationLine, uuid.UUID(str(line_id)))
            f = await db.get(Farm, z.farm_id) if z else None
            if f and z:
                targets.append((f.owner_id, f"⚠️ قراءات غير منطقية في خط الري «{z.name}»", "حُوِّل خط الري إلى الوضع اليدوي مؤقتاً حتى يتم فحص الحساس."))
                db.add(Alert(farm_id=f.id, line_id=z.id, kind="abnormal_value", severity="high", message_ar=f"قراءات غير منطقية في خط الري «{z.name}»: تم إيقاف الري التلقائي مؤقتاً.",
                             message_en=f"Implausible sensor readings in irrigation line '{z.name}': automatic irrigation paused."))
        for uid, t, b in targets:
            db.add(Notification(user_id=uid, title_ar=t, body_ar=b, data={"type": "security", "case_id": str(case.id)}, channel="in_app", sent_at=utcnow()))
        await db.flush()
        for uid, t, b in targets:
            try:
                await send_push(db, self.app.state.settings, uid, t, b, {"type": "security", "case_id": str(case.id)})
            except Exception:  # noqa: BLE001  push is best effort
                pass

    async def collect_evidence(self, case_id: uuid.UUID) -> None:
        try:
            async with self.session() as db:
                case = await db.get(SecurityCase, case_id)
                await self.app.state.vault.collect_case(db, case)
                await db.commit()
        except Exception as e:  # noqa: BLE001  evidence failure must never break detection/response
            log.error("evidence collection failed for %s: %r", case_id, e)

    # ------------------------------------------------------------------ housekeeping
    async def expire(self) -> int:
        """Reverts expired automatic actions (blocks are time-boxed; account locks expire on their own) and prunes the in-memory caches."""
        now, n = utcnow(), 0
        async with self.session() as db:
            for b in (await db.execute(select(BlockedIP).where(BlockedIP.expires_at.is_not(None), BlockedIP.expires_at <= now))).scalars():
                await db.delete(b)
                self.blocked.pop(str(b.ip), None)
                n += 1
            for ra in (await db.execute(select(ResponseAction).where(ResponseAction.status == "done", ResponseAction.expires_at.is_not(None), ResponseAction.expires_at <= now,
                                                                      ResponseAction.action.in_(("block_ip", "lock_account", "rate_limit_ip"))))).scalars():
                ra.status, ra.reverted_at = "reverted", now
                ra.result = f"{ra.result or ''} (expired)"
            await db.commit()
        for ip in [i for i, t in self.penalty.items() if t <= now]:
            self.penalty.pop(ip, None)
        return n

    async def sessions_count(self, db: AsyncSession) -> int:
        return (await db.execute(select(func.count()).select_from(UserSession).where(UserSession.revoked_at.is_(None), UserSession.expires_at > utcnow()))).scalar_one()


def tz_now() -> datetime:
    return datetime.now(timezone.utc)
