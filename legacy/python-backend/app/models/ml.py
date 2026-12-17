import uuid
from datetime import datetime

from sqlalchemy import Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, JSONType, TextArray, UTCDateTime, created_col, enum_type, uuid_pk

PURPOSES = ("irrigation", "ids_flow", "ids_http")


class MLModel(Base):
    __tablename__ = "ml_models"
    id: Mapped[uuid.UUID] = uuid_pk()
    purpose: Mapped[str] = mapped_column(enum_type("ml_purpose", *PURPOSES), index=True)
    algorithm: Mapped[str] = mapped_column(String(60))
    version: Mapped[str] = mapped_column(String(20))
    file_path: Mapped[str] = mapped_column(Text)
    sha256: Mapped[str] = mapped_column(String(64))
    metrics: Mapped[dict | None] = mapped_column(JSONType)
    training_data_info: Mapped[dict | None] = mapped_column(JSONType)
    trained_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    trained_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    is_active: Mapped[bool] = mapped_column(default=False)
    deployed_targets: Mapped[list | None] = mapped_column(TextArray)  # ["edge"]
    created_at: Mapped[datetime] = created_col()


class TrainingJob(Base):
    __tablename__ = "training_jobs"
    id: Mapped[uuid.UUID] = uuid_pk()
    purpose: Mapped[str] = mapped_column(enum_type("training_purpose", *PURPOSES))
    status: Mapped[str] = mapped_column(enum_type("training_status", "queued", "running", "succeeded", "failed"), default="queued")
    params: Mapped[dict | None] = mapped_column(JSONType)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    log_path: Mapped[str | None] = mapped_column(Text)
    result_model_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("ml_models.id"))


class InferenceBenchmark(Base):
    __tablename__ = "inference_benchmarks"
    id: Mapped[uuid.UUID] = uuid_pk()
    model_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ml_models.id"), index=True)
    location: Mapped[str] = mapped_column(enum_type("benchmark_location", "edge", "cloud"))
    samples: Mapped[int] = mapped_column(Integer)
    latency_ms_p50: Mapped[float | None] = mapped_column(Float)
    latency_ms_p95: Mapped[float | None] = mapped_column(Float)
    accuracy: Mapped[float | None] = mapped_column(Float)
    f1_macro: Mapped[float | None] = mapped_column(Float)
    cpu_pct: Mapped[float | None] = mapped_column(Float)
    ram_mb: Mapped[float | None] = mapped_column(Float)
    run_at: Mapped[datetime] = created_col()
    notes: Mapped[str | None] = mapped_column(Text)
