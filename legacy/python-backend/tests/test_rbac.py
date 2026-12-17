import pytest
from sqlalchemy import select

from app.models import Farm


async def _tokens(client, creds, helpers):
    return {"farmer": await helpers.login(client, creds.farmer), "admin": await helpers.login(client, creds.admin),
            "super_admin": await helpers.login_super_admin(client, creds.super_admin)}


ENDPOINTS = {  # path -> the ONLY role that may call it
    "/admin/stats/overview": "admin",
    "/admin/users": "admin",
    "/security/overview": "super_admin",
    "/security/audit-logs": "super_admin",
    "/security/audit-logs/verify-chain": "super_admin",
    "/security/login-attempts": "super_admin",
    "/farms": "farmer",
}


async def test_role_matrix_is_enforced_server_side(client, creds, helpers):
    tk = await _tokens(client, creds, helpers)
    for path, allowed in ENDPOINTS.items():
        assert (await client.get(path)).status_code == 401, path
        for role, t in tk.items():
            r = await client.get(path, headers=helpers.auth(t))
            assert (r.status_code == 200) == (role == allowed), f"{role} -> {path}: {r.status_code}"
            if role != allowed:
                assert r.status_code == 403


async def test_idor_farmer_cannot_read_other_farmers_farm(client, app, creds, helpers):
    admin = await helpers.login(client, creds.admin)
    other_pw = "Other-Farmer-Passw0rd1"
    r = await client.post("/admin/users", headers=helpers.auth(admin), json={"full_name": "مزارع آخر", "email": "other@example.com", "password": other_pw})
    assert r.status_code == 201
    other = await helpers.login(client, ("other@example.com", other_pw))
    owner = await helpers.login(client, creds.farmer)
    farm_id = (await client.get("/farms", headers=helpers.auth(owner))).json()[0]["id"]
    assert (await client.get(f"/farms/{farm_id}", headers=helpers.auth(owner))).status_code == 200
    assert (await client.get(f"/farms/{farm_id}", headers=helpers.auth(other))).status_code == 404
    assert (await client.get(f"/farms/{farm_id}/lines", headers=helpers.auth(other))).status_code == 404
    assert (await client.get("/farms", headers=helpers.auth(other))).json() == []


async def test_admin_cannot_escalate_via_user_creation(client, creds, helpers):
    admin = await helpers.login(client, creds.admin)
    r = await client.post("/admin/users", headers=helpers.auth(admin),
                          json={"full_name": "حيلة", "email": "evil@example.com", "password": "Strong-Passw0rd-1", "role": "super_admin"})
    assert r.status_code == 201 and r.json()["role"] == "farmer"  # role is server-side, request field ignored
    weak = await client.post("/admin/users", headers=helpers.auth(admin), json={"full_name": "ضعيف", "email": "w@example.com", "password": "weak"})
    assert weak.status_code == 422


async def test_super_admin_creates_and_locks_admin_but_never_a_super_admin(client, creds, helpers):
    sa = await helpers.login_super_admin(client, creds.super_admin)
    r = await client.post("/security/users", headers=helpers.auth(sa), json={"full_name": "أدمن جديد", "email": "a2@example.com", "password": "Strong-Passw0rd-1"})
    assert r.status_code == 201 and r.json()["role"] == "admin"
    new_id = r.json()["id"]
    adm = await helpers.login(client, ("a2@example.com", "Strong-Passw0rd-1"))
    assert (await client.post(f"/security/users/{new_id}/lock", headers=helpers.auth(sa))).status_code == 204
    assert (await client.get("/admin/stats/overview", headers=helpers.auth(adm))).status_code == 401  # sessions revoked
    assert (await client.post("/auth/login", json={"email": "a2@example.com", "password": "Strong-Passw0rd-1"})).status_code == 401
    assert (await client.post(f"/security/users/{new_id}/unlock", headers=helpers.auth(sa))).status_code == 204
    await helpers.login(client, ("a2@example.com", "Strong-Passw0rd-1"))
    me = (await client.get("/auth/me", headers=helpers.auth(sa))).json()["id"]
    assert (await client.post(f"/security/users/{me}/lock", headers=helpers.auth(sa))).status_code == 409


async def test_crops_catalog_visible_to_any_authenticated_user(client, creds, helpers):
    assert (await client.get("/crops")).status_code == 401
    t = await helpers.login(client, creds.farmer)
    crops = (await client.get("/crops", headers=helpers.auth(t))).json()
    assert len(crops) == 28 and {"tomato", "potato"} <= {c["code"] for c in crops} and any(c["code"] == "tomato" and c["name_ar"] == "طماطم" for c in crops)


PUBLIC = {("POST", "/api/v1/auth/login"), ("POST", "/api/v1/auth/refresh"), ("POST", "/api/v1/auth/password/forgot"), ("POST", "/api/v1/auth/password/reset"), ("GET", "/api/v1/health")}


def test_every_route_has_an_explicit_authentication_dependency(app):
    """Spec section 8: every endpoint has an explicit role dependency. Public auth endpoints are listed; /edge/* authenticates the gateway (mTLS proxy
    headers + gateway lookup) with its own dependency; /ws authenticates the token itself."""
    from fastapi.routing import APIRoute

    def deps(d):
        for s in d.dependencies:
            yield s.call
            yield from deps(s)

    missing = []
    for r in app.routes:
        if not isinstance(r, APIRoute) or not r.path.startswith("/api/v1"):
            continue
        names = {getattr(c, "__name__", "") for c in deps(r.dependant)}
        ok = bool({"dep", "get_principal", "get_gateway", "get_mfa_or_access_user"} & names)
        if not ok and not any((m, r.path) in PUBLIC for m in r.methods):
            missing.append((sorted(r.methods), r.path))
    assert not missing, missing
