"""Cloud sync agent. Works offline: everything is queued in sync_outbox and sent when the cloud is reachable.
Push = outbox -> POST /edge/sync/push (idempotent on the cloud side). Pull = farm config + active model (hash verified before use)."""
import asyncio
import json
import logging
import time
from pathlib import Path

import httpx

from qatra_edge.forecast import load_active_model, sha256_file

log = logging.getLogger("qatra.sync")
BATCH = 200
MAX_ATTEMPTS_BEFORE_PARK = 50


class SyncAgent:
    def __init__(self, cfg, db, client: httpx.AsyncClient | None = None, on_model=None, on_config=None, on_command=None):
        self.cfg, self.db, self.on_model, self.on_config, self.on_command = cfg, db, on_model, on_config, on_command
        self.client = client or self._make_client()
        self._task: asyncio.Task | None = None

    def _make_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.cfg.cloud_url.rstrip("/"), cert=(self.cfg.cloud_cert, self.cfg.cloud_key), verify=self.cfg.cloud_ca, timeout=20)

    def _state(self, key: str, default: str | None = None) -> str | None:
        r = self.db.one("SELECT value FROM sync_state WHERE key=?", (key,))
        return r["value"] if r else default

    def _set_state(self, key: str, value: str) -> None:
        self.db.x("INSERT INTO sync_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))

    def pending(self) -> int:
        return self.db.one("SELECT COUNT(*) n FROM sync_outbox WHERE sent_at IS NULL")["n"]

    # ---------- push ----------
    async def push(self) -> int:
        """Send queued rows oldest first. Returns number delivered. A rejected row is marked sent (the cloud will never accept it) and logged."""
        sent = 0
        while True:
            rows = self.db.q("SELECT * FROM sync_outbox WHERE sent_at IS NULL AND attempts < ? ORDER BY id LIMIT ?", (MAX_ATTEMPTS_BEFORE_PARK, BATCH))
            if not rows:
                return sent
            ids = [r["id"] for r in rows]
            body = {"items": [{"tbl": r["tbl"], "row_id": r["row_id"], "op": r["op"], "payload": json.loads(r["payload"]), "created_at": r["created_at"]} for r in rows]}
            marks = ",".join("?" * len(ids))
            try:
                resp = await self.client.post("/edge/sync/push", json=body)
                resp.raise_for_status()
            except (httpx.HTTPError, OSError) as e:
                self.db.x(f"UPDATE sync_outbox SET attempts=attempts+1 WHERE id IN ({marks})", tuple(ids))
                log.warning("push failed: %s", e)
                return sent
            data = resp.json()
            done = set(data.get("accepted", []))
            rejected = {(r["tbl"], r["row_id"]): r["error"] for r in data.get("rejected", [])}
            unhandled = False
            for r in rows:
                if r["row_id"] in done or (r["tbl"], r["row_id"]) in rejected:
                    self.db.x("UPDATE sync_outbox SET sent_at=? WHERE id=?", (time.time(), r["id"]))
                    sent += 1
                else:
                    unhandled = True
                    self.db.x("UPDATE sync_outbox SET attempts=attempts+1 WHERE id=?", (r["id"],))
            for (tbl, rid), err in rejected.items():
                log.error("cloud rejected %s/%s: %s", tbl, rid, err)
            if unhandled:  # the cloud did not acknowledge everything: retry on the next cycle, not in a tight loop
                return sent

    # ---------- pull ----------
    async def pull_config(self) -> bool:
        resp = await self.client.get("/edge/sync/pull", params={"since_version": int(self._state("config_version", "0"))})
        resp.raise_for_status()
        d = resp.json()
        for cmd in d.get("commands") or []:  # manual start/stop queued from the farmer app; each is handed out once by the cloud
            if self.on_command:
                try:
                    self.on_command(cmd)
                except Exception:  # noqa: BLE001 - one bad command must not block config/model sync
                    log.exception("cloud command %s failed", cmd.get("id"))
        if not d["changed"]:
            return False
        self.db.load_farm(d["config"], self.cfg.dht_type)
        self._set_state("config_version", str(d["version"]))
        if self.on_config:
            self.on_config(d["config"])
        return True

    async def pull_model(self, purpose: str = "irrigation") -> bool:
        resp = await self.client.get(f"/edge/models/active/{purpose}")
        if resp.status_code == 404:
            return False
        resp.raise_for_status()
        meta = resp.json()
        active = Path(self.cfg.models_dir) / "active.json"
        if active.exists() and json.loads(active.read_text()).get("sha256") == meta["sha256"]:
            return False
        f = await self.client.get(meta["download"].removeprefix("/api/v1"))
        f.raise_for_status()
        models = Path(self.cfg.models_dir)
        models.mkdir(parents=True, exist_ok=True)
        dest = models / f"{purpose}_{meta['version']}.joblib"
        tmp = dest.with_suffix(".part")
        tmp.write_bytes(f.content)
        if sha256_file(tmp) != meta["sha256"]:  # never load or activate a file whose hash differs from the registered one
            tmp.unlink()
            self.db.security_event("model_integrity_failure", "high", None, source="gateway", where="download", model=meta["id"])
            return False
        tmp.replace(dest)
        previous = active.read_bytes() if active.exists() else None
        active.write_text(json.dumps({"path": dest.name, "sha256": meta["sha256"]}))
        try:
            model = load_active_model(self.cfg.models_dir)  # a bundle that does not load is not activated
        except Exception as e:  # noqa: BLE001
            if previous is None:
                active.unlink()
            else:
                active.write_bytes(previous)
            self.db.alert("abnormal_value", "medium", "⚠️ تعذر تحميل النموذج الجديد، تم الإبقاء على النموذج السابق.", f"New model failed to load: {str(e)[:100]}")
            return False
        if self.on_model:
            self.on_model(model)
        return True

    async def sync_once(self) -> dict:
        out = {"pushed": 0, "config": False, "model": False, "online": True}
        try:
            out["config"] = await self.pull_config()
            out["model"] = await self.pull_model()
        except (httpx.HTTPError, OSError) as e:
            out["online"] = False
            log.warning("cloud unreachable: %s", e)
        out["pushed"] = await self.push()
        return out

    async def run_forever(self) -> None:
        while True:
            try:
                await self.sync_once()
            except Exception:  # noqa: BLE001 - the agent must never die
                log.exception("sync cycle failed")
            await asyncio.sleep(self.cfg.sync_interval_s)

    def start(self) -> None:
        self._task = asyncio.create_task(self.run_forever())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
        await self.client.aclose()
