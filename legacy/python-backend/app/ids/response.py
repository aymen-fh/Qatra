"""Reversible incident-response actions (spec 11.1). Every action is recorded in `response_actions`, has an expiry where it makes sense, and an inverse.

Guard rails: loopback/allowlisted IPs are never auto-blocked; the last active super_admin is never locked."""
import ipaddress
import uuid
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.models import BlockedIP, Device, DeviceCredential, ResponseAction, User, IrrigationLine
from app.models.identity import Session as UserSession


def is_protected_ip(ip: str | None, allowlist: list[str]) -> bool:
    if not ip:
        return True
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return True
    return a.is_loopback or a.is_unspecified or str(a) in allowlist


async def _record(db: AsyncSession, case_id, action: str, params: dict, automatic: bool, user_id, status: str, result: str, expires=None) -> ResponseAction:
    ra = ResponseAction(case_id=case_id, action=action, automatic=automatic, params=params, status=status, result=result, executed_by=user_id,
                        executed_at=utcnow(), expires_at=expires)
    db.add(ra)
    await db.flush()
    return ra


async def block_ip(db, engine, case_id, ip: str, hours: float, reason: str, *, automatic=True, user_id=None, scope="cloud") -> ResponseAction:
    if is_protected_ip(ip, engine.settings.get("admin_ip_allowlist", [])):
        return await _record(db, case_id, "block_ip", {"ip": ip}, automatic, user_id, "failed", "protected_ip")
    exp = utcnow() + timedelta(hours=hours)
    row = await db.get(BlockedIP, ip)
    if row is None:
        db.add(BlockedIP(ip=ip, reason=reason[:500], case_id=case_id, blocked_by=user_id, expires_at=exp, scope=scope))
    else:
        row.reason, row.expires_at, row.case_id, row.scope = reason[:500], exp, case_id, scope
    engine.blocked[ip] = exp
    return await _record(db, case_id, "block_ip", {"ip": ip, "hours": hours, "scope": scope}, automatic, user_id, "done", f"blocked until {exp.isoformat()}", exp)


async def unblock_ip(db, engine, case_id, ip: str, *, automatic=False, user_id=None) -> ResponseAction:
    row = await db.get(BlockedIP, ip)
    if row is not None:
        await db.delete(row)
    engine.blocked.pop(ip, None)
    return await _record(db, case_id, "unblock_ip", {"ip": ip}, automatic, user_id, "done", "unblocked")


async def lock_account(db, engine, case_id, user_id_target: uuid.UUID, minutes: float, *, automatic=True, user_id=None) -> ResponseAction:
    u = await db.get(User, user_id_target)
    if u is None or u.deleted_at is not None:
        return await _record(db, case_id, "lock_account", {"user_id": str(user_id_target)}, automatic, user_id, "failed", "unknown_user")
    if u.role == "super_admin":
        active = (await db.execute(select(func.count()).select_from(User).where(User.role == "super_admin", User.status == "active", User.deleted_at.is_(None)))).scalar_one()
        if active <= 1:
            return await _record(db, case_id, "lock_account", {"user_id": str(u.id)}, automatic, user_id, "failed", "last_super_admin")
    until = utcnow() + timedelta(minutes=minutes)
    u.locked_until = until
    await db.execute(update(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None)).values(revoked_at=utcnow(), revoked_reason="admin"))
    return await _record(db, case_id, "lock_account", {"user_id": str(u.id), "minutes": minutes}, automatic, user_id, "done", f"locked until {until.isoformat()}", until)


async def unlock_account(db, engine, case_id, user_id_target: uuid.UUID, *, automatic=False, user_id=None) -> ResponseAction:
    u = await db.get(User, user_id_target)
    if u is None:
        return await _record(db, case_id, "unlock_account", {"user_id": str(user_id_target)}, automatic, user_id, "failed", "unknown_user")
    u.locked_until, u.failed_login_count = None, 0
    if u.status == "locked":
        u.status = "active"
    return await _record(db, case_id, "unlock_account", {"user_id": str(u.id)}, automatic, user_id, "done", "unlocked")


async def revoke_sessions(db, engine, case_id, user_id_target: uuid.UUID, *, automatic=True, user_id=None) -> ResponseAction:
    res = await db.execute(update(UserSession).where(UserSession.user_id == user_id_target, UserSession.revoked_at.is_(None)).values(revoked_at=utcnow(), revoked_reason="admin"))
    return await _record(db, case_id, "revoke_sessions", {"user_id": str(user_id_target)}, automatic, user_id, "done", f"{res.rowcount} sessions revoked")


async def quarantine_device(db, engine, case_id, device_id: uuid.UUID, *, automatic=True, user_id=None) -> ResponseAction:
    d = await db.get(Device, device_id)
    if d is None:
        return await _record(db, case_id, "quarantine_device", {"device_id": str(device_id)}, automatic, user_id, "failed", "unknown_device")
    prev = d.trust_status
    d.trust_status = "quarantined"
    return await _record(db, case_id, "quarantine_device", {"device_id": str(d.id), "previous": prev}, automatic, user_id, "done", "quarantined")


async def revoke_device_credentials(db, engine, case_id, device_id: uuid.UUID, *, automatic=True, user_id=None) -> ResponseAction:
    d = await db.get(Device, device_id)
    if d is None:
        return await _record(db, case_id, "revoke_device_credentials", {"device_id": str(device_id)}, automatic, user_id, "failed", "unknown_device")
    res = await db.execute(update(DeviceCredential).where(DeviceCredential.device_id == d.id, DeviceCredential.revoked_at.is_(None)).values(revoked_at=utcnow()))
    prev, d.trust_status = d.trust_status, "revoked"
    return await _record(db, case_id, "revoke_device_credentials", {"device_id": str(d.id), "previous": prev}, automatic, user_id, "done", f"{res.rowcount} credentials revoked")


async def rate_limit_ip(db, engine, case_id, ip: str, minutes: float, *, automatic=True, user_id=None) -> ResponseAction:
    if is_protected_ip(ip, engine.settings.get("admin_ip_allowlist", [])):
        return await _record(db, case_id, "rate_limit_ip", {"ip": ip}, automatic, user_id, "failed", "protected_ip")
    exp = utcnow() + timedelta(minutes=minutes)
    engine.penalty[ip] = exp
    return await _record(db, case_id, "rate_limit_ip", {"ip": ip, "minutes": minutes}, automatic, user_id, "done", f"limited until {exp.isoformat()}", exp)


async def set_line_safe_mode(db, case_id, line_id: uuid.UUID, *, automatic=True, user_id=None) -> ResponseAction | None:
    """sensor_tampering: stop AI auto-irrigation for the line (mode auto -> manual). Reverted by restoring the previous mode."""
    z = await db.get(IrrigationLine, line_id)
    if z is None or z.mode != "auto":
        return None
    z.mode = "manual"
    return await _record(db, case_id, "notify", {"line_id": str(z.id), "safe_mode": True, "previous_mode": "auto"}, automatic, user_id, "done", "line switched to manual (safe mode)")


async def revert(db, engine, ra: ResponseAction, user_id) -> str:
    """Applies the inverse of a done action. Returns a short result string; raises ValueError when there is nothing to revert."""
    if ra.status != "done":
        raise ValueError("not_reversible")
    p = ra.params or {}
    if ra.action == "block_ip":
        await unblock_ip(db, engine, ra.case_id, p["ip"], user_id=user_id)
    elif ra.action == "lock_account":
        await unlock_account(db, engine, ra.case_id, uuid.UUID(p["user_id"]), user_id=user_id)
    elif ra.action == "rate_limit_ip":
        engine.penalty.pop(p["ip"], None)
    elif ra.action == "quarantine_device":  # revoked credentials are NOT restored: a revoked device must be re-issued by the super admin
        d = await db.get(Device, uuid.UUID(p["device_id"]))
        if d is not None:
            d.trust_status = p.get("previous", "pending")
    elif ra.action == "notify" and p.get("safe_mode"):
        z = await db.get(IrrigationLine, uuid.UUID(p["line_id"]))
        if z is not None and z.mode == "manual":
            z.mode = p.get("previous_mode", "auto")
    else:
        raise ValueError("not_reversible")
    ra.status, ra.reverted_at, ra.reverted_by = "reverted", utcnow(), user_id
    return "reverted"
