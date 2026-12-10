import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.security import SecurityEvent


async def log_event(db: AsyncSession, *, source: str, event_type: str, severity: str, ip: str | None = None,
                    user_id: uuid.UUID | None = None, endpoint: str | None = None, raw: dict | None = None) -> None:
    db.add(SecurityEvent(source=source, event_type=event_type, severity=severity, src_ip=ip, user_id=user_id,
                         endpoint=endpoint, raw=raw))
    await db.commit()
    sec = db.info.get("security")
    if sec is not None:  # rule engine runs in the background, never inside the request that raised the event
        await sec.run(sec.on_event(event_type=event_type, ip=ip, user_id=user_id, raw=raw, source=source))
