"""Security core API (spec section 8, super_admin only): events, IDS detections, cases + response actions, blocked IPs, sessions, device trust,
IDS models, settings, pentest reports. Evidence/forensics endpoints arrive in Phase 7. Every write is audit-logged by the middleware."""
import csv
import io
import ipaddress
import secrets
import uuid
from datetime import date, datetime, timedelta

from fastapi.responses import Response
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_db, require_role
from app.core.security import hash_password
from app.db.base import utcnow
from app.ids import response
from app.ids.labels import LABELS, SEV_ORDER
from app.services.benchmarks import BenchmarkResult, ingest
from app.ids.settings import DEFAULTS, load_settings, validate
from app.models import (InferenceBenchmark, BlockedIP, CaseTimeline, Device, DeviceCredential, IdsDetection, LoginAttempt, MLModel, PentestReport, ResponseAction, SecurityCase,
                        SecurityEvent, SecuritySetting, TrainingJob, User)
from app.models.identity import Session as UserSession

router = APIRouter(prefix="/security", tags=["security"], dependencies=[Depends(require_role("super_admin"))])
sa = require_role("super_admin")
Page = tuple[int, int]


def _page(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> Page:
    return limit, offset


async def _count(db: AsyncSession, q) -> int:
    return (await db.execute(q)).scalar_one()


def _eng(request: Request):
    return request.app.state.security


# ---------------------------------------------------------------- overview
@router.get("/overview")
async def overview(request: Request, db: AsyncSession = Depends(get_db)):
    since = utcnow() - timedelta(hours=24)
    by_role = dict((await db.execute(select(User.role, func.count()).where(User.deleted_at.is_(None)).group_by(User.role))).all())
    det = (await db.execute(select(IdsDetection).where(IdsDetection.created_at >= since))).scalars().all()
    by_label: dict[str, int] = {}
    by_sev: dict[str, int] = {}
    top_ips: dict[str, int] = {}
    for d in det:
        by_label[d.label] = by_label.get(d.label, 0) + 1
        by_sev[d.severity] = by_sev.get(d.severity, 0) + 1
        if d.src_ip:
            top_ips[str(d.src_ip)] = top_ips.get(str(d.src_ip), 0) + 1
    cases = (await db.execute(select(SecurityCase))).scalars().all()
    ttd = [(c.detected_at - c.first_seen_at).total_seconds() for c in cases if c.first_seen_at and c.detected_at]
    ttr = [(c.closed_at - c.detected_at).total_seconds() for c in cases if c.closed_at and c.detected_at and c.status == "closed"]
    return {
        "users_by_role": by_role,
        "active_sessions": await _eng(request).sessions_count(db),
        "failed_logins_24h": await _count(db, select(func.count()).select_from(LoginAttempt).where(LoginAttempt.success.is_(False), LoginAttempt.created_at >= since)),
        "security_events_24h": await _count(db, select(func.count()).select_from(SecurityEvent).where(SecurityEvent.created_at >= since)),
        "open_cases": sum(1 for c in cases if c.status in ("open", "investigating", "contained", "eradicated", "recovered")),
        "detections_24h": len(det), "detections_by_label": by_label, "detections_by_severity": by_sev,
        "top_source_ips": [{"ip": k, "count": v} for k, v in sorted(top_ips.items(), key=lambda kv: -kv[1])[:5]],
        "blocked_ips": await _count(db, select(func.count()).select_from(BlockedIP)),
        "pending_devices": await _count(db, select(func.count()).select_from(Device).where(Device.trust_status == "pending")),
        "mttd_s": round(sum(ttd) / len(ttd), 1) if ttd else None, "mttr_s": round(sum(ttr) / len(ttr), 1) if ttr else None,
        "ids_models": {"http": _eng(request).http.version if _eng(request).http else None, "flow": _eng(request).flow.version if _eng(request).flow else None},
    }


# ---------------------------------------------------------------- events & detections
def _event(e: SecurityEvent) -> dict:
    return {"id": e.id, "source": e.source, "event_type": e.event_type, "severity": e.severity, "src_ip": str(e.src_ip) if e.src_ip else None, "user_id": e.user_id,
            "endpoint": e.endpoint, "http_method": e.http_method, "status_code": e.status_code, "payload_excerpt": e.payload_excerpt, "created_at": e.created_at}


@router.get("/events")
async def events(source: str | None = None, severity: str | None = None, event_type: str | None = None, src_ip: str | None = None, pg: Page = Depends(_page), db: AsyncSession = Depends(get_db)):
    cond = [c for c, v in ((SecurityEvent.source == source, source), (SecurityEvent.severity == severity, severity), (SecurityEvent.event_type == event_type, event_type), (SecurityEvent.src_ip == src_ip, src_ip)) if v]
    total = await _count(db, select(func.count()).select_from(SecurityEvent).where(*cond))
    rows = (await db.execute(select(SecurityEvent).where(*cond).order_by(SecurityEvent.id.desc()).limit(pg[0]).offset(pg[1]))).scalars()
    return {"total": total, "items": [_event(e) for e in rows]}


def _det(d: IdsDetection) -> dict:
    return {"id": d.id, "detector": d.detector, "label": d.label, "confidence": d.confidence, "severity": d.severity, "src_ip": str(d.src_ip) if d.src_ip else None,
            "target_kind": d.target_kind, "target_ref": d.target_ref, "model_id": d.model_id, "features": d.features, "case_id": d.case_id, "created_at": d.created_at,
            "false_positive": bool((d.features or {}).get("false_positive"))}


@router.get("/detections")
async def detections(label: str | None = None, detector: str | None = None, min_confidence: float | None = Query(default=None, ge=0, le=1), src_ip: str | None = None,
                     include_false_positives: bool = False, pg: Page = Depends(_page), db: AsyncSession = Depends(get_db)):
    cond = [c for c, v in ((IdsDetection.label == label, label), (IdsDetection.detector == detector, detector), (IdsDetection.src_ip == src_ip, src_ip)) if v]
    if min_confidence is not None:
        cond.append(IdsDetection.confidence >= min_confidence)
    rows = (await db.execute(select(IdsDetection).where(*cond).order_by(IdsDetection.created_at.desc()).limit(500))).scalars().all()
    if not include_false_positives:
        rows = [d for d in rows if not (d.features or {}).get("false_positive")]
    return {"total": len(rows), "items": [_det(d) for d in rows[pg[1]:pg[1] + pg[0]]]}


@router.get("/detections/{det_id}")
async def get_detection(det_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    d = await db.get(IdsDetection, det_id)
    if d is None:
        raise HTTPException(404, "not_found")
    return _det(d)


@router.post("/detections/{det_id}/false-positive", status_code=204)
async def false_positive(det_id: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    d = await db.get(IdsDetection, det_id)
    if d is None:
        raise HTTPException(404, "not_found")
    d.features = {**(d.features or {}), "false_positive": True}
    if d.case_id:
        db.add(CaseTimeline(case_id=d.case_id, kind="note", description=f"الكشف {str(d.id)[:8]} صُنّف إيجابياً كاذباً", actor_id=p.user.id))
    await db.commit()


@router.post("/detections/{det_id}/open-case", status_code=201)
async def open_case(det_id: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    d = await db.get(IdsDetection, det_id)
    if d is None:
        raise HTTPException(404, "not_found")
    if d.case_id:
        return {"id": d.case_id, "existing": True}
    eng = _eng(request)
    case, _ = await eng._case_for(db, d, f"{d.label} من {d.src_ip}" if d.src_ip else d.label)
    d.case_id = case.id
    db.add(CaseTimeline(case_id=case.id, kind="detection", description=f"فُتحت القضية يدوياً من الكشف {str(d.id)[:8]}", ref_table="ids_detections", ref_id=str(d.id), actor_id=p.user.id))
    await db.commit()
    return {"id": case.id, "case_number": case.case_number, "existing": False}


# ---------------------------------------------------------------- cases
TRANSITIONS = {"open": {"investigating", "contained", "false_positive", "closed"}, "investigating": {"contained", "eradicated", "false_positive", "closed"},
               "contained": {"eradicated", "investigating", "false_positive", "closed"}, "eradicated": {"recovered", "closed"}, "recovered": {"closed"}, "closed": set(), "false_positive": set()}


def _case(c: SecurityCase) -> dict:
    return {"id": c.id, "case_number": c.case_number, "title": c.title, "attack_type": c.attack_type, "severity": c.severity, "status": c.status, "detected_at": c.detected_at,
            "first_seen_at": c.first_seen_at, "last_seen_at": c.last_seen_at, "src_ips": [str(i) for i in (c.src_ips or [])], "target_kind": c.target_kind, "target_ref": c.target_ref,
            "ai_confidence": c.ai_confidence, "assigned_to": c.assigned_to, "summary": c.summary, "root_cause": c.root_cause, "lessons_learned": c.lessons_learned,
            "closed_at": c.closed_at}


def _action(a: ResponseAction) -> dict:
    return {"id": a.id, "case_id": a.case_id, "action": a.action, "automatic": a.automatic, "params": a.params, "status": a.status, "result": a.result, "executed_at": a.executed_at,
            "expires_at": a.expires_at, "reverted_at": a.reverted_at, "executed_by": a.executed_by}


async def _case_or_404(db: AsyncSession, cid: uuid.UUID) -> SecurityCase:
    c = await db.get(SecurityCase, cid)
    if c is None:
        raise HTTPException(404, "not_found")
    return c


@router.get("/cases")
async def cases(status: str | None = None, severity: str | None = None, attack_type: str | None = None, pg: Page = Depends(_page), db: AsyncSession = Depends(get_db)):
    cond = [c for c, v in ((SecurityCase.status == status, status), (SecurityCase.severity == severity, severity), (SecurityCase.attack_type == attack_type, attack_type)) if v]
    total = await _count(db, select(func.count()).select_from(SecurityCase).where(*cond))
    rows = (await db.execute(select(SecurityCase).where(*cond).order_by(SecurityCase.detected_at.desc()).limit(pg[0]).offset(pg[1]))).scalars()
    return {"total": total, "items": [_case(c) for c in rows]}


@router.get("/cases/{cid}")
async def case_detail(cid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    c = await _case_or_404(db, cid)
    dets = (await db.execute(select(IdsDetection).where(IdsDetection.case_id == c.id).order_by(IdsDetection.created_at))).scalars().all()
    acts = (await db.execute(select(ResponseAction).where(ResponseAction.case_id == c.id).order_by(ResponseAction.executed_at))).scalars().all()
    tl = (await db.execute(select(CaseTimeline).where(CaseTimeline.case_id == c.id).order_by(CaseTimeline.ts))).scalars().all()
    return {**_case(c), "detections": [_det(d) for d in dets], "actions": [_action(a) for a in acts],
            "timeline": [{"id": t.id, "ts": t.ts, "kind": t.kind, "description": t.description, "ref_table": t.ref_table, "ref_id": t.ref_id, "actor_id": t.actor_id} for t in tl]}


@router.get("/cases/{cid}/timeline")
async def timeline(cid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    await _case_or_404(db, cid)
    tl = (await db.execute(select(CaseTimeline).where(CaseTimeline.case_id == cid).order_by(CaseTimeline.ts))).scalars().all()
    return {"items": [{"id": t.id, "ts": t.ts, "kind": t.kind, "description": t.description, "actor_id": t.actor_id} for t in tl]}


class CasePatch(BaseModel):
    status: str | None = Field(default=None, pattern="^(open|investigating|contained|eradicated|recovered|closed|false_positive)$")
    assigned_to: uuid.UUID | None = None
    summary: str | None = Field(default=None, max_length=4000)
    root_cause: str | None = Field(default=None, max_length=4000)
    lessons_learned: str | None = Field(default=None, max_length=4000)


@router.patch("/cases/{cid}")
async def patch_case(cid: uuid.UUID, body: CasePatch, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    c = await _case_or_404(db, cid)
    data = body.model_dump(exclude_unset=True)
    if "assigned_to" in data and data["assigned_to"] is not None:
        u = await db.get(User, data["assigned_to"])
        if u is None or u.role != "super_admin":
            raise HTTPException(422, "assignee_must_be_super_admin")
    if data.get("status") and data["status"] != c.status:
        if data["status"] not in TRANSITIONS[c.status]:
            raise HTTPException(409, "invalid_status_transition")
        old, c.status = c.status, data.pop("status")
        db.add(CaseTimeline(case_id=c.id, kind="status_change", description=f"{old} ← {c.status}", actor_id=p.user.id))
        if c.status in ("closed", "false_positive"):
            c.closed_at, c.closed_by = utcnow(), p.user.id
        if c.status == "false_positive":  # undo what the playbook did automatically
            eng = _eng(request)
            for a in (await db.execute(select(ResponseAction).where(ResponseAction.case_id == c.id, ResponseAction.status == "done", ResponseAction.automatic.is_(True)))).scalars().all():
                try:
                    await response.revert(db, eng, a, p.user.id)
                    db.add(CaseTimeline(case_id=c.id, kind="action", description=f"تراجع تلقائي عن {a.action} (إيجابي كاذب)", ref_table="response_actions", ref_id=str(a.id), actor_id=p.user.id))
                except ValueError:
                    pass
    data.pop("status", None)
    for k, v in data.items():
        setattr(c, k, v)
    await db.commit()
    return _case(c)


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@router.post("/cases/{cid}/notes", status_code=201)
async def add_note(cid: uuid.UUID, body: NoteIn, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    await _case_or_404(db, cid)
    t = CaseTimeline(case_id=cid, kind="note", description=body.text, actor_id=p.user.id)
    db.add(t)
    await db.commit()
    return {"id": t.id}


@router.get("/cases/{cid}/actions")
async def case_actions(cid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    await _case_or_404(db, cid)
    return {"items": [_action(a) for a in (await db.execute(select(ResponseAction).where(ResponseAction.case_id == cid).order_by(ResponseAction.executed_at))).scalars()]}


class ActionIn(BaseModel):
    action: str = Field(pattern="^(block_ip|unblock_ip|lock_account|unlock_account|revoke_sessions|quarantine_device|revoke_device_credentials|rate_limit_ip)$")
    ip: str | None = None
    user_id: uuid.UUID | None = None
    device_id: uuid.UUID | None = None
    hours: float = Field(default=24, gt=0, le=24 * 30)
    minutes: float = Field(default=15, gt=0, le=60 * 24 * 7)
    confirm: bool = False


@router.post("/cases/{cid}/actions", status_code=201)
async def manual_action(cid: uuid.UUID, body: ActionIn, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    """Manual incident-response action. Same guard rails as the automatic playbooks."""
    c = await _case_or_404(db, cid)
    if not body.confirm:
        raise HTTPException(422, "confirmation_required")
    eng, uid = _eng(request), p.user.id
    a = body.action
    if a in ("block_ip", "unblock_ip", "rate_limit_ip"):
        try:
            ip = str(ipaddress.ip_address(body.ip or ""))
        except ValueError:
            raise HTTPException(422, "invalid_ip")
        if a == "block_ip":
            ra = await response.block_ip(db, eng, c.id, ip, body.hours, "manual", automatic=False, user_id=uid)
        elif a == "unblock_ip":
            ra = await response.unblock_ip(db, eng, c.id, ip, user_id=uid)
        else:
            ra = await response.rate_limit_ip(db, eng, c.id, ip, body.minutes, automatic=False, user_id=uid)
    elif a in ("lock_account", "unlock_account", "revoke_sessions"):
        if body.user_id is None:
            raise HTTPException(422, "user_id_required")
        fn = {"lock_account": lambda: response.lock_account(db, eng, c.id, body.user_id, body.minutes, automatic=False, user_id=uid),
              "unlock_account": lambda: response.unlock_account(db, eng, c.id, body.user_id, user_id=uid),
              "revoke_sessions": lambda: response.revoke_sessions(db, eng, c.id, body.user_id, automatic=False, user_id=uid)}[a]
        ra = await fn()
    else:
        if body.device_id is None:
            raise HTTPException(422, "device_id_required")
        fn = response.quarantine_device if a == "quarantine_device" else response.revoke_device_credentials
        ra = await fn(db, eng, c.id, body.device_id, automatic=False, user_id=uid)
    db.add(CaseTimeline(case_id=c.id, kind="action", description=f"يدوي: {ra.action} ({ra.status}) {ra.result or ''}", ref_table="response_actions", ref_id=str(ra.id), actor_id=uid))
    await db.commit()
    if ra.status == "failed":
        raise HTTPException(409, ra.result or "action_failed")
    return _action(ra)


@router.post("/actions/{action_id}/revert")
async def revert_action(action_id: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    ra = await db.get(ResponseAction, action_id)
    if ra is None:
        raise HTTPException(404, "not_found")
    try:
        await response.revert(db, _eng(request), ra, p.user.id)
    except ValueError:
        raise HTTPException(409, "not_reversible")
    db.add(CaseTimeline(case_id=ra.case_id, kind="action", description=f"تراجع عن {ra.action}", ref_table="response_actions", ref_id=str(ra.id), actor_id=p.user.id))
    await db.commit()
    return _action(ra)


# ---------------------------------------------------------------- blocked IPs
class BlockIn(BaseModel):
    ip: str
    hours: float | None = Field(default=24, gt=0, le=24 * 365)  # None = permanent
    reason: str = Field(default="manual", max_length=500)
    scope: str = Field(default="cloud", pattern="^(cloud|edge|both)$")


@router.get("/blocked-ips")
async def blocked_ips(db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(BlockedIP).order_by(BlockedIP.created_at.desc()))).scalars()
    return {"items": [{"ip": str(b.ip), "reason": b.reason, "case_id": b.case_id, "automatic": b.blocked_by is None, "created_at": b.created_at, "expires_at": b.expires_at, "scope": b.scope} for b in rows]}


@router.post("/blocked-ips", status_code=201)
async def block(body: BlockIn, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    try:
        ip = str(ipaddress.ip_address(body.ip))
    except ValueError:
        raise HTTPException(422, "invalid_ip")
    eng = _eng(request)
    await eng.ensure_loaded()
    if response.is_protected_ip(ip, list(eng.cfg("admin_ip_allowlist"))):
        raise HTTPException(409, "protected_ip")
    if request.client and request.client.host == ip:
        raise HTTPException(409, "cannot_block_own_ip")
    exp = utcnow() + timedelta(hours=body.hours) if body.hours else None
    row = await db.get(BlockedIP, ip)
    if row is None:
        db.add(BlockedIP(ip=ip, reason=body.reason, blocked_by=p.user.id, expires_at=exp, scope=body.scope))
    else:
        row.reason, row.blocked_by, row.expires_at, row.scope = body.reason, p.user.id, exp, body.scope
    await db.commit()
    eng.blocked[ip] = exp
    return {"ip": ip, "expires_at": exp}


@router.delete("/blocked-ips/{ip}", status_code=204)
async def unblock(ip: str, request: Request, db: AsyncSession = Depends(get_db)):
    try:
        ip = str(ipaddress.ip_address(ip))
    except ValueError:
        raise HTTPException(422, "invalid_ip")
    row = await db.get(BlockedIP, ip)
    if row is None:
        raise HTTPException(404, "not_found")
    await db.delete(row)
    await db.commit()
    _eng(request).blocked.pop(ip, None)


# ---------------------------------------------------------------- sessions
@router.get("/sessions")
async def sessions(user_id: uuid.UUID | None = None, pg: Page = Depends(_page), db: AsyncSession = Depends(get_db)):
    cond = [UserSession.revoked_at.is_(None), UserSession.expires_at > utcnow()] + ([UserSession.user_id == user_id] if user_id else [])
    total = await _count(db, select(func.count()).select_from(UserSession).where(*cond))
    rows = (await db.execute(select(UserSession, func.coalesce(User.email, User.phone), User.role).join(User, User.id == UserSession.user_id).where(*cond).order_by(UserSession.created_at.desc()).limit(pg[0]).offset(pg[1]))).all()
    return {"total": total, "items": [{"id": s.id, "user_id": s.user_id, "email": e, "role": r, "ip": str(s.ip) if s.ip else None, "user_agent": s.user_agent, "created_at": s.created_at, "expires_at": s.expires_at} for s, e, r in rows]}


@router.delete("/sessions/{sid}", status_code=204)
async def revoke_session(sid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    s = await db.get(UserSession, sid)
    if s is None:
        raise HTTPException(404, "not_found")
    if s.revoked_at is None:
        s.revoked_at, s.revoked_reason = utcnow(), "admin"
        await db.commit()


# ---------------------------------------------------------------- device trust
def _device(d: Device) -> dict:
    return {"id": d.id, "farm_id": d.farm_id, "type": d.type, "mqtt_client_id": d.mqtt_client_id, "mac": d.mac, "hardware_model": d.hardware_model, "trust_status": d.trust_status,
            "last_seen_at": d.last_seen_at, "approved_at": d.approved_at, "registered_by": d.registered_by}


@router.get("/devices")
async def devices(trust_status: str | None = None, pg: Page = Depends(_page), db: AsyncSession = Depends(get_db)):
    cond = [Device.trust_status == trust_status] if trust_status else []
    total = await _count(db, select(func.count()).select_from(Device).where(*cond))
    rows = (await db.execute(select(Device).where(*cond).order_by(Device.mqtt_client_id).limit(pg[0]).offset(pg[1]))).scalars()
    return {"total": total, "items": [_device(d) for d in rows]}


async def _device_or_404(db: AsyncSession, did: uuid.UUID) -> Device:
    d = await db.get(Device, did)
    if d is None:
        raise HTTPException(404, "not_found")
    return d


@router.post("/devices/{did}/approve")
async def approve_device(did: uuid.UUID, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    d = await _device_or_404(db, did)
    if d.trust_status == "revoked":
        raise HTTPException(409, "device_revoked")  # a revoked device is replaced, never resurrected
    d.trust_status, d.approved_by, d.approved_at = "approved", p.user.id, utcnow()
    await db.commit()
    return _device(d)


@router.post("/devices/{did}/quarantine")
async def quarantine(did: uuid.UUID, db: AsyncSession = Depends(get_db)):
    d = await _device_or_404(db, did)
    d.trust_status = "quarantined"
    await db.commit()
    return _device(d)


@router.post("/devices/{did}/revoke")
async def revoke_device(did: uuid.UUID, db: AsyncSession = Depends(get_db)):
    d = await _device_or_404(db, did)
    for c in (await db.execute(select(DeviceCredential).where(DeviceCredential.device_id == d.id, DeviceCredential.revoked_at.is_(None)))).scalars():
        c.revoked_at = utcnow()
    d.trust_status = "revoked"
    await db.commit()
    return _device(d)


@router.post("/devices/{did}/credentials", status_code=201)
async def issue_credentials(did: uuid.UUID, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    """Issues MQTT credentials for an APPROVED device. The secret is returned once and stored only as an Argon2id hash."""
    d = await _device_or_404(db, did)
    if d.trust_status != "approved":
        raise HTTPException(409, "device_not_approved")
    for c in (await db.execute(select(DeviceCredential).where(DeviceCredential.device_id == d.id, DeviceCredential.revoked_at.is_(None)))).scalars():
        c.revoked_at = utcnow()
    secret = secrets.token_urlsafe(24)
    cred = await db.execute(select(DeviceCredential).where(DeviceCredential.mqtt_username == d.mqtt_client_id))
    old = cred.scalar_one_or_none()
    if old is not None:  # mqtt_username is unique: reuse the row for re-issue instead of colliding
        old.secret_hash, old.issued_by, old.issued_at, old.revoked_at, old.kind = hash_password(secret), p.user.id, utcnow(), None, "password"
    else:
        db.add(DeviceCredential(device_id=d.id, kind="password", mqtt_username=d.mqtt_client_id, secret_hash=hash_password(secret), issued_by=p.user.id))
    await db.commit()
    return {"mqtt_username": d.mqtt_client_id, "mqtt_password": secret, "note": "shown once; load it into the broker with scripts/mqtt/add_device.sh"}


# ---------------------------------------------------------------- IDS models
def _model(m: MLModel) -> dict:
    return {"id": m.id, "purpose": m.purpose, "algorithm": m.algorithm, "version": m.version, "sha256": m.sha256, "metrics": m.metrics, "trained_at": m.trained_at, "is_active": m.is_active,
            "deployed_targets": m.deployed_targets}


@router.get("/models/ids")
async def ids_models(db: AsyncSession = Depends(get_db)):
    ms = (await db.execute(select(MLModel).where(MLModel.purpose.in_(("ids_flow", "ids_http"))).order_by(MLModel.trained_at.desc().nullslast()))).scalars().all()
    jobs = (await db.execute(select(TrainingJob).where(TrainingJob.purpose.in_(("ids_flow", "ids_http"))).order_by(TrainingJob.started_at.desc().nullslast()).limit(10))).scalars().all()
    return {"models": [_model(m) for m in ms], "jobs": [{"id": j.id, "purpose": j.purpose, "status": j.status} for j in jobs]}


@router.post("/models/ids/{model_id}/activate")
async def activate_ids_model(model_id: uuid.UUID, request: Request, db: AsyncSession = Depends(get_db)):
    m = await db.get(MLModel, model_id)
    if m is None or m.purpose not in ("ids_flow", "ids_http"):
        raise HTTPException(404, "not_found")
    if not m.sha256 or not m.file_path:
        raise HTTPException(422, "model_has_no_file")
    for o in (await db.execute(select(MLModel).where(MLModel.purpose == m.purpose, MLModel.is_active.is_(True)))).scalars():
        o.is_active = False
    m.is_active = True
    await db.commit()
    _eng(request).reload_models()
    await _eng(request).ensure_loaded()
    return _model(m)


@router.post("/models/ids/retrain", status_code=202)
async def retrain(purpose: str = Query(pattern="^(ids_flow|ids_http)$"), db: AsyncSession = Depends(get_db)):
    """Queues a job; training runs outside the API (make train-ids)."""
    if await _count(db, select(func.count()).select_from(TrainingJob).where(TrainingJob.purpose == purpose, TrainingJob.status.in_(("queued", "running")))):
        raise HTTPException(409, "training_already_queued")
    j = TrainingJob(purpose=purpose, status="queued", params={"requested_via": "security"})
    db.add(j)
    await db.commit()
    return {"id": j.id, "status": j.status}


# ---------------------------------------------------------------- settings
@router.get("/settings")
async def get_settings(db: AsyncSession = Depends(get_db)):
    return {"settings": await load_settings(db), "defaults": DEFAULTS}


class SettingsIn(BaseModel):
    values: dict[str, object] = Field(max_length=60)


@router.put("/settings")
async def put_settings(body: SettingsIn, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    clean: dict[str, object] = {}
    for k, v in body.values.items():
        try:
            clean[k] = validate(k, v)
        except (ValueError, TypeError) as e:
            raise HTTPException(422, f"{k}:{e}")
    for k, v in clean.items():
        row = await db.get(SecuritySetting, k)
        if row is None:
            db.add(SecuritySetting(key=k, value=v, updated_by=p.user.id))
        else:
            row.value, row.updated_by, row.updated_at = v, p.user.id, utcnow()
    await db.commit()
    eng = _eng(request)
    eng._loaded = False
    await eng.ensure_loaded()
    return {"settings": await load_settings(db)}


# ---------------------------------------------------------------- pentest reports
class FindingIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    severity: str = Field(pattern="^(info|low|medium|high|critical)$")
    cvss: float | None = Field(default=None, ge=0, le=10)
    component: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    recommendation: str | None = Field(default=None, max_length=4000)
    status: str = Field(default="open", pattern="^(open|in_progress|fixed|accepted|wont_fix)$")


class PentestIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    scope: str | None = Field(default=None, max_length=4000)
    methodology: str | None = Field(default=None, max_length=4000)
    tools: str | None = Field(default=None, max_length=1000)
    performed_at: date | None = None
    findings: list[FindingIn] = Field(default_factory=list, max_length=200)


def _pt(r: PentestReport) -> dict:
    return {"id": r.id, "title": r.title, "scope": r.scope, "methodology": r.methodology, "tools": r.tools, "performed_by": r.performed_by, "performed_at": r.performed_at, "findings": r.findings or []}


@router.get("/pentest-reports")
async def pentests(db: AsyncSession = Depends(get_db)):
    return {"items": [_pt(r) for r in (await db.execute(select(PentestReport).order_by(PentestReport.performed_at.desc().nullslast()))).scalars()]}


@router.post("/pentest-reports", status_code=201)
async def create_pentest(body: PentestIn, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    r = PentestReport(**{**body.model_dump(exclude={"findings"}), "performed_at": body.performed_at or utcnow().date()}, findings=[f.model_dump() for f in body.findings], performed_by=p.user.id)
    db.add(r)
    await db.commit()
    return _pt(r)


@router.put("/pentest-reports/{rid}")
async def update_pentest(rid: uuid.UUID, body: PentestIn, db: AsyncSession = Depends(get_db)):
    r = await db.get(PentestReport, rid)
    if r is None:
        raise HTTPException(404, "not_found")
    for k, v in body.model_dump(exclude={"findings"}).items():
        setattr(r, k, v)
    r.findings = [f.model_dump() for f in body.findings]
    await db.commit()
    return _pt(r)


# ---------------------------------------------------------------- benchmarks (edge vs cloud)
_PURPOSES = {"ids": ("ids_http", "ids_flow"), "irrigation": ("irrigation",)}


async def _bench_rows(db: AsyncSession, purpose: str):
    q = (select(InferenceBenchmark, MLModel.purpose, MLModel.algorithm, MLModel.version).join(MLModel, MLModel.id == InferenceBenchmark.model_id)
         .where(MLModel.purpose.in_(_PURPOSES[purpose])).order_by(InferenceBenchmark.run_at.desc()).limit(500))
    return (await db.execute(q)).all()


def _bench(b, purpose, algo, version) -> dict:
    return {"id": b.id, "model_purpose": purpose, "algorithm": algo, "model_version": version, "location": b.location, "samples": b.samples, "latency_ms_p50": b.latency_ms_p50,
            "latency_ms_p95": b.latency_ms_p95, "accuracy": b.accuracy, "f1_macro": b.f1_macro, "cpu_pct": b.cpu_pct, "ram_mb": b.ram_mb, "run_at": b.run_at, "notes": b.notes}


@router.get("/benchmarks")
async def benchmarks(purpose: str = Query(default="ids", pattern="^(ids|irrigation)$"), db: AsyncSession = Depends(get_db)):
    return {"items": [_bench(*r) for r in await _bench_rows(db, purpose)]}


@router.get("/benchmarks/export")
async def benchmarks_csv(purpose: str = Query(default="ids", pattern="^(ids|irrigation)$"), db: AsyncSession = Depends(get_db)):
    buf = io.StringIO()
    w = csv.writer(buf)
    cols = ["run_at", "location", "model_purpose", "algorithm", "model_version", "samples", "latency_ms_p50", "latency_ms_p95", "accuracy", "f1_macro", "cpu_pct", "ram_mb", "notes"]
    w.writerow(cols)
    for r in await _bench_rows(db, purpose):
        d = _bench(*r)
        w.writerow([d[c] for c in cols])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="benchmarks_{purpose}.csv"'})


@router.post("/benchmarks", status_code=201)
async def import_benchmark(body: BenchmarkResult, db: AsyncSession = Depends(get_db)):
    """Imports the JSON produced by ml/benchmarks/run_benchmark.py (run it on the gateway for edge, on the server for cloud)."""
    try:
        rows = await ingest(db, body)
    except ValueError as e:
        raise HTTPException(422, str(e))
    await db.commit()
    return {"imported": len(rows)}
