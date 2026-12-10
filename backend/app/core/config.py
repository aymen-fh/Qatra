from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    env: str = "dev"
    database_url: str = "sqlite+aiosqlite:///./qatra_dev.db"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])

    jwt_private_key_path: str = "secrets/jwt_private.pem"
    jwt_public_key_path: str = "secrets/jwt_public.pem"
    mfa_enc_key: str = ""  # base64, 32 bytes (AES-256-GCM key for TOTP secrets)
    access_ttl_min: int = 15
    refresh_ttl_days: int = 7
    mfa_token_ttl_min: int = 5

    lockout_threshold: int = 5
    max_body_bytes: int = 1_000_000
    models_dir: str = "models"                 # where ML model files are stored (edge downloads them from here)
    edge_proxy_secret: str = ""                # shared with nginx (mTLS terminator); empty = /edge/* disabled
    fcm_credentials_path: str = ""             # Firebase service-account JSON; empty = push is a mock that only logs
    email_backend: str = "console"  # console = mock: prints the message to the log

    forensics_enc_key: str = ""                # base64 32 bytes (AES-256-GCM for evidence). Empty: read/create forensics_key_path (dev only)
    forensics_key_id: str = "fk-1"
    forensics_key_path: str = "secrets/forensics_key.b64"
    evidence_dir: str = "evidence"             # encrypted evidence blobs and report PDFs (git-ignored)
    report_font_path: str = ""                 # TTF with Arabic glyphs for PDF reports; empty = auto-detect

    seed_farmer_password: str = ""
    seed_admin_password: str = ""
    seed_super_admin_password: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
