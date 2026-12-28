"""Database engine, session lifecycle, and schema initialization."""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import Settings, get_settings


class Base(DeclarativeBase):
    """Declarative base for all SnapSphere SQLAlchemy ORM models."""


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def _configure_sqlite_pragmas(engine: AsyncEngine) -> None:
    @event.listens_for(engine.sync_engine, "connect")
    def _on_connect(dbapi_connection, _connection_record) -> None:  # type: ignore[no-untyped-def]
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON;")
        cursor.execute("PRAGMA journal_mode = WAL;")
        cursor.execute("PRAGMA synchronous = NORMAL;")
        cursor.close()


def _configure_postgres_extensions(engine: AsyncEngine) -> None:
    @event.listens_for(engine.sync_engine, "connect")
    def _on_pg_connect(dbapi_connection, _connection_record) -> None:  # type: ignore[no-untyped-def]
        cursor = dbapi_connection.cursor()
        cursor.execute("SET search_path TO public, extensions;")
        cursor.close()


def create_engine_and_session_factory(settings: Settings | None = None) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Create or configure an async SQLAlchemy engine and session factory."""
    cfg = settings or get_settings()
    db_url, connect_args = cfg.async_engine_url_and_args()

    if cfg.is_sqlite and ":memory:" not in db_url:
        sqlite_path_str = db_url.replace("sqlite+aiosqlite:///", "", 1)
        if sqlite_path_str:
            Path(sqlite_path_str).parent.mkdir(parents=True, exist_ok=True)

    engine = create_async_engine(
        db_url,
        echo=cfg.app_debug,
        pool_pre_ping=True,
        connect_args=connect_args,
    )
    if cfg.is_sqlite:
        _configure_sqlite_pragmas(engine)
    elif cfg.is_postgres:
        _configure_postgres_extensions(engine)

    factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    return engine, factory


def get_engine() -> AsyncEngine:
    """Return the active singleton AsyncEngine, initializing if needed."""
    global _engine, _session_factory
    if _engine is None:
        _engine, _session_factory = create_engine_and_session_factory()
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Return the active singleton async_sessionmaker, initializing if needed."""
    global _engine, _session_factory
    if _session_factory is None:
        _engine, _session_factory = create_engine_and_session_factory()
    return _session_factory


def reset_db_globals(settings: Settings | None = None) -> None:
    """Reset module-level engine/session factory (used in isolated tests)."""
    global _engine, _session_factory
    _engine, _session_factory = create_engine_and_session_factory(settings)


async def dispose_engine() -> None:
    """Dispose the active engine cleanly on shutdown."""
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _session_factory = None


async def _ensure_sqlite_v11_columns(conn: Any) -> None:
    """Safely migrate pre-existing SQLite events tables with v1.1 columns if missing."""
    import json
    from app.models import DEFAULT_GUEST_PAGE_CONFIG_JSON

    info_rows = (await conn.exec_driver_sql("PRAGMA table_info(events);")).fetchall()
    existing_cols = {row[1] for row in info_rows}
    if not existing_cols:
        return

    default_guest_cfg = json.dumps(DEFAULT_GUEST_PAGE_CONFIG_JSON, separators=(",", ":")).replace("'", "''")
    migrations = [
        ("event_state", "ALTER TABLE events ADD COLUMN event_state TEXT NOT NULL DEFAULT 'live';"),
        ("publish_state", "ALTER TABLE events ADD COLUMN publish_state TEXT NOT NULL DEFAULT 'published';"),
        (
            "cross_event_archive_enabled",
            "ALTER TABLE events ADD COLUMN cross_event_archive_enabled INTEGER NOT NULL DEFAULT 0;",
        ),
        (
            "guest_page_config_json",
            f"ALTER TABLE events ADD COLUMN guest_page_config_json TEXT NOT NULL DEFAULT '{default_guest_cfg}';",
        ),
    ]
    for col_name, alter_sql in migrations:
        if col_name not in existing_cols:
            await conn.exec_driver_sql(alter_sql)

    await conn.exec_driver_sql(
        "CREATE INDEX IF NOT EXISTS idx_events_archive_published "
        "ON events(owner_user_id, publish_state, cross_event_archive_enabled);"
    )


async def init_db(engine: AsyncEngine | None = None) -> None:
    """Initialize all canonical tables on startup and run safe additive v1.1 migrations."""
    import app.models  # noqa: F401 - ensure all ORM models are registered on Base.metadata

    target_engine = engine or get_engine()
    settings = get_settings()

    if settings.is_postgres:
        # In Postgres/Supabase production, run Base.metadata.create_all only if schema isn't migrated yet
        async with target_engine.begin() as conn:
            has_events = (await conn.execute(text("SELECT to_regclass('public.events');"))).scalar_one_or_none()
            if has_events is None:
                await conn.execute(text('CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;'))
                await conn.execute(text('CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA extensions;'))
                await conn.run_sync(Base.metadata.create_all)
    else:
        async with target_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await _ensure_sqlite_v11_columns(conn)


async def get_db() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency yielding an AsyncSession."""
    factory = get_session_factory()
    async with factory() as session:
        yield session
