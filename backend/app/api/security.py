import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_auth_service, get_db, require_role
from app.core.security import hash_password, password_policy_errors
from app.db.base import utcnow
from app.models.identity import LoginAttempt, Session, User
from app.models.security import AuditLog, SecurityEvent
from app.services import audit
from app.services.auth import AuthService

router = APIRouter(prefix="/security", tags=["security"], dependencies=[Depends(require_role("super_admin"))])


@router.get("/audit-logs")
async def audit_logs(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0), q: str | None = Query(default=None, max_length=100), actor_id: uuid.UUID | None = None,
                     db: AsyncSession = Depends(get_db)):
    cond = []
    if q:
        like = f"%{q}%"
        cond.append(AuditLog.action.ilike(like) | AuditLog.entity.ilike(like) | AuditLog.entity_id.ilike(like))
    if actor_id:
        cond.append(AuditLog.actor_id == actor_id)
    rows = (await db.execute(select(AuditLog).where(*cond).order_by(AuditLog.id.desc()).limit(limit).offset(offset))).scalars()
    total = (await db.execute(select(func.count()).select_from(AuditLog).where(*cond))).scalar_one()
    return {"total": total, "items": [{"id": a.id, "ts": a.ts, "actor_id": a.actor_id, "actor_role": a.actor_role, "action": a.action,
                                       "entity": a.entity, "entity_id": a.entity_id, "ip": a.ip, "hash": a.hash} for a in rows]}


@router.get("/audit-logs/verify-chain")
async def verify_chain(db: AsyncSession = Depends(get_db)):
    return await audit.verify_chain(db)


@router.get("/login-attempts")
async def login_attempts(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0), success: bool | None = None, db: AsyncSession = Depends(get_db)):
    cond = [] if success is None else [LoginAttempt.success.is_(success)]
    rows = (await db.execute(select(LoginAttempt).where(*cond).order_by(LoginAttempt.created_at.desc()).limit(limit).offset(offset))).scalars()
    total = (await db.execute(select(func.count()).select_from(LoginAttempt).where(*cond))).scalar_one()
    return {"total": total, "items": [{"id": r.id, "email_tried": r.email_tried, "ip": r.ip, "success": r.success, "failure_reason": r.failure_reason, "created_at": r.created_at} for r in rows]}


@router.get("/users")
async def list_users(role: str | None = None, limit: int = Query(100, ge=1, le=200), offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db)):
    cond = [User.deleted_at.is_(None)] + ([User.role == role] if role else [])
    rows = (await db.execute(select(User).where(*cond).order_by(User.created_at.desc()).limit(limit).offset(offset))).scalars()
    total = (await db.execute(select(func.count()).select_from(User).where(*cond))).scalar_one()
    return {"total": total, "items": [{"id": u.id, "full_name": u.full_name, "email": u.email, "phone": u.phone, "role": u.role, "status": u.status, "mfa_enabled": u.mfa_enabled, "locked_until": u.locked_until,
                                        "last_login_at": u.last_login_at, "last_login_ip": str(u.last_login_ip) if u.last_login_ip else None, "failed_login_count": u.failed_login_count} for u in rows]}


class AdminIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    password: str = Field(max_length=256)


@router.post("/users", status_code=201)
async def create_admin(body: AdminIn, p: Principal = Depends(require_role("super_admin")), db: AsyncSession = Depends(get_db)):
    if errs := password_policy_errors(body.password):
        raise HTTPException(422, {"error": "weak_password", "rules": errs})
    email = body.email.lower()
    if (await db.execute(select(User.id).where(func.lower(User.email) == email))).first():
        raise HTTPException(409, "email_exists")
    u = User(full_name=body.full_name, email=email, role="admin", password_hash=hash_password(body.password), created_by=p.user.id)
    db.add(u)
    await db.commit()
    return {"id": u.id, "email": u.email, "role": u.role}


@router.post("/users/{user_id}/lock", status_code=204)
async def lock_user(user_id: uuid.UUID, p: Principal = Depends(require_role("super_admin")), db: AsyncSession = Depends(get_db),
                    svc: AuthService = Depends(get_auth_service)):
    u = await db.get(User, user_id)
    if u is None or u.deleted_at is not None:
        raise HTTPException(404, "not_found")
    if u.role == "super_admin":  # never lock a super_admin through the API (avoids losing the last one)
        raise HTTPException(409, "cannot_lock_super_admin")
    u.status = "locked"
    await db.commit()
    await svc.revoke_user_sessions(u.id, "admin")


@router.post("/users/{user_id}/unlock", status_code=204)
async def unlock_user(user_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    u = await db.get(User, user_id)
    if u is None or u.deleted_at is not None:
        raise HTTPException(404, "not_found")
    u.status, u.failed_login_count, u.locked_until = "active", 0, None
    await db.commit()


@router.post("/users/{user_id}/disable", status_code=204)
async def disable_admin(user_id: uuid.UUID, db: AsyncSession = Depends(get_db), svc: AuthService = Depends(get_auth_service)):
    """Disables an admin account (and revokes its sessions). Only admin accounts: farmers are managed by admins, super admins are never disabled here."""
    u = await db.get(User, user_id)
    if u is None or u.deleted_at is not None:
        raise HTTPException(404, "not_found")
    if u.role != "admin":
        raise HTTPException(409, "only_admin_accounts")
    u.status = "disabled"
    await db.commit()
    await svc.revoke_user_sessions(u.id, "admin")


@router.post("/users/{user_id}/enable", status_code=204)
async def enable_admin(user_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    u = await db.get(User, user_id)
    if u is None or u.deleted_at is not None:
        raise HTTPException(404, "not_found")
    if u.role != "admin":
        raise HTTPException(409, "only_admin_accounts")
    u.status, u.failed_login_count, u.locked_until = "active", 0, None
    await db.commit()
