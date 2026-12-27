"""SnapSphere FastAPI Application Entrypoint."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.db import dispose_engine, get_session_factory, init_db
from app.errors import register_exception_handlers
from app.models import format_utc_iso, utc_now
from app.routers import auth, events, guest, invites, storage, uploads
from app.services.cv_pipeline import CV_MODEL_VERSION
from app.services.event_helpers import get_or_create_demo_host_and_seed
from app.services.storage_service import get_local_storage
from app.services.worker_service import process_media_batch


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Initialize schema, private storage directory, and optional startup demo seed."""
    settings = get_settings()
    get_local_storage()
    await init_db()

    seed_tasks: list[asyncio.Task[None]] = []
    if settings.seed_demo_on_startup:
        async with get_session_factory()() as db:
            _user, _demo_event, pending_jobs = await get_or_create_demo_host_and_seed(db)
            for ev_id, media_ids in pending_jobs:
                if media_ids:
                    seed_tasks.append(asyncio.create_task(process_media_batch(media_ids, ev_id)))

    try:
        yield
    finally:
        for task in seed_tasks:
            if not task.done():
                task.cancel()
        await dispose_engine()


def create_app() -> FastAPI:
    """Create and configure the SnapSphere FastAPI application."""
    settings = get_settings()
    app = FastAPI(
        title="SnapSphere API",
        version="1.0.0",
        description="Event-scoped photo/video sharing with strict face isolation.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "Content-Length"],
    )

    register_exception_handlers(app)

    @app.get("/api/health", tags=["health"])
    async def health_check() -> dict[str, str]:
        cfg = get_settings()
        return {
            "status": "ok",
            "service": "snapsphere-api",
            "database": "postgres" if cfg.is_postgres else "sqlite",
            "cv_model_version": CV_MODEL_VERSION,
            "timestamp": format_utc_iso(utc_now()) or "",
        }

    app.include_router(auth.router)
    app.include_router(events.router)
    app.include_router(invites.router)
    app.include_router(uploads.router)
    app.include_router(guest.router)
    app.include_router(storage.router)

    dist_dir = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if (dist_dir / "index.html").is_file():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="frontend-assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API route not found")
            candidate = (dist_dir / full_path).resolve()
            if full_path and candidate.is_file() and candidate.is_relative_to(dist_dir.resolve()):
                return FileResponse(candidate)
            return FileResponse(dist_dir / "index.html")

    return app


app = create_app()
