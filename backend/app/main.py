import re
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import admin, auth, edge, farms, security, ws
from app.core.config import Settings, get_settings
from app.core.security import JWTManager, SecretBox
from app.db.session import make_engine, make_session_factory
from app.services import audit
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
    app.state.session_factory = make_session_factory(engine)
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
        response = await call_next(request)
        response.headers.update({
            "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
            "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" if request.url.path.startswith("/api") else "default-src 'self'",
            "Cache-Control": "no-store",
        })
        path = request.url.path
        if request.method in WRITE and path.startswith(AUDITED_PREFIXES):
            token = request.headers.get("authorization", "")[7:]
            claims = app.state.jwt.decode_unverified_claims(token) if token else None
            parts = path.split("/")  # ['', 'api','v1','security','users','<id>','lock']
            entity = parts[4] if len(parts) > 4 else None
            eid = next((p for p in parts[5:] if UUID_RE.fullmatch(p)), None)
            async with app.state.session_factory() as db:
                await audit.record(db, actor_id=uuid.UUID(claims["sub"]) if claims else None,
                                   actor_role=claims["role"] if claims else None, action=f"{request.method} {path}",
                                   entity=entity, entity_id=eid, after={"status": response.status_code},
                                   ip=request.client.host if request.client else None, user_agent=request.headers.get("user-agent"))
        return response

    for r in (auth.router, farms.router, admin.router, security.router, edge.router):
        app.include_router(r, prefix="/api/v1")

    app.include_router(ws.router)  # /ws (not under /api/v1: one long-lived socket per client)

    @app.get("/healthz", include_in_schema=False)
    async def healthz():
        return {"status": "ok"}

    return app


def app_factory() -> FastAPI:  # uvicorn --factory app.main:app_factory
    return create_app()
