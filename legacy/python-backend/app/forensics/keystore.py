"""Evidence key provider. KMS-ready interface: replace `KeyStore.get` with a KMS call, nothing else changes.
Key material comes from FORENSICS_ENC_KEY (env / Docker secret) or a 0600 file; only key metadata is stored in the database."""
import base64
import os
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.security import EncryptionKey


class KeyStore:
    def __init__(self, settings) -> None:
        self.s = settings
        self._keys: dict[str, bytes] = {}

    @property
    def active_id(self) -> str:
        return self.s.forensics_key_id

    def get(self, key_id: str) -> bytes:
        if key_id in self._keys:
            return self._keys[key_id]
        if key_id != self.s.forensics_key_id:
            raise KeyError(f"unknown evidence key {key_id} (rotated keys must be provided to the key store)")
        b64 = self.s.forensics_enc_key
        if not b64:
            p = Path(self.s.forensics_key_path)
            if p.exists():
                b64 = p.read_text().strip()
            elif self.s.env == "dev":  # dev convenience only; production must provide the key explicitly
                p.parent.mkdir(parents=True, exist_ok=True)
                b64 = base64.b64encode(os.urandom(32)).decode()
                fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "w") as fh:
                    fh.write(b64)
            else:
                raise RuntimeError("FORENSICS_ENC_KEY is not configured")
        key = base64.b64decode(b64)
        if len(key) != 32:
            raise RuntimeError("forensics key must be 32 bytes (base64)")
        self._keys[key_id] = key
        return key

    async def ensure_metadata(self, db: AsyncSession) -> str:
        kid = self.active_id
        self.get(kid)
        if await db.get(EncryptionKey, kid) is None:
            db.add(EncryptionKey(key_id=kid, purpose="evidence", status="active"))
            await db.flush()
        return kid
