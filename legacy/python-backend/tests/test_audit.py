import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.models import AuditLog
from app.services import audit


async def test_privileged_writes_are_audited_and_chain_verifies(client, app, creds, helpers):
    admin = await helpers.login(client, creds.admin)  # auth.login (admin) is audited
    await client.post("/admin/users", headers=helpers.auth(admin), json={"full_name": "مزارع", "email": "x@example.com", "password": "Strong-Passw0rd-1"})
    await client.post("/admin/users", headers=helpers.auth(admin), json={"full_name": "ضعيف", "email": "y@example.com", "password": "weak"})  # denied/invalid is logged too
    sa = await helpers.login_super_admin(client, creds.super_admin)
    r = await client.get("/security/audit-logs", headers=helpers.auth(sa))
    actions = [i["action"] for i in r.json()["items"]]
    assert "auth.login" in actions and "POST /api/v1/admin/users" in actions
    assert actions.count("POST /api/v1/admin/users") == 2
    assert (await client.get("/security/audit-logs/verify-chain", headers=helpers.auth(sa))).json()["valid"] is True


async def test_tampering_is_detected_and_triggers_block_edits(client, app, creds, helpers):
    admin = await helpers.login(client, creds.admin)
    await client.post("/admin/users", headers=helpers.auth(admin), json={"full_name": "مزارع", "email": "x@example.com", "password": "Strong-Passw0rd-1"})
    async with app.state.session_factory() as db:
        # 1) the DB itself refuses UPDATE / DELETE
        with pytest.raises(DBAPIError):
            await db.execute(text("UPDATE audit_logs SET action='hacked' WHERE id=1"))
        await db.rollback()
        with pytest.raises(DBAPIError):
            await db.execute(text("DELETE FROM audit_logs"))
        await db.rollback()
        assert (await audit.verify_chain(db))["valid"] is True
        # 2) a privileged attacker who drops the trigger and edits a row is caught by the hash chain
        await db.execute(text("DROP TRIGGER audit_logs_no_update"))
        await db.execute(text("UPDATE audit_logs SET action='hacked' WHERE id=1"))
        await db.commit()
        res = await audit.verify_chain(db)
    assert res["valid"] is False and res["first_bad_id"] == 1
