"""Append-only, hash-chained chain of custody. Every entry commits to the previous one, so editing or deleting any row breaks verification
(and the table has update/delete triggers on SQLite and, in the Postgres DDL, a revoked-privileges forensics role)."""
import asyncio
import hashlib
import json
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.models.security import ChainOfCustody

_lock = asyncio.Lock()
ACTIONS = ("collected", "sealed", "viewed", "downloaded", "verified", "exported", "transferred", "decrypted")


def _ts(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).replace(tzinfo=None).isoformat(timespec="microseconds") if ts.tzinfo else ts.isoformat(timespec="microseconds")


def entry_hash(prev: str | None, f: dict) -> str:
    body = {"evidence_id": str(f["evidence_id"]), "action": f["action"], "actor_id": str(f["actor_id"]) if f["actor_id"] else None, "actor_ip": f["actor_ip"],
            "ts": _ts(f["ts"]), "sha256_observed": f["sha256_observed"], "integrity_ok": f["integrity_ok"], "note": f["note"]}
    return hashlib.sha256(((prev or "") + "|" + json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)).encode()).hexdigest()


async def append(db: AsyncSession, evidence_id: uuid.UUID, action: str, *, actor_id: uuid.UUID | None = None, actor_ip: str | None = None, sha256_observed: str | None = None,
                 integrity_ok: bool | None = None, note: str | None = None) -> ChainOfCustody:
    assert action in ACTIONS
    async with _lock:
        prev = (await db.execute(select(ChainOfCustody.entry_hash).order_by(ChainOfCustody.id.desc()).limit(1))).scalar_one_or_none()
        f = dict(evidence_id=evidence_id, action=action, actor_id=actor_id, actor_ip=actor_ip, ts=utcnow(), sha256_observed=sha256_observed, integrity_ok=integrity_ok, note=note)
        row = ChainOfCustody(**f, prev_entry_hash=prev, entry_hash=entry_hash(prev, f))
        db.add(row)
        await db.flush()
        return row


async def verify_chain(db: AsyncSession) -> dict:
    prev, n = None, 0
    for r in (await db.execute(select(ChainOfCustody).order_by(ChainOfCustody.id))).scalars():
        n += 1
        f = dict(evidence_id=r.evidence_id, action=r.action, actor_id=r.actor_id, actor_ip=str(r.actor_ip) if r.actor_ip else None, ts=r.ts,
                 sha256_observed=r.sha256_observed, integrity_ok=r.integrity_ok, note=r.note)
        if r.prev_entry_hash != prev or r.entry_hash != entry_hash(prev, f):
            return {"valid": False, "checked": n, "first_bad_id": r.id}
        prev = r.entry_hash
    return {"valid": True, "checked": n, "first_bad_id": None}
