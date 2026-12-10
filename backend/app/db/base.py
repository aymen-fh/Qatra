import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, BigInteger, DateTime, Enum, Integer, String, TypeDecorator, Uuid, func
from sqlalchemy.dialects.postgresql import ARRAY, INET, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class UTCDateTime(TypeDecorator):
    """timestamptz everywhere; SQLite drops tzinfo so we re-attach UTC on load."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc) if value is not None else None

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


JSONType = JSONB().with_variant(JSON(), "sqlite")
InetType = INET().with_variant(String(45), "sqlite")
InetArray = ARRAY(INET()).with_variant(JSON(), "sqlite")
BigIntPK = BigInteger().with_variant(Integer(), "sqlite")


def enum_type(name: str, *values: str) -> Enum:
    # VARCHAR + CHECK constraint (portable, easy to migrate) instead of native PG enums
    return Enum(*values, name=name, native_enum=False, create_constraint=True, length=40)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


def created_col() -> Mapped[datetime]:
    return mapped_column(UTCDateTime, default=utcnow, server_default=func.now())


def updated_col() -> Mapped[datetime]:
    return mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow, server_default=func.now())
