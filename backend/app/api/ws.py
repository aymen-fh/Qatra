"""WebSocket `/ws?token=<access jwt>` (spec section 8). Channels: `zone:<id>` live readings/irrigation, `farm:<id>` alerts/irrigation status,
`security` (super_admin only, fed by the security pipeline in phase 6). The client subscribes with {"subscribe": ["zone:<id>", ...]} (or the
`channels` query parameter) and every channel is authorised against ownership. The token is re-validated against its session every 60 s so a
revoked session or locked account loses its stream."""
import asyncio
import json
import uuid

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, resolve_principal
from app.models import Farm, Zone

router = APIRouter()
MAX_CHANNELS = 20
REVALIDATE_S = 60


async def authorised(db: AsyncSession, p: Principal, channel: str) -> bool:
    kind, _, ref = channel.partition(":")
    if kind == "security":
        return p.user.role == "super_admin" and not ref
    if kind not in ("zone", "farm") or p.user.role != "farmer":
        return False
    try:
        rid = uuid.UUID(ref)
    except ValueError:
        return False
    if kind == "zone":
        z = await db.get(Zone, rid)
        if z is None or z.deleted_at is not None:
            return False
        rid = z.farm_id
    f = await db.get(Farm, rid)
    return f is not None and f.deleted_at is None and f.owner_id == p.user.id


@router.websocket("/ws")
async def ws(websocket: WebSocket, token: str = "", channels: str = ""):
    app = websocket.app
    async with app.state.session_factory() as db:
        try:
            p = await resolve_principal(app, token, db)
        except HTTPException:
            # accept first, then close: a close before accept is an HTTP 403 to the browser, which never sees 4401 and so never refreshes its token
            await websocket.accept()
            await websocket.close(code=4401)
            return
    await websocket.accept()
    hub, q, subs = app.state.hub, asyncio.Queue(maxsize=200), set()

    async def subscribe(names: list) -> None:
        for name in names[: MAX_CHANNELS]:
            if not isinstance(name, str) or name in subs or len(subs) >= MAX_CHANNELS:
                continue
            async with app.state.session_factory() as db:
                ok = await authorised(db, p, name)
            if ok:
                hub.subscribe(name, q)
                subs.add(name)
                await websocket.send_json({"type": "subscribed", "channel": name})
            else:
                await websocket.send_json({"type": "denied", "channel": name})

    async def reader() -> None:
        while True:
            try:
                msg = json.loads(await websocket.receive_text())
            except json.JSONDecodeError:
                continue
            if isinstance(msg, dict):
                if isinstance(msg.get("subscribe"), list):
                    await subscribe(msg["subscribe"])
                if isinstance(msg.get("unsubscribe"), list):
                    for name in msg["unsubscribe"]:
                        if name in subs:
                            hub.unsubscribe(name, q)
                            subs.discard(name)
                if msg.get("type") == "ping":
                    await websocket.send_json({"type": "pong"})

    async def writer() -> None:
        while True:
            await websocket.send_json(await q.get())

    async def watchdog() -> None:
        while True:
            await asyncio.sleep(REVALIDATE_S)
            async with app.state.session_factory() as db:
                await resolve_principal(app, token, db)  # raises when revoked/expired (access token TTL is 15 min: client reconnects with a fresh one)

    tasks = [asyncio.create_task(f()) for f in (reader, writer, watchdog)]
    try:
        if channels:
            await subscribe([c for c in channels.split(",") if c])
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            exc = t.exception()
            if isinstance(exc, HTTPException):
                await websocket.close(code=4401)
    except WebSocketDisconnect:
        pass
    finally:
        for t in tasks:
            t.cancel()
        for name in subs:
            hub.unsubscribe(name, q)
