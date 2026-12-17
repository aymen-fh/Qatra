import uuid
from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.models.identity import Session, User
from app.services.auth import AuthService

bearer = HTTPBearer(auto_error=False)


async def get_db(request: Request):
    async with request.app.state.session_factory() as db:
        yield db


def client_ip(request: Request) -> str:
    """The peer address; 0.0.0.0 when it is not an IP (INET columns reject anything else, e.g. Starlette's 'testclient', and login_attempts.ip is NOT NULL)."""
    import ipaddress
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        return "0.0.0.0"


def get_auth_service(request: Request, db: AsyncSession = Depends(get_db)) -> AuthService:
    st = request.app.state
    return AuthService(db, st.jwt, st.box, st.settings, client_ip(request), request.headers.get("user-agent"))


@dataclass
class Principal:
    user: User
    session: Session | None


async def resolve_principal(app, token: str, db: AsyncSession) -> Principal:
    """Validates an access token against its session and user (used by REST and WebSocket)."""
    try:
        claims = app.state.jwt.decode(token, "access")
        sess = await db.get(Session, uuid.UUID(claims["sid"]))
        user = await db.get(User, uuid.UUID(claims["sub"]))
    except (jwt.PyJWTError, ValueError, KeyError):
        raise HTTPException(401, "invalid_token")
    if (sess is None or sess.revoked_at is not None or sess.expires_at <= utcnow()
            or user is None or user.status != "active" or user.deleted_at is not None):
        raise HTTPException(401, "invalid_token")
    return Principal(user, sess)


async def get_principal(request: Request, cred: HTTPAuthorizationCredentials | None = Depends(bearer),
                        db: AsyncSession = Depends(get_db)) -> Principal:
    if cred is None:
        raise HTTPException(401, "not_authenticated")
    return await resolve_principal(request.app, cred.credentials, db)


def require_role(*roles: str):
    async def dep(p: Principal = Depends(get_principal)) -> Principal:
        if p.user.role not in roles:
            raise HTTPException(403, "forbidden")
        return p
    return dep


async def get_mfa_or_access_user(request: Request, cred: HTTPAuthorizationCredentials | None = Depends(bearer),
                                 db: AsyncSession = Depends(get_db)) -> tuple[User, bool]:
    """For MFA setup/enable: accepts a normal access token or the short-lived mfa token (first login)."""
    if cred is None:
        raise HTTPException(401, "not_authenticated")
    try:
        claims = request.app.state.jwt.decode(cred.credentials, "mfa")
        user = await db.get(User, uuid.UUID(claims["sub"]))
        if user is None or user.status != "active":
            raise HTTPException(401, "invalid_token")
        return user, True
    except jwt.PyJWTError:
        p = await get_principal(request, cred, db)
        return p.user, False
