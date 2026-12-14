import logging
import uuid
from datetime import timedelta

import jwt
import pyotp
from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.phone import normalize_phone
from app.core.security import JWTManager, SecretBox, hash_password, new_opaque_token, password_policy_errors, sha256_hex, verify_password
from app.db.base import utcnow
from app.models.identity import LoginAttempt, PasswordReset, Session, User
from app.services import audit
from app.services.events import log_event

log = logging.getLogger("qatra.auth")
GENERIC = HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_credentials")
PRIVILEGED = ("admin", "super_admin")


class AuthService:
    def __init__(self, db: AsyncSession, jwtm: JWTManager, box: SecretBox, settings: Settings, ip: str | None, ua: str | None):
        self.db, self.jwt, self.box, self.s, self.ip, self.ua = db, jwtm, box, settings, ip, ua

    # ---------- helpers ----------
    async def _attempt(self, email: str, user: User | None, ok: bool, reason: str | None = None) -> None:
        self.db.add(LoginAttempt(email_tried=email[:320], user_id=user.id if user else None, ip=self.ip,
                                 user_agent=(self.ua or "")[:400] or None, success=ok, failure_reason=reason))
        await self.db.commit()

    async def _fail(self, email: str, user: User | None, reason: str) -> None:
        """Count the failure, lock with exponential backoff, record everything, then raise a generic 401."""
        if user is not None and reason in ("bad_password", "mfa_invalid"):
            user.failed_login_count += 1
            if user.failed_login_count >= self.s.lockout_threshold:
                over = user.failed_login_count - self.s.lockout_threshold
                user.locked_until = utcnow() + timedelta(seconds=min(60 * 2 ** over, 86400))
                await log_event(self.db, source="auth", event_type="account_locked", severity="medium", ip=self.ip,
                                user_id=user.id, raw={"failed": user.failed_login_count})
            await self.db.commit()
        await self._attempt(email, user, False, reason)
        await log_event(self.db, source="auth", event_type="login_failed", severity="low", ip=self.ip,
                        user_id=user.id if user else None, raw={"reason": reason, "email": email.lower()[:320]})
        raise GENERIC

    async def _new_session(self, user: User, family: uuid.UUID | None = None) -> tuple[Session, str]:
        refresh = new_opaque_token()
        sess = Session(user_id=user.id, refresh_token_hash=sha256_hex(refresh), family_id=family or uuid.uuid4(),
                       user_agent=(self.ua or "")[:400] or None, ip=self.ip,
                       expires_at=utcnow() + timedelta(days=self.s.refresh_ttl_days))
        self.db.add(sess)
        await self.db.commit()
        return sess, refresh

    def _pair(self, user: User, sess: Session, refresh: str) -> dict:
        return {"access_token": self.jwt.access(user.id, user.role, sess.id), "refresh_token": refresh,
                "token_type": "bearer", "expires_in": self.s.access_ttl_min * 60}

    async def _complete(self, user: User) -> dict:
        user.failed_login_count, user.locked_until = 0, None
        user.last_login_at, user.last_login_ip = utcnow(), self.ip
        sess, refresh = await self._new_session(user)
        await self._attempt(user.email or user.phone or "", user, True)
        if user.role in PRIVILEGED:
            await audit.record(self.db, actor_id=user.id, actor_role=user.role, action="auth.login", entity="users",
                               entity_id=str(user.id), ip=self.ip, user_agent=self.ua)
        return self._pair(user, sess, refresh)

    # ---------- self sign-up (farmers, by phone) ----------
    async def register(self, full_name: str, phone: str, password: str) -> dict:
        """A farmer creates their own account with a phone number. The role is always farmer (never from the request);
        admin roles are still created only by the super admin. No SMS check yet (no SMS provider): see ASSUMPTIONS #66."""
        since = utcnow() - timedelta(hours=1)
        recent = (await self.db.execute(select(func.count()).select_from(LoginAttempt).where(
            LoginAttempt.ip == self.ip, LoginAttempt.failure_reason == "register", LoginAttempt.created_at >= since))).scalar_one()
        if self.ip and recent >= self.s.register_per_ip_hour:
            raise HTTPException(429, "too_many_signups")
        norm = normalize_phone(phone)
        if norm is None:
            raise HTTPException(422, "invalid_phone")
        self._check_policy(password)
        if (await self.db.execute(select(User.id).where(User.phone == norm))).first():
            raise HTTPException(409, "phone_exists")
        user = User(full_name=full_name.strip(), email=None, phone=norm, role="farmer", password_hash=hash_password(password))
        self.db.add(user)
        await self.db.flush()
        self.db.add(LoginAttempt(email_tried=norm, user_id=user.id, ip=self.ip, user_agent=(self.ua or "")[:400] or None, success=True, failure_reason="register"))
        await log_event(self.db, source="auth", event_type="account_registered", severity="info", ip=self.ip, user_id=user.id, raw={"phone_tail": norm[-3:]})
        await self.db.commit()
        return await self._complete(user)

    # ---------- login / MFA ----------
    async def login(self, email: str | None, password: str, phone: str | None = None) -> dict:
        if phone is not None:  # farmers (mobile app) sign in with their phone number
            email = normalize_phone(phone) or phone.strip()[:40]
            cond = User.phone == email
        else:
            email = (email or "").strip().lower()
            cond = func.lower(User.email) == email
        user = (await self.db.execute(select(User).where(cond, User.deleted_at.is_(None)))).scalar_one_or_none()
        pw_ok = verify_password(password, user.password_hash if user else None)  # constant work either way
        if user is None:
            await self._fail(email, None, "unknown_user")
        if user.status != "active":
            await self._fail(email, user, f"status_{user.status}")
        if user.locked_until and user.locked_until > utcnow():
            await self._fail(email, user, "locked")
        if not pw_ok:
            await self._fail(email, user, "bad_password")
        if user.role == "super_admin" or user.mfa_enabled:
            setup = not user.mfa_enabled
            return {"mfa_required": True, "mfa_setup_required": setup, "mfa_token": self.jwt.mfa(user.id, user.role, setup)}
        return await self._complete(user)

    async def mfa_verify(self, mfa_token: str, code: str) -> dict:
        user = await self._user_from_mfa_token(mfa_token)
        if not user.mfa_enabled or not user.mfa_secret_encrypted:
            raise HTTPException(409, "mfa_not_enabled")
        if user.locked_until and user.locked_until > utcnow():
            raise GENERIC
        if not pyotp.TOTP(self.box.decrypt(user.mfa_secret_encrypted)).verify(code, valid_window=1):
            await self._fail(user.email or user.phone or "", user, "mfa_invalid")
        return await self._complete(user)

    async def _user_from_mfa_token(self, token: str) -> User:
        try:
            claims = self.jwt.decode(token, "mfa")
        except jwt.PyJWTError:
            raise HTTPException(401, "invalid_token")
        user = await self.db.get(User, uuid.UUID(claims["sub"]))
        if user is None or user.status != "active":
            raise HTTPException(401, "invalid_token")
        return user

    async def mfa_setup(self, user: User) -> dict:
        if user.mfa_enabled:
            raise HTTPException(409, "mfa_already_enabled")
        secret = pyotp.random_base32()
        user.mfa_secret_encrypted = self.box.encrypt(secret)
        await self.db.commit()
        return {"secret": secret, "otpauth_uri": pyotp.TOTP(secret).provisioning_uri(user.email or user.phone or str(user.id), issuer_name="Qatra")}

    async def mfa_enable(self, user: User, code: str) -> None:
        if not user.mfa_secret_encrypted:
            raise HTTPException(409, "mfa_setup_first")
        if not pyotp.TOTP(self.box.decrypt(user.mfa_secret_encrypted)).verify(code, valid_window=1):
            raise HTTPException(400, "invalid_code")
        user.mfa_enabled = True
        await self.db.commit()
        await audit.record(self.db, actor_id=user.id, actor_role=user.role, action="auth.mfa_enable", entity="users",
                           entity_id=str(user.id), ip=self.ip, user_agent=self.ua)

    async def mfa_disable(self, user: User, password: str, code: str) -> None:
        if user.role == "super_admin":
            raise HTTPException(403, "mfa_mandatory_for_role")
        if not (user.mfa_enabled and verify_password(password, user.password_hash)
                and pyotp.TOTP(self.box.decrypt(user.mfa_secret_encrypted)).verify(code, valid_window=1)):
            raise HTTPException(400, "invalid_credentials_or_code")
        user.mfa_enabled, user.mfa_secret_encrypted = False, None
        await self.db.commit()
        await audit.record(self.db, actor_id=user.id, actor_role=user.role, action="auth.mfa_disable", entity="users",
                           entity_id=str(user.id), ip=self.ip, user_agent=self.ua)

    # ---------- refresh / logout ----------
    async def refresh(self, refresh_token: str) -> dict:
        sess = (await self.db.execute(select(Session).where(Session.refresh_token_hash == sha256_hex(refresh_token)))).scalar_one_or_none()
        if sess is None:
            raise HTTPException(401, "invalid_refresh_token")
        if sess.revoked_at is not None:
            if sess.revoked_reason == "rotated":  # an already-used token came back: theft suspected
                await self.revoke_family(sess.family_id, "reuse_detected")
                await log_event(self.db, source="auth", event_type="refresh_token_reuse", severity="high", ip=self.ip,
                                user_id=sess.user_id, raw={"family_id": str(sess.family_id)})
            raise HTTPException(401, "invalid_refresh_token")
        if sess.expires_at <= utcnow():
            raise HTTPException(401, "invalid_refresh_token")
        user = await self.db.get(User, sess.user_id)
        if user is None or user.status != "active":
            raise HTTPException(401, "invalid_refresh_token")
        sess.revoked_at, sess.revoked_reason = utcnow(), "rotated"
        new, token = await self._new_session(user, sess.family_id)
        return self._pair(user, new, token)

    async def revoke_family(self, family_id: uuid.UUID, reason: str) -> None:
        await self.db.execute(update(Session).where(Session.family_id == family_id, Session.revoked_at.is_(None))
                              .values(revoked_at=utcnow(), revoked_reason=reason))
        await self.db.commit()

    async def revoke_user_sessions(self, user_id: uuid.UUID, reason: str, except_id: uuid.UUID | None = None) -> None:
        q = update(Session).where(Session.user_id == user_id, Session.revoked_at.is_(None))
        if except_id:
            q = q.where(Session.id != except_id)
        await self.db.execute(q.values(revoked_at=utcnow(), revoked_reason=reason))
        await self.db.commit()

    # ---------- passwords ----------
    def _check_policy(self, pw: str) -> None:
        if errs := password_policy_errors(pw):
            raise HTTPException(422, {"error": "weak_password", "rules": errs})

    async def change_password(self, user: User, current: str, new: str, keep_session: uuid.UUID) -> None:
        if not verify_password(current, user.password_hash):
            raise HTTPException(400, "invalid_credentials")
        self._check_policy(new)
        user.password_hash = hash_password(new)
        await self.db.commit()
        await self.revoke_user_sessions(user.id, "password_change", except_id=keep_session)
        if user.role in PRIVILEGED:
            await audit.record(self.db, actor_id=user.id, actor_role=user.role, action="auth.password_change",
                               entity="users", entity_id=str(user.id), ip=self.ip, user_agent=self.ua)

    async def forgot(self, email: str) -> None:
        user = (await self.db.execute(select(User).where(func.lower(User.email) == email.strip().lower(), User.status == "active"))).scalar_one_or_none()
        if user is None:
            return  # same response either way (no account enumeration)
        token = new_opaque_token()
        self.db.add(PasswordReset(user_id=user.id, token_hash=sha256_hex(token), expires_at=utcnow() + timedelta(hours=1)))
        await self.db.commit()
        if self.s.email_backend == "console":  # MOCK email: dev only
            log.warning("[MOCK EMAIL] password reset for %s: token=%s", user.email, token)

    async def reset(self, token: str, new: str) -> None:
        pr = (await self.db.execute(select(PasswordReset).where(PasswordReset.token_hash == sha256_hex(token)))).scalar_one_or_none()
        if pr is None or pr.used_at is not None or pr.expires_at <= utcnow():
            raise HTTPException(400, "invalid_or_expired_token")
        self._check_policy(new)
        user = await self.db.get(User, pr.user_id)
        user.password_hash, user.failed_login_count, user.locked_until = hash_password(new), 0, None
        pr.used_at = utcnow()
        await self.db.commit()
        await self.revoke_user_sessions(user.id, "password_change")
        if user.role in PRIVILEGED:
            await audit.record(self.db, actor_id=user.id, actor_role=user.role, action="auth.password_reset",
                               entity="users", entity_id=str(user.id), ip=self.ip, user_agent=self.ua)
