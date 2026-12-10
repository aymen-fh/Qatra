from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_db, require_role
from app.core.security import hash_password, password_policy_errors
from app.models.agri import Crop, Device, Farm, Zone
from app.models.identity import User

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_role("admin"))])


async def _count(db: AsyncSession, q) -> int:
    return (await db.execute(q)).scalar_one()


@router.get("/stats/overview")
async def overview(db: AsyncSession = Depends(get_db)):
    return {
        "farmers": await _count(db, select(func.count()).select_from(User).where(User.role == "farmer", User.deleted_at.is_(None))),
        "farms": await _count(db, select(func.count()).select_from(Farm).where(Farm.deleted_at.is_(None))),
        "zones": await _count(db, select(func.count()).select_from(Zone).where(Zone.deleted_at.is_(None))),
        "devices": await _count(db, select(func.count()).select_from(Device)),
        "crops": await _count(db, select(func.count()).select_from(Crop)),
    }


class FarmerIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    phone: str | None = None
    password: str = Field(max_length=256)


@router.get("/users")
async def list_farmers(db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(User).where(User.role == "farmer", User.deleted_at.is_(None)).order_by(User.created_at))).scalars()
    return [{"id": u.id, "full_name": u.full_name, "email": u.email, "status": u.status} for u in rows]


@router.post("/users", status_code=201)
async def create_farmer(body: FarmerIn, p: Principal = Depends(require_role("admin")), db: AsyncSession = Depends(get_db)):
    """Admins manage farmers only: the role is fixed server-side (never taken from the request)."""
    if password_policy_errors(body.password):
        raise HTTPException(422, {"error": "weak_password", "rules": password_policy_errors(body.password)})
    email = body.email.lower()
    if (await db.execute(select(User.id).where(func.lower(User.email) == email))).first():
        raise HTTPException(409, "email_exists")
    u = User(full_name=body.full_name, email=email, phone=body.phone, role="farmer", password_hash=hash_password(body.password), created_by=p.user.id)
    db.add(u)
    await db.commit()
    return {"id": u.id, "email": u.email, "role": u.role}
