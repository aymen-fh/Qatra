import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.security import SecurityEvent


async def log_event(db: AsyncSession, *, source: str, event_type: str, severity: str, ip: str | None = None,
                    user_id: uuid.UUID | None = None, endpoint: str | None = None, raw: dict | None = None) -> None:
    db.add(SecurityEvent(source=source, event_type=event_type, severity=severity, src_ip=ip, user_id=user_id,
                         endpoint=endpoint, raw=raw))
    await db.commit()
