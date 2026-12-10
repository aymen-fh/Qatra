"""Writes routes.json (run with the backend venv: make dump-routes)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from app.api import admin, auth, edge, farms, security, security_core, security_forensics  # noqa: E402

routers = (auth.router, farms.router, admin.router, security.router, security_core.router, security_forensics.router, edge.router)
routes = sorted({(m, "/api/v1" + r.path) for rt in routers for r in rt.routes for m in getattr(r, "methods", ()) if m in ("GET", "POST", "PATCH", "PUT", "DELETE")})
(Path(__file__).parent / "routes.json").write_text(json.dumps(routes, indent=0))
print(len(routes), "routes")
