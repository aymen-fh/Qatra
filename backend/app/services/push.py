"""Push notifications (FCM). Firebase is used ONLY for push (spec section 3). Without `FCM_CREDENTIALS_PATH` this is a mock that logs
what would be sent; the real sender (HTTP v1 with a service account) plugs in behind `send_push` without touching callers."""
import logging
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.identity import PushToken

log = logging.getLogger("qatra.push")


async def send_push(db: AsyncSession, settings, user_id: uuid.UUID, title: str, body: str, data: dict | None = None) -> int:
    tokens = (await db.execute(select(PushToken.fcm_token).where(PushToken.user_id == user_id))).scalars().all()
    if not tokens:
        return 0
    if not settings.fcm_credentials_path:
        log.info("[push mock] user=%s devices=%d title=%r", user_id, len(tokens), title)
        return 0
    log.warning("FCM credentials configured but the HTTP v1 sender is not implemented yet; %d push(es) dropped", len(tokens))
    return 0
