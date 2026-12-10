"""Forensics: evidence collected on case creation, AES-256-GCM sealing, SHA-256, hash-chained custody, tamper detection, versioned PDF reports."""
import json
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select, text

import sys
sys.path.insert(0, str(Path(__file__).parent))
from test_security_core import ATTACKER, SQLI, eng, from_ip, rows, sa_h  # noqa: F401  (shared fixtures)
from app.models import SecurityCase, SecurityEvent
from app.models.security import ChainOfCustody, Evidence, ForensicReport


@pytest_asyncio.fixture
async def case(app, eng, client, creds, helpers):  # noqa: F811
    c = from_ip(app, ATTACKER)
    await c.get("/farms" + SQLI[len("/farms"):], headers=helpers.auth(await helpers.login(c, creds.farmer)))
    return (await rows(app, SecurityCase))[0]


async def test_evidence_is_collected_on_case_creation_encrypted_and_hashed(app, case, client, sa_h):
    items = (await client.get(f"/security/cases/{case.id}/evidence", headers=sa_h)).json()["items"]
    kinds = {i["kind"] for i in items}
    assert {"api_log", "timeline", "network_capture"} <= kinds
    assert all(i["enc_alg"] == "AES-256-GCM" and len(i["sha256_plain"]) == 64 and i["sha256_cipher"] != i["sha256_plain"] and i["evidence_number"].startswith(f"EV-{case.case_number}-") for i in items)
    ev = (await rows(app, Evidence))[0]
    blob = Path(ev.storage_path).read_bytes()
    assert b"UNION" not in blob.upper() and b"api" not in blob and ev.nonce and len(bytes.fromhex(ev.nonce)) == 12
    api = next(i for i in items if i["kind"] == "api_log")
    dl = await client.post(f"/security/evidence/{api['id']}/download", headers=sa_h, json={"reason": "تحقيق في الحادثة"})
    assert dl.status_code == 200 and dl.headers["x-evidence-sha256"] == api["sha256_plain"]
    assert ATTACKER in dl.text and "UNION" in dl.text.upper()
    for line in dl.text.splitlines():
        json.loads(line)
    actions = [c["action"] for c in (await client.get(f"/security/evidence/{api['id']}/custody", headers=sa_h)).json()["items"]]
    assert actions == ["collected", "sealed", "decrypted", "downloaded"]
    assert any(t["kind"] == "evidence" for t in (await client.get(f"/security/cases/{case.id}/timeline", headers=sa_h)).json()["items"])


async def test_verify_logs_custody_and_tampering_is_detected(app, case, client, sa_h):
    items = (await client.get(f"/security/cases/{case.id}/evidence", headers=sa_h)).json()["items"]
    e = items[0]
    ok = (await client.post(f"/security/evidence/{e['id']}/verify", headers=sa_h)).json()
    assert ok["integrity_ok"] is True and ok["sha256_observed"] == e["sha256_plain"]
    assert (await client.get("/security/custody/verify-chain", headers=sa_h)).json()["valid"] is True
    ev = (await rows(app, Evidence, Evidence.evidence_number == e["evidence_number"]))[0]
    p = Path(ev.storage_path)
    p.write_bytes(bytes([p.read_bytes()[0] ^ 1]) + p.read_bytes()[1:])        # flip one bit on disk
    bad = (await client.post(f"/security/evidence/{e['id']}/verify", headers=sa_h)).json()
    assert bad["integrity_ok"] is False and bad["reason"] == "cipher_hash_mismatch"
    r = await client.post(f"/security/evidence/{e['id']}/download", headers=sa_h, json={"reason": "should be refused"})
    assert r.status_code == 409 and r.json()["detail"].startswith("integrity_failure")
    last = (await client.get(f"/security/evidence/{e['id']}/custody", headers=sa_h)).json()["items"][-2:]
    assert [c["integrity_ok"] for c in last] == [False, False] and [c["action"] for c in last] == ["verified", "downloaded"]
    crit = await rows(app, SecurityEvent, SecurityEvent.event_type == "evidence_integrity_failure")
    assert len(crit) == 1 and crit[0].severity == "critical"
    assert (await client.post(f"/security/evidence/{e['id']}/download", headers=sa_h, json={"reason": "x"})).status_code == 422   # reason required


async def test_custody_is_append_only_and_hash_chained(app, case, client, sa_h):
    async with app.state.session_factory() as db:
        for sql in ("UPDATE chain_of_custody SET note='x'", "DELETE FROM chain_of_custody"):
            with pytest.raises(Exception, match="append-only"):
                await db.execute(text(sql))
            await db.rollback()
    # simulate an attacker with raw DB access who disables the trigger and rewrites history
    async with app.state.session_factory() as db:
        await db.execute(text("DROP TRIGGER chain_of_custody_no_update"))
        await db.execute(text("UPDATE chain_of_custody SET note='forged' WHERE id = (SELECT min(id) FROM chain_of_custody)"))
        await db.commit()
    v = (await client.get("/security/custody/verify-chain", headers=sa_h)).json()
    assert v["valid"] is False and v["first_bad_id"] == (await rows(app, ChainOfCustody))[0].id


async def test_report_is_versioned_hashed_pdf_with_integrity_summary(app, case, client, sa_h):
    r1 = await client.post(f"/security/cases/{case.id}/report", headers=sa_h)
    assert r1.status_code == 201
    body = r1.json()
    assert body["version"] == 1 and body["content"]["conclusions"]["integrity"] == "all evidence verified" and body["content"]["custody_chain"]["valid"]
    assert body["content"]["incident"]["attack_type"] == "sql_injection" and body["content"]["evidence"] and all(e["integrity_ok"] for e in body["content"]["evidence"])
    assert "esp32_log" in body["content"]["not_collected"]
    pdf = await client.get(f"/security/reports/{body['id']}/pdf", headers=sa_h)
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF") and pdf.headers["x-report-sha256"] == body["sha256"]
    import hashlib
    assert hashlib.sha256(pdf.content).hexdigest() == body["sha256"]
    assert (await client.post(f"/security/cases/{case.id}/report", headers=sa_h)).json()["version"] == 2
    assert [r["version"] for r in (await client.get(f"/security/cases/{case.id}/reports", headers=sa_h)).json()["items"]] == [2, 1]
    Path((await rows(app, ForensicReport, ForensicReport.version == 1))[0].file_path).write_bytes(b"%PDF-forged")
    assert (await client.get(f"/security/reports/{body['id']}/pdf", headers=sa_h)).status_code == 409
    audit_actions = [a["action"] for a in (await client.get("/security/audit-logs", headers=sa_h)).json()["items"]]
    assert "forensic_report_download" in audit_actions


async def test_recollect_adds_items_and_rbac(app, case, client, creds, helpers, sa_h):
    n0 = len((await client.get(f"/security/cases/{case.id}/evidence", headers=sa_h)).json()["items"])
    assert (await client.post(f"/security/cases/{case.id}/evidence/collect", headers=sa_h)).status_code == 201
    items = (await client.get(f"/security/cases/{case.id}/evidence", headers=sa_h)).json()["items"]
    assert len(items) > n0 and len({i["evidence_number"] for i in items}) == len(items)
    adm, farmer = helpers.auth(await helpers.login(client, creds.admin)), helpers.auth(await helpers.login(client, creds.farmer))
    for h in (adm, farmer):
        for m, path in (("get", f"/security/cases/{case.id}/evidence"), ("post", f"/security/evidence/{items[0]['id']}/verify"), ("get", "/security/custody/verify-chain"),
                        ("post", f"/security/cases/{case.id}/report"), ("get", f"/security/reports/{items[0]['id']}/pdf")):
            assert (await getattr(client, m)(path, headers=h)).status_code == 403, path
