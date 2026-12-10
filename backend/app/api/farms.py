import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_db, get_principal, require_role
from app.models.agri import Crop, Farm, Zone

router = APIRouter(tags=["farmer"])


def _farm(f: Farm) -> dict:
    return {"id": f.id, "name": f.name, "location_text": f.location_text, "lat": f.lat, "lng": f.lng, "area_m2": f.area_m2,
            "default_soil_type": f.default_soil_type, "timezone": f.timezone}


async def own_farm(farm_id: uuid.UUID, p: Principal, db: AsyncSession) -> Farm:
    f = await db.get(Farm, farm_id)
    if f is None or f.deleted_at is not None or f.owner_id != p.user.id:
        raise HTTPException(404, "not_found")  # 404 (not 403) so ids cannot be probed
    return f


@router.get("/farms")
async def list_farms(p: Principal = Depends(require_role("farmer")), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Farm).where(Farm.owner_id == p.user.id, Farm.deleted_at.is_(None)))).scalars()
    return [_farm(f) for f in rows]


@router.get("/farms/{farm_id}")
async def get_farm(farm_id: uuid.UUID, p: Principal = Depends(require_role("farmer")), db: AsyncSession = Depends(get_db)):
    return _farm(await own_farm(farm_id, p, db))


@router.get("/farms/{farm_id}/zones")
async def list_zones(farm_id: uuid.UUID, p: Principal = Depends(require_role("farmer")), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    rows = (await db.execute(select(Zone).where(Zone.farm_id == f.id, Zone.deleted_at.is_(None)))).scalars()
    return [{"id": z.id, "name": z.name, "crop_id": z.crop_id, "soil_type": z.soil_type, "area_m2": z.area_m2,
             "irrigation_method": z.irrigation_method, "mode": z.mode} for z in rows]


@router.get("/crops")
async def crops(_: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Crop).where(Crop.is_active.is_(True)).order_by(Crop.name_en))).scalars()
    return [{"id": c.id, "code": c.code, "name_ar": c.name_ar, "name_en": c.name_en, "category": c.category,
             "is_perennial": c.is_perennial, "p_fraction": c.p_fraction, "root_depth_min_m": c.root_depth_min_m,
             "root_depth_max_m": c.root_depth_max_m} for c in rows]
