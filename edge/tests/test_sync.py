"""SyncAgent against a stub cloud (the backend repo has the full roundtrip test against the real API)."""
import hashlib
import json
import uuid
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from qatra_edge.db import EdgeDB
from qatra_edge.sync import SyncAgent

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "ml/irrigation/models/irrigation_rf_v1.joblib"


def agent(tmp_path, handler):
    cfg = SimpleNamespace(dht_type="DHT11", models_dir=str(tmp_path / "models"), cloud_url="http://cloud", sync_interval_s=1)
    db = EdgeDB(str(tmp_path / "e.db"))
    swapped = []
    return SyncAgent(cfg, db, client=httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://cloud/api/v1"), on_model=swapped.append), db, swapped


async def test_outbox_is_sent_in_order_and_rejected_rows_are_not_retried(tmp_path):
    seen = []

    def handler(req):
        body = json.loads(req.content)
        seen.append([i["row_id"] for i in body["items"]])
        return httpx.Response(200, json={"accepted": ["a1"], "duplicates": 0, "rejected": [{"tbl": "alerts", "row_id": "a2", "error": "zone_not_in_farm"}]})
    a, db, _ = agent(tmp_path, handler)
    db.outbox("alerts", "a1", "insert", {"kind": "x"})
    db.outbox("alerts", "a2", "insert", {"kind": "x"})
    db.outbox("alerts", "a3", "insert", {"kind": "x"})
    assert await a.push() == 2  # a3 was neither accepted nor rejected -> stays queued with attempts+1
    assert a.pending() == 1 and db.one("SELECT attempts FROM sync_outbox WHERE row_id='a3'")["attempts"] == 1
    assert seen[0] == ["a1", "a2", "a3"]


async def test_offline_cloud_keeps_everything(tmp_path):
    def handler(req):
        raise httpx.ConnectError("no route")
    a, db, _ = agent(tmp_path, handler)
    db.outbox("alerts", str(uuid.uuid4()), "insert", {"kind": "x"})
    out = await a.sync_once()
    assert out["online"] is False and a.pending() == 1


@pytest.mark.skipif(not BUNDLE.exists(), reason="run `make train-irrigation` first")
async def test_model_download_swap_and_tamper(tmp_path):
    data = BUNDLE.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    served = {"content": data}

    def handler(req):
        if req.url.path.endswith("/models/active/irrigation"):
            return httpx.Response(200, json={"id": "m1", "version": "v1", "sha256": sha, "download": "/api/v1/edge/models/m1/file"})
        if req.url.path.endswith("/file"):
            return httpx.Response(200, content=served["content"])
        return httpx.Response(404)
    a, db, swapped = agent(tmp_path, handler)
    assert await a.pull_model() is True and len(swapped) == 1
    assert json.loads((tmp_path / "models/active.json").read_text())["sha256"] == sha
    assert await a.pull_model() is False  # already active
    # a tampered download for a new version is dropped and the old model stays
    (tmp_path / "models/active.json").unlink()
    served["content"] = data[:-10] + b"x" * 10
    assert await a.pull_model() is False and not (tmp_path / "models/active.json").exists()
    assert db.one("SELECT * FROM security_events WHERE event_type='model_integrity_failure'") is not None


def test_phase2_database_is_upgraded_in_place(tmp_path):
    import sqlite3
    c = sqlite3.connect(tmp_path / "old.db")
    c.execute("CREATE TABLE zones(id TEXT PRIMARY KEY, name TEXT, crop_code TEXT, area_m2 REAL, soil_type TEXT, flow_rate_lpm REAL, max_runtime_min INTEGER, mode TEXT DEFAULT 'auto', moisture_target REAL DEFAULT 90)")
    c.commit(); c.close()
    db = EdgeDB(str(tmp_path / "old.db"))
    db.x("INSERT INTO zones(id,name,area_m2,planting_date,efficiency) VALUES('z','n',1,'2026-01-01',0.9)")
    assert db.one("SELECT planting_date FROM zones")["planting_date"] == "2026-01-01"
