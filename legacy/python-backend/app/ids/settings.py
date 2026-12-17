"""Security settings: code defaults, overridable per key in the `security_settings` table (thresholds, playbook toggles, durations, allowlist)."""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.security import SecuritySetting

DEFAULTS: dict[str, object] = {
    "http_min_confidence": 0.85,          # HTTP model detections below this are ignored
    "flow_min_confidence": 0.80,
    "brute_force_threshold": 5,           # failed logins per window, per IP or per account
    "brute_force_window_s": 300,
    "dos_rps": 60,                        # requests per second from one IP before 429 + detection
    "auth_rate_limit": 20,                # requests per 10 s to /auth/* from one IP
    "invalid_token_threshold": 10,        # 401s per 5 min from one IP -> unauthorized_access
    "sensor_jump_soil": 30.0, "sensor_jump_temp": 15.0, "sensor_jump_humidity": 40.0, "sensor_jump_window_s": 120,
    "lock_minutes": 15, "block_hours_brute_force": 1, "block_hours_injection": 24, "block_hours_scan": 24, "block_hours_dos": 2,
    "rate_limit_minutes": 15,
    "notify_min_severity": "high",
    "admin_ip_allowlist": [],             # never auto-blocked
    "mfa_required_super_admin": True,
    "playbook.brute_force": True, "playbook.sql_injection": True, "playbook.xss": True, "playbook.port_scan": True, "playbook.dos": True, "playbook.ddos": True,
    "playbook.unauthorized_access": True, "playbook.suspicious_api": True, "playbook.sensor_tampering": True,
}


async def load_settings(db: AsyncSession) -> dict[str, object]:
    out = dict(DEFAULTS)
    for row in (await db.execute(select(SecuritySetting))).scalars():
        if row.key in DEFAULTS:  # unknown keys are ignored, never trusted
            out[row.key] = row.value
    return out


def validate(key: str, value: object) -> object:
    """Type/range check for a settings update; raises ValueError."""
    if key not in DEFAULTS:
        raise ValueError("unknown_setting")
    d = DEFAULTS[key]
    if isinstance(d, bool):
        if not isinstance(value, bool):
            raise ValueError("expected_bool")
        return value
    if isinstance(d, (int, float)):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
            raise ValueError("expected_positive_number")
        if key.endswith("confidence") and not 0.5 <= value <= 1:
            raise ValueError("confidence_between_0.5_and_1")
        return value
    if isinstance(d, list):
        import ipaddress
        if not isinstance(value, list) or len(value) > 100:
            raise ValueError("expected_list")
        return [str(ipaddress.ip_address(str(v))) for v in value]
    if isinstance(d, str):
        if value not in ("low", "medium", "high", "critical"):
            raise ValueError("invalid_severity")
        return value
    raise ValueError("unsupported")
