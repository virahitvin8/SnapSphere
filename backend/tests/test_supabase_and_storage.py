"""Tests for Supabase Postgres config normalization, SupabaseStorage 503 contract, and live Supabase verification."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth import rate_limiter
from app.config import Settings, get_settings
from app.db import reset_db_globals
from app.main import create_app
from app.services.storage_service import StorageProviderNotConfiguredError, SupabaseStorage
from app.services.worker_service import reset_cv_pipeline

WORKSPACE_DIR = BACKEND_DIR.parent.parent
_LOCAL_PUBLIC_ASSETS = BACKEND_DIR.parent / "frontend" / "public" / "assets"
ASSETS_DIR = (
    _LOCAL_PUBLIC_ASSETS
    if (_LOCAL_PUBLIC_ASSETS / "gallery-01.jpg").is_file()
    else (WORKSPACE_DIR / "SnapSphere_Prototype" / "assets")
)
MODELS_DIR = BACKEND_DIR / "models_cv"


def test_postgres_pooler_url_normalization_and_ssl() -> None:
    cfg = Settings(
        database_url="postgresql://postgres.ref:pw@aws-1-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require"
    )
    assert cfg.is_postgres is True
    assert cfg.is_sqlite is False
    url, args = cfg.async_engine_url_and_args()
    assert url.startswith("postgresql+asyncpg://")
    assert "sslmode=" not in url
    assert args.get("statement_cache_size") == 0
    assert args.get("ssl") == "require"


def test_supabase_storage_missing_secret_returns_503(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "test_supa_503.db"
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_path.as_posix()}")
    monkeypatch.setenv("STORAGE_LOCAL_DIR", str(storage_dir))
    monkeypatch.setenv("CV_MODELS_DIR", str(MODELS_DIR))
    monkeypatch.setenv("JWT_SECRET_KEY", "test-only-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("PBKDF2_ITERATIONS", "10000")
    monkeypatch.setenv("SEED_DEMO_ON_STARTUP", "false")
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)

    get_settings.cache_clear()
    settings = get_settings()
    reset_db_globals(settings)
    reset_cv_pipeline()
    rate_limiter.clear()

    with pytest.raises(StorageProviderNotConfiguredError) as exc_info:
        SupabaseStorage(settings).ensure_configured()
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "STORAGE_PROVIDER_NOT_CONFIGURED"

    app = create_app()
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={"email": "supa@example.com", "password": "Password123!", "full_name": "Host"},
        )
        assert reg.status_code == 201
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        ev = client.post(
            "/api/events",
            headers=headers,
            json={
                "title": "Cloud Sync Check",
                "function_type": "Reception",
                "host_name": "Host",
                "storage_provider": "local",
            },
        )
        assert ev.status_code == 201
        event_id = ev.json()["event"]["id"]

        sync = client.post(
            f"/api/events/{event_id}/backup/sync",
            headers=headers,
            json={"target_provider": "supabase"},
        )
        assert sync.status_code == 503
        assert sync.json()["error"]["code"] == "STORAGE_PROVIDER_NOT_CONFIGURED"

    get_settings.cache_clear()
    reset_cv_pipeline()


@pytest.mark.skipif(
    not os.environ.get("SNAPSPHERE_RUN_LIVE_SUPABASE_TESTS"),
    reason="Set SNAPSPHERE_RUN_LIVE_SUPABASE_TESTS=1 with backend/.env configured to test live Supabase Postgres.",
)
def test_live_supabase_postgres_pgvector_roundtrip() -> None:
    """Live roundtrip against configured Supabase PostgreSQL + pgvector Session Pooler."""
    from tests.test_api_isolation import _crop_single_face_png

    get_settings.cache_clear()
    settings = get_settings()
    assert settings.is_postgres, "Expected PostgreSQL DATABASE_URL in backend/.env"
    reset_db_globals(settings)
    reset_cv_pipeline()
    rate_limiter.clear()

    app = create_app()
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["database"] == "postgres"

        demo = client.post("/api/auth/demo-session")
        assert demo.status_code == 200
        demo_body = demo.json()
        event_id = demo_body["demo_event_id"]
        slug = demo_body["demo_event_slug"]
        token = demo_body["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # Ensure background indexing finishes writing real vector(128) rows & ready media
        ev_res = client.get(f"/api/events/{event_id}", headers=headers)
        assert ev_res.status_code == 200
        stats = ev_res.json()["event"]["stats"]
        if stats["ready_photos"] < 6:
            import asyncio
            from sqlalchemy import select
            from app.db import get_session_factory
            from app.models import MediaAsset
            from app.services.worker_service import process_media_batch

            async def _drain_pending() -> None:
                async with get_session_factory()() as db:
                    ids = list(
                        (
                            await db.execute(
                                select(MediaAsset.id).where(
                                    MediaAsset.event_id == event_id,
                                    MediaAsset.processing_status != "ready",
                                )
                            )
                        )
                        .scalars()
                        .all()
                    )
                if ids:
                    await process_media_batch(ids, event_id)

            if client.portal is not None:
                client.portal.call(_drain_pending)
            else:
                asyncio.run(_drain_pending())
            ev_res = client.get(f"/api/events/{event_id}", headers=headers)
            assert ev_res.status_code == 200
            stats = ev_res.json()["event"]["stats"]
        assert stats["ready_photos"] == 6
        assert stats["faces_indexed"] > 0

        # Test strict face search over Postgres private.match_event_faces() + HNSW
        selfie_png = _crop_single_face_png(ASSETS_DIR / "gallery-01.jpg")
        match_res = client.post(
            f"/api/guest/e/{slug}/face-search",
            files={"selfie": ("selfie.png", selfie_png, "image/png")},
            data={"consent_given": "true", "precision_mode": "strict"},
        )
        assert match_res.status_code == 200
        match_data = match_res.json()
        assert match_data["session"]["match_count"] >= 1
        search_token = match_data["search_token"]
        matched_id = match_data["matches"][0]["id"]

        # Verify guest gallery & thumbnail streaming over Postgres-backed SearchSession
        gal = client.get(f"/api/guest/e/{slug}/gallery?search_token={search_token}")
        assert gal.status_code == 200
        assert gal.json()["total"] == match_data["session"]["match_count"]

        thumb = client.get(f"/api/guest/e/{slug}/media/{matched_id}/thumbnail?search_token={search_token}")
        assert thumb.status_code == 200
        assert thumb.headers["content-type"] == "image/jpeg"

        # Clean up test search session via guest DELETE
        del_sess = client.delete(f"/api/guest/e/{slug}/search-session/{search_token}")
        assert del_sess.status_code == 200
        assert del_sess.json()["deleted"] is True

    get_settings.cache_clear()
    reset_cv_pipeline()
