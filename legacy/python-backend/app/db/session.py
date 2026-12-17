from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool


def make_engine(url: str) -> AsyncEngine:
    if url.startswith("sqlite") and ":memory:" in url:
        return create_async_engine(url, poolclass=StaticPool, connect_args={"check_same_thread": False})
    if url.startswith("postgresql"):  # the DB hash triggers hash `ts::text`: every connection must render timestamps the same way
        return create_async_engine(url, pool_pre_ping=True, connect_args={"options": "-c timezone=UTC"})
    return create_async_engine(url, pool_pre_ping=True)


def make_session_factory(engine: AsyncEngine, info: dict | None = None) -> async_sessionmaker[AsyncSession]:
    """`info` is copied onto every session (`db.info`): used to hand the SecurityEngine to log_event without a global."""
    return async_sessionmaker(engine, expire_on_commit=False, info=info)
