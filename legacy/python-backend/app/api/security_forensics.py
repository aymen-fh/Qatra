"""Forensics API (super_admin only): evidence vault, chain of custody, forensic reports. Every access to evidence writes a custody entry."""
import hashlib
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_db, require_role
from app.forensics import custody, report
from app.models import SecurityCase
from app.models.security import ChainOfCustody, Evidence, ForensicReport
from app.services import audit

router = APIRouter(prefix="/security", tags=["forensics"], dependencies=[Depends(require_role("super_admin"))])
sa = require_role("super_admin")


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _ev(e: Evidence) -> dict:
    return {"id": e.id, "case_id": e.case_id, "evidence_number": e.evidence_number, "kind": e.kind, "description": e.description, "time_from": e.time_from, "time_to": e.time_to,
            "size_bytes": e.size_bytes, "sha256_plain": e.sha256_plain, "sha256_cipher": e.sha256_cipher, "enc_alg": e.enc_alg, "key_id": e.key_id, "collected_at": e.collected_at, "collected_by": e.collected_by}


async def _case(db: AsyncSession, cid: uuid.UUID) -> SecurityCase:
    c = await db.get(SecurityCase, cid)
    if c is None:
        raise HTTPException(404, "not_found")
    return c


async def _evidence(db: AsyncSession, eid: uuid.UUID) -> Evidence:
    e = await db.get(Evidence, eid)
    if e is None:
        raise HTTPException(404, "not_found")
    return e


@router.get("/cases/{cid}/evidence")
async def case_evidence(cid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    await _case(db, cid)
    return {"items": [_ev(e) for e in (await db.execute(select(Evidence).where(Evidence.case_id == cid).order_by(Evidence.evidence_number))).scalars()]}


@router.post("/cases/{cid}/evidence/collect", status_code=201)
async def collect(cid: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    """Re-collects for the case's current window; adds new sealed items, never replaces earlier ones."""
    res = await request.app.state.vault.collect_case(db, await _case(db, cid), p.user.id)
    await db.commit()
    return res


@router.get("/evidence/{eid}")
async def get_evidence(eid: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    e = await _evidence(db, eid)
    await custody.append(db, e.id, "viewed", actor_id=p.user.id, actor_ip=_ip(request), note="metadata")
    await db.commit()
    return _ev(e)


@router.post("/evidence/{eid}/verify")
async def verify(eid: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    res = await request.app.state.vault.verify(db, await _evidence(db, eid), p.user.id, _ip(request))
    await db.commit()
    return res


class DownloadIn(BaseModel):
    reason: str = Field(min_length=5, max_length=500)


@router.post("/evidence/{eid}/download")
async def download(eid: uuid.UUID, body: DownloadIn, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    """Decrypts and returns the plaintext. A reason is mandatory and recorded; a failed integrity check refuses the download and is recorded too."""
    e, vault = await _evidence(db, eid), request.app.state.vault
    try:
        plain = vault.decrypt(e)
    except ValueError as ex:
        await custody.append(db, e.id, "downloaded", actor_id=p.user.id, actor_ip=_ip(request), integrity_ok=False, note=f"refused: {ex}; reason: {body.reason}")
        await db.commit()
        raise HTTPException(409, f"integrity_failure:{ex}")
    await custody.append(db, e.id, "decrypted", actor_id=p.user.id, actor_ip=_ip(request), sha256_observed=e.sha256_plain, integrity_ok=True, note=body.reason)
    await custody.append(db, e.id, "downloaded", actor_id=p.user.id, actor_ip=_ip(request), sha256_observed=e.sha256_plain, integrity_ok=True, note=body.reason)
    await db.commit()
    return Response(plain, media_type="text/plain; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{e.evidence_number}.jsonl"', "X-Evidence-SHA256": e.sha256_plain})


@router.get("/evidence/{eid}/custody")
async def evidence_custody(eid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    await _evidence(db, eid)
    rows = (await db.execute(select(ChainOfCustody).where(ChainOfCustody.evidence_id == eid).order_by(ChainOfCustody.id))).scalars()
    return {"items": [{"id": c.id, "action": c.action, "actor_id": c.actor_id, "actor_ip": str(c.actor_ip) if c.actor_ip else None, "ts": c.ts, "sha256_observed": c.sha256_observed,
                       "integrity_ok": c.integrity_ok, "note": c.note, "prev_entry_hash": c.prev_entry_hash, "entry_hash": c.entry_hash} for c in rows]}


@router.get("/custody/verify-chain")
async def verify_custody_chain(db: AsyncSession = Depends(get_db)):
    return await custody.verify_chain(db)


# ---------------------------------------------------------------- reports
def _rep(r: ForensicReport, content: bool = False) -> dict:
    d = {"id": r.id, "case_id": r.case_id, "version": r.version, "sha256": r.sha256, "generated_by": r.generated_by, "generated_at": r.generated_at}
    return {**d, "content": r.content} if content else d


@router.post("/cases/{cid}/report", status_code=201)
async def generate_report(cid: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    case = await _case(db, cid)
    rep = await report.generate(db, request.app.state.vault, case, p.user.id, _ip(request))
    await db.commit()
    return _rep(rep, content=True)


@router.get("/cases/{cid}/reports")
async def list_reports(cid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    await _case(db, cid)
    return {"items": [_rep(r) for r in (await db.execute(select(ForensicReport).where(ForensicReport.case_id == cid).order_by(ForensicReport.version.desc()))).scalars()]}


@router.get("/reports/{rid}")
async def get_report(rid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    r = await db.get(ForensicReport, rid)
    if r is None:
        raise HTTPException(404, "not_found")
    return _rep(r, content=True)


@router.get("/reports/{rid}/pdf")
async def report_pdf(rid: uuid.UUID, request: Request, p: Principal = Depends(sa), db: AsyncSession = Depends(get_db)):
    r = await db.get(ForensicReport, rid)
    if r is None or not Path(r.file_path).exists():
        raise HTTPException(404, "not_found")
    ok = hashlib.sha256(Path(r.file_path).read_bytes()).hexdigest() == r.sha256
    await audit.record(db, actor_id=p.user.id, actor_role=p.user.role, action="forensic_report_download", entity="forensic_reports", entity_id=str(r.id), after={"integrity_ok": ok}, ip=_ip(request))
    if not ok:
        raise HTTPException(409, "integrity_failure")
    return FileResponse(r.file_path, media_type="application/pdf", filename=Path(r.file_path).name, headers={"X-Report-SHA256": r.sha256})
