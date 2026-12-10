from datetime import timedelta

from sqlalchemy import select, update

from app.db.base import utcnow
from app.models import LoginAttempt, SecurityEvent, User


async def test_login_me_and_generic_errors(client, creds, helpers):
    t = await helpers.login(client, creds.farmer)
    me = await client.get("/auth/me", headers=helpers.auth(t))
    assert me.status_code == 200 and me.json()["role"] == "farmer"
    wrong = await client.post("/auth/login", json={"email": creds.farmer[0], "password": "Wrong-password-1"})
    unknown = await client.post("/auth/login", json={"email": "nobody@example.com", "password": "Wrong-password-1"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()  # no account enumeration


async def test_refresh_rotation_and_reuse_detection(client, app, creds, helpers):
    t1 = await helpers.login(client, creds.farmer)
    r = await client.post("/auth/refresh", json={"refresh_token": t1["refresh_token"]})
    assert r.status_code == 200
    t2 = r.json()
    assert t2["refresh_token"] != t1["refresh_token"]
    # replaying the OLD refresh token = theft: whole family is revoked
    assert (await client.post("/auth/refresh", json={"refresh_token": t1["refresh_token"]})).status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": t2["refresh_token"]})).status_code == 401
    assert (await client.get("/auth/me", headers=helpers.auth(t2))).status_code == 401  # access token dies with its session
    async with app.state.session_factory() as db:
        ev = (await db.execute(select(SecurityEvent).where(SecurityEvent.event_type == "refresh_token_reuse"))).scalars().all()
    assert len(ev) == 1 and ev[0].severity == "high"


async def test_logout_revokes_access_token(client, creds, helpers):
    t = await helpers.login(client, creds.farmer)
    assert (await client.post("/auth/logout", headers=helpers.auth(t))).status_code == 204
    assert (await client.get("/auth/me", headers=helpers.auth(t))).status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": t["refresh_token"]})).status_code == 401


async def test_lockout_after_5_failures_then_backoff_expires(client, app, creds, helpers):
    for _ in range(5):
        r = await client.post("/auth/login", json={"email": creds.farmer[0], "password": "Wrong-password-1"})
        assert r.status_code == 401
    # even the CORRECT password is refused while locked, with the same generic error
    r = await client.post("/auth/login", json={"email": creds.farmer[0], "password": creds.farmer[1]})
    assert r.status_code == 401 and r.json() == {"detail": "invalid_credentials"}
    async with app.state.session_factory() as db:
        u = (await db.execute(select(User).where(User.email == creds.farmer[0]))).scalar_one()
        assert u.locked_until > utcnow()
        reasons = [a.failure_reason for a in (await db.execute(select(LoginAttempt))).scalars()]
        assert reasons.count("bad_password") == 5 and "locked" in reasons
        await db.execute(update(User).where(User.id == u.id).values(locked_until=utcnow() - timedelta(seconds=1)))
        await db.commit()
    await helpers.login(client, creds.farmer)  # lock expired -> works and counter resets


async def test_super_admin_requires_mfa(client, creds, helpers):
    tokens = await helpers.login_super_admin(client, creds.super_admin)
    assert (await client.get("/auth/me", headers=helpers.auth(tokens))).json()["role"] == "super_admin"
    nxt = await client.post("/auth/login", json={"email": creds.super_admin[0], "password": creds.super_admin[1]})
    body = nxt.json()
    assert body["mfa_required"] and not body["mfa_setup_required"] and "access_token" not in body
    bad = await client.post("/auth/mfa/verify", json={"mfa_token": body["mfa_token"], "code": "000000"})
    assert bad.status_code == 401
    import pyotp
    ok = await client.post("/auth/mfa/verify", json={"mfa_token": body["mfa_token"], "code": pyotp.TOTP(tokens["totp_secret"]).now()})
    assert ok.status_code == 200 and "access_token" in ok.json()
    # MFA cannot be switched off for super_admin
    r = await client.post("/auth/mfa/disable", headers=helpers.auth(ok.json()), json={"password": creds.super_admin[1], "code": pyotp.TOTP(tokens["totp_secret"]).now()})
    assert r.status_code == 403


async def test_optional_mfa_for_admin(client, creds, helpers):
    import pyotp
    t = await helpers.login(client, creds.admin)
    secret = (await client.post("/auth/mfa/setup", headers=helpers.auth(t))).json()["secret"]
    assert (await client.post("/auth/mfa/enable", headers=helpers.auth(t), json={"code": pyotp.TOTP(secret).now()})).json() == {"mfa_enabled": True}
    again = await client.post("/auth/login", json={"email": creds.admin[0], "password": creds.admin[1]})
    assert again.json()["mfa_required"] is True


async def test_password_policy_change_and_reset(client, creds, helpers, caplog):
    t = await helpers.login(client, creds.farmer)
    other = await helpers.login(client, creds.farmer)  # second device
    weak = await client.post("/auth/password/change", headers=helpers.auth(t), json={"current_password": creds.farmer[1], "new_password": "short"})
    assert weak.status_code == 422
    new_pw = "Brand-New-Passw0rd"
    assert (await client.post("/auth/password/change", headers=helpers.auth(t), json={"current_password": creds.farmer[1], "new_password": new_pw})).status_code == 204
    assert (await client.get("/auth/me", headers=helpers.auth(other))).status_code == 401  # other sessions revoked
    assert (await client.get("/auth/me", headers=helpers.auth(t))).status_code == 200
    # forgot: identical answer for known and unknown emails, token goes to the (mock) mail log
    caplog.set_level("WARNING", logger="qatra.auth")
    a = await client.post("/auth/password/forgot", json={"email": creds.farmer[0]})
    b = await client.post("/auth/password/forgot", json={"email": "ghost@example.com"})
    assert a.status_code == b.status_code == 202 and a.json() == b.json()
    token = caplog.records[-1].getMessage().split("token=")[1]
    reset_pw = "Another-Passw0rd-9"
    assert (await client.post("/auth/password/reset", json={"token": token, "new_password": reset_pw})).status_code == 204
    assert (await client.post("/auth/password/reset", json={"token": token, "new_password": reset_pw})).status_code == 400  # single use
    assert (await client.post("/auth/login", json={"email": creds.farmer[0], "password": reset_pw})).status_code == 200


async def test_sessions_list_and_cannot_revoke_foreign_session(client, creds, helpers):
    f = await helpers.login(client, creds.farmer)
    a = await helpers.login(client, creds.admin)
    admin_session = (await client.get("/auth/sessions", headers=helpers.auth(a))).json()[0]["id"]
    assert (await client.delete(f"/auth/sessions/{admin_session}", headers=helpers.auth(f))).status_code == 404
    assert (await client.get("/auth/sessions", headers=helpers.auth(f))).json()[0]["current"] is True


async def test_oversized_body_without_content_length_is_rejected(client, app):
    app.state.settings.max_body_bytes = 1000

    async def gen():
        yield b'{"email": "a@b.com", "password": "' + b"x" * 5000 + b'"}'

    r = await client.post("/auth/login", content=gen(), headers={"content-type": "application/json"})   # chunked: no Content-Length
    assert r.status_code == 413
    r = await client.post("/auth/login", json={"email": "a@b.com", "password": "x" * 5000})
    assert r.status_code == 413
