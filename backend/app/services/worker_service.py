"""Background media derivative + YuNet/SFace face-indexing worker."""

from __future__ import annotations

import asyncio
import logging
import tempfile
from pathlib import Path
from threading import Lock
from typing import Any

import numpy as np
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_session_factory
from app.models import ActivityLog, Event, FaceOccurrence, MediaAsset, UploadBatch, User, utc_now
from app.services.cv_pipeline import CV_MODEL_VERSION, FaceAdmissionError, SnapSphereCVPipeline
from app.services.media_service import (
    generate_photo_derivatives,
    generate_video_derivatives,
)
from app.services.storage_service import (
    CloudflareR2Storage,
    LocalPrivateStorage,
    SupabaseStorage,
    build_media_keys,
    get_local_storage,
)

logger = logging.getLogger("snapsphere.worker")

_pipeline_lock = Lock()
_cv_inference_lock = Lock()
_cv_pipeline: SnapSphereCVPipeline | None = None


def get_cv_pipeline() -> SnapSphereCVPipeline:
    """Return process-wide lazy-initialized SnapSphereCVPipeline."""
    global _cv_pipeline
    if _cv_pipeline is None:
        with _pipeline_lock:
            if _cv_pipeline is None:
                settings = get_settings()
                _cv_pipeline = SnapSphereCVPipeline(settings.cv_models_dir)
    return _cv_pipeline


def reset_cv_pipeline() -> None:
    """Clear cached CV pipeline singleton (for tests)."""
    global _cv_pipeline
    with _pipeline_lock:
        _cv_pipeline = None


def extract_selfie_embedding_sync(selfie_bytes: bytes) -> Any:
    """Run selfie admission & embedding extraction strictly in memory under CV lock."""
    pipeline = get_cv_pipeline()
    with _cv_inference_lock:
        return pipeline.extract_selfie_query_embedding(selfie_bytes)


def match_embeddings_sync(
    query_embedding: np.ndarray,
    candidates: list[tuple[str, int, bytes, float, float]],
    precision_mode: str = "strict",
) -> tuple[float, dict[str, dict[str, Any]]]:
    """Run cosine similarity matching over event-scoped candidate embeddings."""
    pipeline = get_cv_pipeline()
    return pipeline.match_embeddings(query_embedding, candidates, precision_mode=precision_mode)


def _extract_media_faces_sync(
    source_path: Path,
    media_type: str,
    sample_fps: float,
    max_frames: int,
) -> list[Any]:
    pipeline = get_cv_pipeline()
    with _cv_inference_lock:
        if media_type == "video":
            faces, _w, _h, _dur = pipeline.extract_faces_from_video_path(
                source_path,
                sample_fps=sample_fps,
                max_frames=max_frames,
            )
            return faces
        faces, _w, _h = pipeline.extract_faces_from_image_path(source_path)
        return faces


async def refresh_batch_and_event_status(
    db: AsyncSession,
    *,
    event_id: str,
    batch_id: str | None = None,
) -> None:
    """Recompute batch counters/status and event status from current media_assets rows."""
    if batch_id:
        batch = (
            await db.execute(select(UploadBatch).where(UploadBatch.id == batch_id))
        ).scalar_one_or_none()
        if batch is not None:
            rows = (
                await db.execute(
                    select(MediaAsset.processing_status, func.count(MediaAsset.id))
                    .where(MediaAsset.batch_id == batch_id, MediaAsset.event_id == event_id)
                    .group_by(MediaAsset.processing_status)
                )
            ).all()
            counts = {status_val: int(cnt) for status_val, cnt in rows}
            ready_cnt = counts.get("ready", 0)
            failed_cnt = counts.get("failed", 0)
            verified_cnt = (
                ready_cnt
                + counts.get("verified", 0)
                + counts.get("preview_generated", 0)
                + counts.get("face_indexing", 0)
                + counts.get("retry_wait", 0)
                + failed_cnt
            )
            uploaded_cnt = verified_cnt + counts.get("uploaded", 0)

            batch.uploaded_files = uploaded_cnt
            batch.verified_files = verified_cnt
            batch.indexed_files = ready_cnt
            batch.failed_files = failed_cnt

            pending_cnt = (
                counts.get("created", 0)
                + counts.get("uploading", 0)
                + counts.get("uploaded", 0)
                + counts.get("verified", 0)
                + counts.get("preview_generated", 0)
                + counts.get("face_indexing", 0)
                + counts.get("retry_wait", 0)
            )
            if pending_cnt > 0:
                if counts.get("uploading", 0) > 0 or counts.get("created", 0) > 0:
                    batch.status = "uploading"
                else:
                    batch.status = "processing"
            elif ready_cnt > 0 and failed_cnt > 0:
                batch.status = "partial_failure"
                batch.completed_at = utc_now()
            elif failed_cnt > 0 and ready_cnt == 0:
                batch.status = "failed"
                batch.completed_at = utc_now()
            elif ready_cnt > 0 or batch.duplicate_files > 0:
                batch.status = "completed"
                batch.completed_at = utc_now()

    event = (
        await db.execute(select(Event).where(Event.id == event_id, Event.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if event is not None and event.status != "expired":
        ev_rows = (
            await db.execute(
                select(MediaAsset.processing_status, func.count(MediaAsset.id))
                .where(MediaAsset.event_id == event_id)
                .group_by(MediaAsset.processing_status)
            )
        ).all()
        ev_counts = {status_val: int(cnt) for status_val, cnt in ev_rows}
        ready_total = ev_counts.get("ready", 0)
        in_flight = (
            ev_counts.get("uploaded", 0)
            + ev_counts.get("verified", 0)
            + ev_counts.get("preview_generated", 0)
            + ev_counts.get("face_indexing", 0)
            + ev_counts.get("retry_wait", 0)
        )
        uploading_cnt = ev_counts.get("created", 0) + ev_counts.get("uploading", 0)
        if in_flight > 0:
            event.status = "processing"
        elif uploading_cnt > 0 and ready_total == 0:
            event.status = "uploading"
        elif ready_total > 0:
            event.status = "ready"


async def process_media_asset(media_id: str, event_id: str) -> None:
    """Process one verified media asset: derivatives, GPS-stripped EXIF, and YuNet/SFace indexing."""
    settings = get_settings()
    storage = get_local_storage()
    session_factory = get_session_factory()

    async with session_factory() as db:
        asset = (
            await db.execute(
                select(MediaAsset).where(
                    MediaAsset.id == media_id,
                    MediaAsset.event_id == event_id,
                )
            )
        ).scalar_one_or_none()
        if asset is None:
            return

        batch_id = asset.batch_id
        tmp_download_path: Path | None = None

        try:
            # Resolve source bytes locally (or fetch from R2 to temp file if needed)
            if storage.exists(asset.original_storage_key):
                orig_path = storage.resolve_key(asset.original_storage_key)
            elif asset.storage_provider == "r2":
                r2 = CloudflareR2Storage(settings)
                raw = await r2.get_bytes(asset.original_storage_key)
                fd_path = Path(tempfile.gettempdir()) / f"ss_r2_{asset.id}"
                fd_path.write_bytes(raw)
                tmp_download_path = fd_path
                orig_path = fd_path
            elif asset.storage_provider == "supabase":
                supa = SupabaseStorage(settings)
                raw = await supa.get_bytes(asset.original_storage_key)
                fd_path = Path(tempfile.gettempdir()) / f"ss_supa_{asset.id}"
                fd_path.write_bytes(raw)
                tmp_download_path = fd_path
                orig_path = fd_path
            else:
                raise FileNotFoundError(f"Original media object missing: {asset.original_storage_key}")

            # 1. Derivatives + safe EXIF
            _, thumb_key, preview_key = build_media_keys(event_id, asset.id, asset.mime_type)
            if asset.media_type == "photo":
                thumb_bytes, preview_bytes, width, height, captured_at, safe_exif = await asyncio.to_thread(
                    generate_photo_derivatives, orig_path
                )
                asset.width = width
                asset.height = height
                if captured_at is not None:
                    asset.captured_at = captured_at
                asset.exif_json = safe_exif
                duration_ms = None
            else:
                thumb_bytes, preview_bytes, width, height, duration_ms = await asyncio.to_thread(
                    generate_video_derivatives, orig_path
                )
                asset.width = width
                asset.height = height
                asset.duration_ms = duration_ms
                asset.exif_json = {}

            storage.write_bytes(thumb_key, thumb_bytes)
            storage.write_bytes(preview_key, preview_bytes)

            if asset.storage_provider == "r2":
                r2 = CloudflareR2Storage(settings)
                if r2.is_configured():
                    await r2.put_bytes(thumb_key, thumb_bytes, content_type="image/jpeg")
                    await r2.put_bytes(preview_key, preview_bytes, content_type="image/jpeg")
            elif asset.storage_provider == "supabase":
                supa = SupabaseStorage(settings)
                if supa.is_configured():
                    await supa.put_bytes(thumb_key, thumb_bytes, content_type="image/jpeg")
                    await supa.put_bytes(preview_key, preview_bytes, content_type="image/jpeg")

            asset.thumbnail_storage_key = thumb_key
            asset.preview_storage_key = preview_key
            asset.processing_status = "preview_generated"
            await db.commit()

            # 2. Face indexing (YuNet + SFace)
            asset.processing_status = "face_indexing"
            await db.commit()

            faces = await asyncio.to_thread(
                _extract_media_faces_sync,
                orig_path,
                asset.media_type,
                settings.cv_video_sample_fps,
                settings.cv_video_max_frames,
            )

            # Idempotent rewrite for (event_id, media_id, model_version)
            await db.execute(
                delete(FaceOccurrence).where(
                    FaceOccurrence.event_id == event_id,
                    FaceOccurrence.media_id == asset.id,
                    FaceOccurrence.model_version == CV_MODEL_VERSION,
                )
            )

            seen_keys: set[tuple[int, int]] = set()
            inserted_count = 0
            for idx, face in enumerate(faces):
                ts_ms = max(0, int(getattr(face, "frame_timestamp_ms", 0) or 0))
                f_idx = int(getattr(face, "face_index", idx))
                dedup_key = (ts_ms, f_idx)
                if dedup_key in seen_keys:
                    f_idx = idx
                    dedup_key = (ts_ms, f_idx)
                seen_keys.add(dedup_key)

                emb = np.asarray(face.embedding, dtype="<f4")
                if emb.shape != (128,):
                    emb = emb.reshape((128,))
                bbox = list(face.bbox)
                bbox_json = {
                    "x": int(bbox[0]),
                    "y": int(bbox[1]),
                    "width": int(bbox[2]),
                    "height": int(bbox[3]),
                    "img_width": asset.width,
                    "img_height": asset.height,
                }
                det_score = float(min(1.0, max(0.0, float(face.det_score))))
                quality_score = float(min(1.0, max(0.0, float(face.quality_score))))

                db.add(
                    FaceOccurrence(
                        event_id=event_id,
                        media_id=asset.id,
                        face_index=f_idx,
                        embedding=emb.tolist() if settings.is_postgres else None,
                        embedding_blob=emb.tobytes(),
                        embedding_dim=128,
                        bbox_json=bbox_json,
                        det_score=det_score,
                        quality_score=quality_score,
                        frame_timestamp_ms=ts_ms,
                        model_version=CV_MODEL_VERSION,
                        preprocessing_version="v1_align_112",
                    )
                )
                inserted_count += 1

            asset.face_count = inserted_count
            asset.indexed_at = utc_now()
            asset.processing_status = "ready"
            asset.processing_error = None
            await db.flush()

            await refresh_batch_and_event_status(db, event_id=event_id, batch_id=batch_id)
            await db.commit()

        except Exception as exc:
            logger.exception("Failed processing media_asset %s for event %s", media_id, event_id)
            await db.rollback()
            failed_asset = (
                await db.execute(
                    select(MediaAsset).where(
                        MediaAsset.id == media_id,
                        MediaAsset.event_id == event_id,
                    )
                )
            ).scalar_one_or_none()
            if failed_asset is not None:
                failed_asset.processing_status = "failed"
                failed_asset.processing_error = str(exc)[:500]
                await db.flush()
                await refresh_batch_and_event_status(db, event_id=event_id, batch_id=failed_asset.batch_id)
                db.add(
                    ActivityLog(
                        event_id=event_id,
                        actor_role="system",
                        action="media.processing_failed",
                        resource_type="media_asset",
                        resource_id=media_id,
                        metadata_json={"error": str(exc)[:250]},
                    )
                )
                await db.commit()
        finally:
            if tmp_download_path is not None:
                tmp_download_path.unlink(missing_ok=True)


async def process_media_batch(media_ids: list[str], event_id: str) -> None:
    """Process multiple media assets sequentially in background."""
    for mid in media_ids:
        await process_media_asset(mid, event_id)


async def recalc_user_storage_used(db: AsyncSession, user_id: str) -> int:
    """Recompute and persist user's total storage_used_bytes across non-deleted events."""
    total_bytes = (
        await db.execute(
            select(func.coalesce(func.sum(MediaAsset.file_size_bytes), 0))
            .join(Event, Event.id == MediaAsset.event_id)
            .where(Event.owner_user_id == user_id, Event.deleted_at.is_(None))
        )
    ).scalar_one()
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is not None:
        user.storage_used_bytes = int(total_bytes or 0)
    return int(total_bytes or 0)
