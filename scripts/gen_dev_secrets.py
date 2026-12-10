"""Generate local dev secrets: Ed25519 JWT keypair in secrets/ and a .env with random values.
Nothing here is committed (secrets/ and .env are git-ignored). Run from the repo root:
    backend/.venv/bin/python scripts/gen_dev_secrets.py
"""
import base64
import os
import secrets
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat, PublicFormat

root = Path(__file__).resolve().parent.parent
sec = root / "secrets"
sec.mkdir(exist_ok=True)
priv_path, pub_path = sec / "jwt_private.pem", sec / "jwt_public.pem"
if not priv_path.exists():
    k = Ed25519PrivateKey.generate()
    priv_path.write_bytes(k.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()))
    pub_path.write_bytes(k.public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo))
    os.chmod(priv_path, 0o600)
    print("wrote", priv_path, pub_path)

env = root / "backend" / ".env"
if env.exists():
    print(env, "already exists, not touching it")
else:
    def pw() -> str:
        return secrets.token_urlsafe(12) + "aA1"
    env.write_text(
        "ENV=dev\n"
        "DATABASE_URL=sqlite+aiosqlite:///./qatra_dev.db\n"
        f"JWT_PRIVATE_KEY_PATH={priv_path}\nJWT_PUBLIC_KEY_PATH={pub_path}\n"
        f"MFA_ENC_KEY={base64.b64encode(os.urandom(32)).decode()}\n"
        f"SEED_FARMER_PASSWORD={pw()}\nSEED_ADMIN_PASSWORD={pw()}\nSEED_SUPER_ADMIN_PASSWORD={pw()}\n"
    )
    os.chmod(env, 0o600)
    print("wrote", env, "(passwords for the seed users are inside)")
