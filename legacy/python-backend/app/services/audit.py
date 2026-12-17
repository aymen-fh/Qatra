import asyncio
import hashlib
import json
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.models.security import AuditLog

_lock = asyncio.Lock()  # serialises chain appends inside one process (multi-worker: use a PG advisory lock)


def _canon_ts(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).replace(tzinfo=None).isoformat(timespec="microseconds")


def compute_hash(prev_hash: str | None, row: dict) -> str:
    body = {
        "actor_id": str(row["actor_id"]) if row["actor_id"] else None,
        "actor_role": row["actor_role"], "action": row["action"], "entity": row["entity"],
        "entity_id": row["entity_id"], "before": row["before"], "after": row["after"],
        "ip": row["ip"], "user_agent": row["user_agent"], "ts": _canon_ts(row["ts"]),
    }
    payload = (prev_hash or "") + "|" + json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(payload.encode()).hexdigest()


async def record(db: AsyncSession, *, actor_id: uuid.UUID | None, actor_role: str | None, action: str,
                 entity: str | None = None, entity_id: str | None = None, before: dict | None = None,
                 after: dict | None = None, ip: str | None = None, user_agent: str | None = None) -> AuditLog:
    async with _lock:
        prev = (await db.execute(select(AuditLog.hash).order_by(AuditLog.id.desc()).limit(1))).scalar_one_or_none()
        row = dict(actor_id=actor_id, actor_role=actor_role, action=action, entity=entity, entity_id=entity_id,
                   before=before, after=after, ip=ip, user_agent=(user_agent or "")[:400] or None, ts=utcnow())
        entry = AuditLog(**row, prev_hash=prev, hash=compute_hash(prev, row))
        db.add(entry)
        await db.commit()
        return entry


async def verify_chain(db: AsyncSession) -> dict:
    if db.bind.dialect.name == "postgresql":  # the database owns the chain (trigger t_audit_hash): verify it with its own function
        bad = (await db.execute(text("SELECT verify_audit_chain()"))).scalar_one()
        n = (await db.execute(select(func.count()).select_from(AuditLog))).scalar_one()
        return {"valid": bad is None, "checked": n, "first_bad_id": bad}
    prev: str | None = None
    count = 0
    rows = (await db.execute(select(AuditLog).order_by(AuditLog.id))).scalars()
    for r in rows:
        count += 1
        row = dict(actor_id=r.actor_id, actor_role=r.actor_role, action=r.action, entity=r.entity, entity_id=r.entity_id,
                   before=r.before, after=r.after, ip=r.ip, user_agent=r.user_agent, ts=r.ts)
        if r.prev_hash != prev or r.hash != compute_hash(prev, row):
            return {"valid": False, "checked": count, "first_bad_id": r.id}
        prev = r.hash
    return {"valid": True, "checked": count, "first_bad_id": None}
