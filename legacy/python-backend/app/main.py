import re
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.deps import client_ip
from app.api import admin, auth, farms, security, security_core, security_forensics, ws
from app.core.config import Settings, get_settings
from app.core.security import JWTManager, SecretBox
from app.db.session import make_engine, make_session_factory
from app.services import audit
from app.forensics import applog
from app.forensics.vault import Vault
from app.ids.engine import SecurityEngine
from app.services.hub import Hub

WRITE = {"POST", "PUT", "PATCH", "DELETE"}
AUDITED_PREFIXES = ("/api/v1/admin", "/api/v1/security")
UUID_RE = re.compile(r"[0-9a-fA-F-]{36}")


def create_app(settings: Settings | None = None) -> FastAPI:
    s = settings or get_settings()
    engine = make_engine(s.database_url)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        await engine.dispose()

    app = FastAPI(title="Qatra API", version="0.1.0", lifespan=lifespan,
                  docs_url="/docs" if s.env != "prod" else None, redoc_url=None, openapi_url="/openapi.json" if s.env != "prod" else None)
    app.state.settings = s
    app.state.engine = engine
    sec = SecurityEngine(app)
    app.state.security = sec
    app.state.vault = Vault(s)
    applog.install()
    app.state.session_factory = make_session_factory(engine, info={"security": sec})
    app.state.jwt = JWTManager(s)
    app.state.box = SecretBox(s.mfa_enc_key)
    app.state.hub = Hub()

    app.add_middleware(CORSMiddleware, allow_origins=s.cors_origins, allow_credentials=True,
                       allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type", "X-Client"])

    @app.middleware("http")
    async def guard_and_audit(request: Request, call_next):
        cl = request.headers.get("content-length")
        if cl and cl.isdigit() and int(cl) > s.max_body_bytes:
            return JSONResponse({"detail": "payload_too_large"}, status_code=413)
        path = request.url.path
        ip = client_ip(request)
        sec: SecurityEngine = app.state.security
        await sec.ensure_loaded()
        if path.startswith(("/api", "/ws")):
            rejected = sec.inline_check(ip, path)  # blocked IP / rate limit: cheap, in-memory
            if sec.pending:
                await sec.flush_pending()
            if rejected:
                return JSONResponse({"detail": rejected[1]}, status_code=rejected[0], headers={"Retry-After": "10"})
        t0 = time.perf_counter()
        body_text = None
        ctype = request.headers.get("content-type", "")
        if request.method in WRITE and ("json" in ctype or "text" in ctype or "form" in ctype):
            raw = await request.body()  # Starlette replays the cached body to the endpoint
            if len(raw) > s.max_body_bytes:  # chunked uploads carry no Content-Length: enforce the cap on what actually arrived
                return JSONResponse({"detail": "payload_too_large"}, status_code=413)
            body_text = raw[:2000].decode("utf-8", "replace")
        response = await call_next(request)
        if path.startswith("/api"):
            claims = app.state.jwt.decode_unverified_claims(request.headers.get("authorization", "")[7:]) if request.headers.get("authorization", "").startswith("Bearer ") else None
            uid = None
            try:
                uid = uuid.UUID(claims["sub"]) if claims else None
            except (KeyError, ValueError):
                pass
            await sec.run(sec.on_request(ip=ip, user_id=uid, method=request.method, path=path, query=request.url.query or None, status=response.status_code,
                                     latency_ms=round((time.perf_counter() - t0) * 1000, 2), req_bytes=int(request.headers.get("content-length") or 0) or None,
                                     res_bytes=int(response.headers.get("content-length") or 0) or None, user_agent=request.headers.get("user-agent"),
                                     request_id=request.headers.get("x-request-id"), body=body_text))
        response.headers.update({
            "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
            "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" if request.url.path.startswith("/api") else "default-src 'self'",
            "Cache-Control": "no-store",
        })
        if request.method in WRITE and path.startswith(AUDITED_PREFIXES):
            token = request.headers.get("authorization", "")[7:]
            claims = app.state.jwt.decode_unverified_claims(token) if token else None
            parts = path.split("/")  # ['', 'api','v1','security','users','<id>','lock']
            entity = parts[4] if len(parts) > 4 else None
            eid = next((p for p in parts[5:] if UUID_RE.fullmatch(p)), None)
            async with app.state.session_factory() as db:
                await audit.record(db, actor_id=uuid.UUID(claims["sub"]) if claims else None,
                                   actor_role=claims["role"] if claims else None, action="{} {}".format(request.method, "/".join("{id}" if UUID_RE.fullmatch(x) else x for x in parts))[:60],  # audit_logs.action is VARCHAR(60)
                                   entity=(entity or "api")[:40], entity_id=eid, after={"status": response.status_code},
                                   ip=client_ip(request), user_agent=request.headers.get("user-agent"))
        return response

    for r in (auth.router, farms.router, admin.router, security.router, security_core.router, security_forensics.router):
        app.include_router(r, prefix="/api/v1")

    app.include_router(ws.router)  # /ws (not under /api/v1: one long-lived socket per client)

    @app.get("/healthz", include_in_schema=False)
    async def healthz():
        return {"status": "ok"}

    return app


def app_factory() -> FastAPI:  # uvicorn --factory app.main:app_factory
    return create_app()
