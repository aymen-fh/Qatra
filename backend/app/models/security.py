import uuid
from datetime import datetime

from sqlalchemy import DDL, BigInteger, Boolean, Float, ForeignKey, Index, Integer, String, Text, Uuid, event
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import (
    BigIntPK, Base, InetArray, InetType, JSONType, UTCDateTime, created_col, enum_type, uuid_pk,
)

SEVERITIES = ("info", "low", "medium", "high", "critical")


class SecurityEvent(Base):
    """Phase 6 will partition this table by month on PostgreSQL."""

    __tablename__ = "security_events"
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    source: Mapped[str] = mapped_column(enum_type("event_source", "api", "app", "system", "mqtt", "iot", "gateway", "network", "db", "auth"))
    event_type: Mapped[str] = mapped_column(String(80), index=True)
    severity: Mapped[str] = mapped_column(enum_type("event_severity", *SEVERITIES))
    src_ip: Mapped[str | None] = mapped_column(InetType)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    device_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("devices.id"))
    gateway_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("edge_gateways.id"))
    endpoint: Mapped[str | None] = mapped_column(String(300))
    http_method: Mapped[str | None] = mapped_column(String(10))
    status_code: Mapped[int | None] = mapped_column(Integer)
    payload_excerpt: Mapped[str | None] = mapped_column(Text)
    raw: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created_col()
    __table_args__ = (Index("ix_security_events_created", "created_at"),)


class ApiRequestLog(Base):
    __tablename__ = "api_request_logs"
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    ts: Mapped[datetime] = created_col()
    ip: Mapped[str | None] = mapped_column(InetType)
    user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    method: Mapped[str] = mapped_column(String(10))
    path: Mapped[str] = mapped_column(String(500))
    query: Mapped[str | None] = mapped_column(Text)
    status: Mapped[int] = mapped_column(Integer)
    latency_ms: Mapped[float | None] = mapped_column(Float)
    req_bytes: Mapped[int | None] = mapped_column(Integer)
    res_bytes: Mapped[int | None] = mapped_column(Integer)
    user_agent: Mapped[str | None] = mapped_column(String(400))
    request_id: Mapped[str | None] = mapped_column(String(64))


class SecurityCase(Base):
    __tablename__ = "security_cases"
    id: Mapped[uuid.UUID] = uuid_pk()
    case_number: Mapped[str] = mapped_column(String(30), unique=True)
    title: Mapped[str] = mapped_column(String(300))
    attack_type: Mapped[str] = mapped_column(String(60))
    severity: Mapped[str] = mapped_column(enum_type("case_severity", *SEVERITIES))
    status: Mapped[str] = mapped_column(enum_type("case_status", "open", "investigating", "contained", "eradicated", "recovered", "closed", "false_positive"), default="open")
    detected_at: Mapped[datetime] = mapped_column(UTCDateTime)
    first_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    src_ips: Mapped[list | None] = mapped_column(InetArray)
    target_kind: Mapped[str | None] = mapped_column(String(30))
    target_ref: Mapped[str | None] = mapped_column(String(200))
    ai_confidence: Mapped[float | None] = mapped_column(Float)
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    summary: Mapped[str | None] = mapped_column(Text)
    root_cause: Mapped[str | None] = mapped_column(Text)
    lessons_learned: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_col()
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    closed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class IdsDetection(Base):
    __tablename__ = "ids_detections"
    id: Mapped[uuid.UUID] = uuid_pk()
    detector: Mapped[str] = mapped_column(enum_type("ids_detector", "flow_model", "http_model", "rule", "signature"))
    label: Mapped[str] = mapped_column(String(60), index=True)
    confidence: Mapped[float] = mapped_column(Float)
    severity: Mapped[str] = mapped_column(enum_type("detection_severity", *SEVERITIES))
    src_ip: Mapped[str | None] = mapped_column(InetType)
    target_kind: Mapped[str | None] = mapped_column(enum_type("detection_target_kind", "service", "device", "endpoint", "account"))
    target_ref: Mapped[str | None] = mapped_column(String(200))
    model_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("ml_models.id"))
    features: Mapped[dict | None] = mapped_column(JSONType)
    event_ids: Mapped[list | None] = mapped_column(JSONType)
    case_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("security_cases.id"), index=True)
    created_at: Mapped[datetime] = created_col()


class CaseTimeline(Base):
    __tablename__ = "case_timeline"
    id: Mapped[uuid.UUID] = uuid_pk()
    case_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("security_cases.id"), index=True)
    ts: Mapped[datetime] = created_col()
    kind: Mapped[str] = mapped_column(enum_type("timeline_kind", "detection", "action", "evidence", "note", "status_change"))
    description: Mapped[str] = mapped_column(Text)
    ref_table: Mapped[str | None] = mapped_column(String(60))
    ref_id: Mapped[str | None] = mapped_column(String(64))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class ResponseAction(Base):
    __tablename__ = "response_actions"
    id: Mapped[uuid.UUID] = uuid_pk()
    case_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("security_cases.id"), index=True)
    action: Mapped[str] = mapped_column(enum_type("response_action_kind", "block_ip", "unblock_ip", "lock_account", "unlock_account", "revoke_sessions", "quarantine_device", "revoke_device_credentials", "rate_limit_ip", "disable_endpoint", "notify"))
    automatic: Mapped[bool] = mapped_column(Boolean, default=False)
    params: Mapped[dict | None] = mapped_column(JSONType)
    status: Mapped[str] = mapped_column(enum_type("response_action_status", "pending", "done", "failed", "reverted"), default="pending")
    result: Mapped[str | None] = mapped_column(Text)
    executed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    executed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    reverted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    reverted_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class BlockedIP(Base):
    __tablename__ = "blocked_ips"
    ip: Mapped[str] = mapped_column(InetType, primary_key=True)
    reason: Mapped[str | None] = mapped_column(Text)
    case_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("security_cases.id"))
    blocked_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))  # null = automatic
    created_at: Mapped[datetime] = created_col()
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    scope: Mapped[str] = mapped_column(enum_type("block_scope", "cloud", "edge", "both"), default="cloud")


class Evidence(Base):
    __tablename__ = "evidence"
    id: Mapped[uuid.UUID] = uuid_pk()
    case_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("security_cases.id"), index=True)
    evidence_number: Mapped[str] = mapped_column(String(40), unique=True)
    kind: Mapped[str] = mapped_column(enum_type("evidence_kind", "system_log", "app_log", "api_log", "esp32_log", "gateway_log", "mqtt_log", "db_log", "network_capture", "user_info", "device_info", "timeline", "other"))
    description: Mapped[str | None] = mapped_column(Text)
    time_from: Mapped[datetime | None] = mapped_column(UTCDateTime)
    time_to: Mapped[datetime | None] = mapped_column(UTCDateTime)
    storage_path: Mapped[str] = mapped_column(Text)  # encrypted blob
    size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    sha256_plain: Mapped[str] = mapped_column(String(64))
    sha256_cipher: Mapped[str] = mapped_column(String(64))
    enc_alg: Mapped[str] = mapped_column(String(20), default="AES-256-GCM")
    key_id: Mapped[str] = mapped_column(String(60))
    nonce: Mapped[str] = mapped_column(String(32))
    collected_at: Mapped[datetime] = created_col()
    collected_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))  # null = system


class ChainOfCustody(Base):
    __tablename__ = "chain_of_custody"
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    evidence_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("evidence.id"), index=True)
    action: Mapped[str] = mapped_column(enum_type("custody_action", "collected", "sealed", "viewed", "downloaded", "verified", "exported", "transferred", "decrypted"))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    actor_ip: Mapped[str | None] = mapped_column(InetType)
    ts: Mapped[datetime] = created_col()
    sha256_observed: Mapped[str | None] = mapped_column(String(64))
    integrity_ok: Mapped[bool | None] = mapped_column(Boolean)
    note: Mapped[str | None] = mapped_column(Text)
    prev_entry_hash: Mapped[str | None] = mapped_column(String(64))
    entry_hash: Mapped[str] = mapped_column(String(64))


class ForensicReport(Base):
    __tablename__ = "forensic_reports"
    id: Mapped[uuid.UUID] = uuid_pk()
    case_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("security_cases.id"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    file_path: Mapped[str] = mapped_column(Text)
    sha256: Mapped[str] = mapped_column(String(64))
    generated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    generated_at: Mapped[datetime] = created_col()
    content: Mapped[dict | None] = mapped_column(JSONType)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True)
    actor_role: Mapped[str | None] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(200))
    entity: Mapped[str | None] = mapped_column(String(80))
    entity_id: Mapped[str | None] = mapped_column(String(64))
    before: Mapped[dict | None] = mapped_column(JSONType)
    after: Mapped[dict | None] = mapped_column(JSONType)
    ip: Mapped[str | None] = mapped_column(InetType)
    user_agent: Mapped[str | None] = mapped_column(String(400))
    ts: Mapped[datetime] = mapped_column(UTCDateTime)
    prev_hash: Mapped[str | None] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64))


class PentestReport(Base):
    __tablename__ = "pentest_reports"
    id: Mapped[uuid.UUID] = uuid_pk()
    title: Mapped[str] = mapped_column(String(300))
    scope: Mapped[str | None] = mapped_column(Text)
    methodology: Mapped[str | None] = mapped_column(Text)
    tools: Mapped[str | None] = mapped_column(Text)
    performed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    performed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    findings: Mapped[list | None] = mapped_column(JSONType)
    file_path: Mapped[str | None] = mapped_column(Text)
    sha256: Mapped[str | None] = mapped_column(String(64))


class SecuritySetting(Base):
    __tablename__ = "security_settings"
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONType)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = created_col()


class EncryptionKey(Base):
    """Metadata only; key material lives in env / Docker secret (KMS-ready)."""

    __tablename__ = "encryption_keys"
    key_id: Mapped[str] = mapped_column(String(60), primary_key=True)
    purpose: Mapped[str] = mapped_column(String(60))
    created_at: Mapped[datetime] = created_col()
    rotated_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    status: Mapped[str] = mapped_column(String(20), default="active")


# ---- append-only enforcement (DB level) for audit_logs and chain_of_custody -------------
def _append_only(table: str) -> None:
    msg = f"{table} is append-only"
    t = AuditLog.__table__ if table == "audit_logs" else ChainOfCustody.__table__
    for op in ("UPDATE", "DELETE"):
        event.listen(
            t, "after_create",
            DDL(
                f"CREATE TRIGGER {table}_no_{op.lower()} BEFORE {op} ON {table} "
                f"BEGIN SELECT RAISE(ABORT, '{msg}'); END"
            ).execute_if(dialect="sqlite"),
        )
    event.listen(
        t, "after_create",
        DDL(
            f"CREATE OR REPLACE FUNCTION {table}_immutable() RETURNS trigger AS $$ "
            f"BEGIN RAISE EXCEPTION '{msg}'; END; $$ LANGUAGE plpgsql"
        ).execute_if(dialect="postgresql"),
    )
    event.listen(
        t, "after_create",
        DDL(
            f"CREATE TRIGGER {table}_immutable_trg BEFORE UPDATE OR DELETE ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION {table}_immutable()"
        ).execute_if(dialect="postgresql"),
    )


_append_only("audit_logs")
_append_only("chain_of_custody")


class EdgeSyncReceipt(Base):
    """One row per edge outbox item already applied: makes /edge/sync/push idempotent (retries and duplicates are harmless)."""

    __tablename__ = "edge_sync_receipts"
    gateway_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("edge_gateways.id"), primary_key=True)
    tbl: Mapped[str] = mapped_column(String(40), primary_key=True)
    row_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    received_at: Mapped[datetime] = created_col()
