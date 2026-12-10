import base64
import hashlib
import os
import re
import secrets
import uuid
from datetime import timedelta
from pathlib import Path

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat, load_pem_private_key, load_pem_public_key

from app.core.config import Settings
from app.db.base import utcnow

_ph = PasswordHasher()  # Argon2id by default
_DUMMY_HASH = _ph.hash("dummy-password-for-timing")


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(pw: str, hashed: str | None) -> bool:
    """Always spends an Argon2 verification (also for unknown users) to avoid timing leaks."""
    try:
        return _ph.verify(hashed or _DUMMY_HASH, pw) and hashed is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_policy_errors(pw: str) -> list[str]:
    errs = []
    if len(pw) < 10:
        errs.append("min_length_10")
    if not re.search(r"[a-z]", pw):
        errs.append("lowercase")
    if not re.search(r"[A-Z]", pw):
        errs.append("uppercase")
    if not re.search(r"\d", pw):
        errs.append("digit")
    return errs


def sha256_hex(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def new_opaque_token() -> str:
    return secrets.token_urlsafe(48)


class JWTManager:
    """EdDSA (Ed25519) access tokens with `kid`; keys come from PEM files, never from source."""

    def __init__(self, settings: Settings):
        self.s = settings
        self.private = load_pem_private_key(Path(settings.jwt_private_key_path).read_bytes(), password=None)
        self.public = load_pem_public_key(Path(settings.jwt_public_key_path).read_bytes())
        raw = self.public.public_bytes(Encoding.Raw, PublicFormat.Raw)
        self.kid = hashlib.sha256(raw).hexdigest()[:16]

    def issue(self, sub: uuid.UUID, role: str, typ: str, ttl: timedelta, **extra) -> str:
        now = utcnow()
        claims = {"sub": str(sub), "role": role, "typ": typ, "iat": now, "exp": now + ttl, "jti": uuid.uuid4().hex, **extra}
        return jwt.encode(claims, self.private, algorithm="EdDSA", headers={"kid": self.kid})

    def access(self, user_id: uuid.UUID, role: str, session_id: uuid.UUID) -> str:
        return self.issue(user_id, role, "access", timedelta(minutes=self.s.access_ttl_min), sid=str(session_id))

    def mfa(self, user_id: uuid.UUID, role: str, setup_required: bool) -> str:
        return self.issue(user_id, role, "mfa", timedelta(minutes=self.s.mfa_token_ttl_min), setup=setup_required)

    def decode(self, token: str, typ: str) -> dict:
        claims = jwt.decode(token, self.public, algorithms=["EdDSA"], options={"require": ["exp", "sub", "typ"]})
        if claims.get("typ") != typ:
            raise jwt.InvalidTokenError("wrong token type")
        return claims

    def decode_unverified_claims(self, token: str) -> dict | None:
        """Signature-checked decode of an access token without raising (used by logging/audit middleware)."""
        try:
            return self.decode(token, "access")
        except jwt.PyJWTError:
            return None


class SecretBox:
    """AES-256-GCM for small secrets at rest (TOTP seeds). Key from env (KMS-ready interface)."""

    def __init__(self, b64_key: str):
        key = base64.b64decode(b64_key) if b64_key else b""
        if len(key) != 32:
            raise RuntimeError("MFA_ENC_KEY must be base64 of 32 random bytes (run scripts/gen_dev_secrets.py)")
        self._aes = AESGCM(key)

    def encrypt(self, plaintext: str) -> str:
        nonce = os.urandom(12)
        return base64.b64encode(nonce + self._aes.encrypt(nonce, plaintext.encode(), None)).decode()

    def decrypt(self, blob: str) -> str:
        raw = base64.b64decode(blob)
        return self._aes.decrypt(raw[:12], raw[12:], None).decode()
