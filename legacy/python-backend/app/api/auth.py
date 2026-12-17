import uuid

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_auth_service, get_db, get_mfa_or_access_user, get_principal
from app.db.base import utcnow
from app.models.identity import Session
from app.services.auth import AuthService
from fastapi import HTTPException

router = APIRouter(prefix="/auth", tags=["auth"])
COOKIE = "qatra_refresh"


class LoginIn(BaseModel):
    """Dashboards sign in with email, the farmer app with phone. Exactly one of them."""
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    password: str = Field(max_length=256)

    @model_validator(mode="after")
    def _one_id(self):
        if (self.email is None) == (self.phone is None):
            raise ValueError("give email or phone")
        return self


class RegisterIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    phone: str = Field(min_length=6, max_length=40)
    password: str = Field(max_length=256)


class MfaVerifyIn(BaseModel):
    mfa_token: str
    code: str = Field(min_length=6, max_length=8)


class CodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=8)


class RefreshIn(BaseModel):
    refresh_token: str | None = None


class LogoutIn(BaseModel):
    all_devices: bool = False


class PwChangeIn(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(max_length=256)


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str
    new_password: str = Field(max_length=256)


class MfaDisableIn(BaseModel):
    password: str = Field(max_length=256)
    code: str = Field(min_length=6, max_length=8)


def _web_cookie(request: Request, response: Response, result: dict) -> dict:
    """Dashboards send X-Client: web and get the refresh token as an httpOnly cookie instead of in the body."""
    if request.headers.get("x-client") == "web" and "refresh_token" in result:
        response.set_cookie(COOKIE, result.pop("refresh_token"), httponly=True, secure=True, samesite="strict",
                            path="/api/v1/auth", max_age=7 * 86400)
    return result


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response, svc: AuthService = Depends(get_auth_service)):
    return _web_cookie(request, response, await svc.login(body.email, body.password, phone=body.phone))


@router.post("/register", status_code=201)
async def register(body: RegisterIn, request: Request, response: Response, svc: AuthService = Depends(get_auth_service)):
    """Farmer self sign-up with a phone number; returns tokens like /login."""
    return _web_cookie(request, response, await svc.register(body.full_name, body.phone, body.password))


@router.post("/mfa/verify")
async def mfa_verify(body: MfaVerifyIn, request: Request, response: Response, svc: AuthService = Depends(get_auth_service)):
    return _web_cookie(request, response, await svc.mfa_verify(body.mfa_token, body.code))


@router.post("/mfa/setup")
async def mfa_setup(who=Depends(get_mfa_or_access_user), svc: AuthService = Depends(get_auth_service)):
    return await svc.mfa_setup(who[0])


@router.post("/mfa/enable")
async def mfa_enable(body: CodeIn, request: Request, response: Response, who=Depends(get_mfa_or_access_user),
                     svc: AuthService = Depends(get_auth_service)):
    user, via_mfa_token = who
    await svc.mfa_enable(user, body.code)
    if via_mfa_token:  # first login of a super_admin: finish the login now
        return _web_cookie(request, response, await svc._complete(user))
    return {"mfa_enabled": True}


@router.post("/mfa/disable")
async def mfa_disable(body: MfaDisableIn, p: Principal = Depends(get_principal), svc: AuthService = Depends(get_auth_service)):
    await svc.mfa_disable(p.user, body.password, body.code)
    return {"mfa_enabled": False}


@router.post("/refresh")
async def refresh(request: Request, response: Response, body: RefreshIn | None = None, svc: AuthService = Depends(get_auth_service)):
    token = (body.refresh_token if body else None) or request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "invalid_refresh_token")
    return _web_cookie(request, response, await svc.refresh(token))


@router.post("/logout", status_code=204)
async def logout(response: Response, body: LogoutIn | None = None, p: Principal = Depends(get_principal),
                 svc: AuthService = Depends(get_auth_service)):
    if body and body.all_devices:
        await svc.revoke_user_sessions(p.user.id, "logout")
    else:
        await svc.revoke_family(p.session.family_id, "logout")
    response.delete_cookie(COOKIE, path="/api/v1/auth")


@router.get("/me")
async def me(p: Principal = Depends(get_principal)):
    u = p.user
    return {"id": u.id, "full_name": u.full_name, "email": u.email, "phone": u.phone, "role": u.role, "mfa_enabled": u.mfa_enabled,
            "preferred_lang": u.preferred_lang}


@router.post("/password/change", status_code=204)
async def password_change(body: PwChangeIn, p: Principal = Depends(get_principal), svc: AuthService = Depends(get_auth_service)):
    await svc.change_password(p.user, body.current_password, body.new_password, p.session.id)


@router.post("/password/forgot", status_code=202)
async def password_forgot(body: ForgotIn, svc: AuthService = Depends(get_auth_service)):
    await svc.forgot(body.email)
    return {"status": "if the account exists, a reset message was sent"}


@router.post("/password/reset", status_code=204)
async def password_reset(body: ResetIn, svc: AuthService = Depends(get_auth_service)):
    await svc.reset(body.token, body.new_password)


@router.get("/sessions")
async def my_sessions(p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Session).where(Session.user_id == p.user.id, Session.revoked_at.is_(None),
                                                   Session.expires_at > utcnow()).order_by(Session.created_at.desc()))).scalars()
    return [{"id": s.id, "user_agent": s.user_agent, "ip": s.ip, "created_at": s.created_at, "current": s.family_id == p.session.family_id} for s in rows]


@router.delete("/sessions/{session_id}", status_code=204)
async def revoke_my_session(session_id: uuid.UUID, p: Principal = Depends(get_principal), svc: AuthService = Depends(get_auth_service),
                            db: AsyncSession = Depends(get_db)):
    s = await db.get(Session, session_id)
    if s is None or s.user_id != p.user.id:  # object-level check: only own sessions
        raise HTTPException(404, "not_found")
    await svc.revoke_family(s.family_id, "logout")
