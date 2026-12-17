import base64
import os
import re
import secrets
from pathlib import Path

import httpx
import pyotp
import pytest
import pytest_asyncio
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat, PublicFormat

from app.core.config import Settings
from app.main import create_app
from app.models import Base
from app.seed import seed


def _pw() -> str:
    return secrets.token_urlsafe(12) + "aA1"


@pytest.fixture
def settings(tmp_path) -> Settings:
    k = Ed25519PrivateKey.generate()
    (tmp_path / "priv.pem").write_bytes(k.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()))
    (tmp_path / "pub.pem").write_bytes(k.public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo))
    return Settings(database_url=os.getenv("PG_TEST_URL") or "sqlite+aiosqlite:///:memory:", jwt_private_key_path=str(tmp_path / "priv.pem"),
                    jwt_public_key_path=str(tmp_path / "pub.pem"), mfa_enc_key=base64.b64encode(os.urandom(32)).decode(), evidence_dir=str(tmp_path / "evidence"), forensics_key_path=str(tmp_path / "fkey.b64"),
                    seed_farmer_password=_pw(), seed_admin_password=_pw(), seed_super_admin_password=_pw())


@pytest_asyncio.fixture
async def app(settings):
    app = create_app(settings)
    if os.getenv("PG_TEST_URL"):  # real PostgreSQL: the schema comes from db/qatra_schema.sql (the source of truth), fresh for every test
        async with app.state.engine.connect() as conn:
            conn = await conn.execution_options(isolation_level="AUTOCOMMIT")
            await conn.exec_driver_sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
            sql = re.sub(r"^\s*(BEGIN|COMMIT);\s*$", "", (Path(__file__).resolve().parents[1] / "db" / "qatra_schema.sql").read_text(), flags=re.M)
            await conn.exec_driver_sql(sql.replace("%", "%%"))
    else:
        async with app.state.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    async with app.state.session_factory() as db:
        await seed(db, settings)
    yield app
    await app.state.engine.dispose()


@pytest_asyncio.fixture
async def client(app):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 4321)), base_url="http://test/api/v1") as c:
        yield c


class Creds:
    def __init__(self, s: Settings):
        self.farmer = ("farmer@example.com", s.seed_farmer_password)
        self.admin = ("admin@example.com", s.seed_admin_password)
        self.super_admin = ("security@example.com", s.seed_super_admin_password)


@pytest.fixture
def creds(settings) -> Creds:
    return Creds(settings)


async def login(client, who: tuple[str, str]) -> dict:
    r = await client.post("/auth/login", json={"email": who[0], "password": who[1]})
    assert r.status_code == 200, r.text
    return r.json()


async def login_super_admin(client, who: tuple[str, str]) -> dict:
    """Full first-login flow for a super_admin: mfa token -> setup -> enable -> tokens."""
    first = await login(client, who)
    assert first["mfa_required"] and first["mfa_setup_required"]
    h = {"Authorization": f"Bearer {first['mfa_token']}"}
    secret = (await client.post("/auth/mfa/setup", headers=h)).json()["secret"]
    r = await client.post("/auth/mfa/enable", headers=h, json={"code": pyotp.TOTP(secret).now()})
    assert r.status_code == 200, r.text
    tokens = r.json()
    tokens["totp_secret"] = secret
    return tokens


def auth(tokens: dict) -> dict:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


@pytest.fixture
def helpers():
    return type("H", (), {"login": staticmethod(login), "login_super_admin": staticmethod(login_super_admin), "auth": staticmethod(auth)})
