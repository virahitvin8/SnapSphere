"""Resumable chunked & direct media uploads, SHA-256 deduplication, and processing status."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Body,
    Depends,
    File,
    Form,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import ActorContext, get_current_actor, load_authorized_event
from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import Event, MediaAsset, UploadBatch, User, new_uuid, utc_now
from app.schemas import (
    CompleteChunkedUploadRequest,
    CreateUploadBatchRequest,
    InitChunkedUploadRequest,
    RetryProcessingRequest,
    batch_to_dto,
    media_to_dto,
)
from app.services.event_helpers import log_activity
from app.services.media_service import (
    ALLOWED_EVENT_MIMES,
    compute_sha256_bytes,
    detect_magic_mime_from_file,
    sanitize_filename,
    validate_event_media_magic,
)
from app.services.storage_service import (
    CloudflareR2Storage,
    SupabaseStorage,
    build_media_keys,
    get_local_storage,
)
from app.services.worker_service import (
    process_media_asset,
    process_media_batch,
    recalc_user_storage_used,
    refresh_batch_and_event_status,
)

router = APIRouter(tags=["uploads"])


async def _touch_member_last_used(actor: ActorContext) -> None:
    if actor.role == "photographer" and actor.member is not None:
        actor.member.last_used_at = utc_now()


async def _resolve_or_create_batch(
    db: AsyncSession,
    *,
    event: Event,
    actor: ActorContext,
    batch_id: str | None,
    label: str | None = None,
    source_type: str = "web_uppy",
) -> UploadBatch:
    if batch_id:
        batch = (
            await db.execute(
                select(UploadBatch).where(
                    UploadBatch.id == batch_id,
                    UploadBatch.event_id == event.id,
                )
            )
        ).scalar_one_or_none()
        if batch is None:
            raise SnapSphereError(
                status_code=status.HTTP_404_NOT_FOUND,
                code="RESOURCE_NOT_FOUND",
                message="Upload batch not found for this event.",
            )
        return batch

    batch = UploadBatch(
        id=new_uuid(),
        event_id=event.id,
        uploaded_by_user_id=actor.user_id,
        event_member_id=actor.member.id if actor.member else None,
        label=(label or "Camera upload batch").strip(),
        source_type=source_type if source_type in ("web_uppy", "folder_watcher", "direct_api") else "web_uppy",
        status="uploading",
    )
    db.add(batch)
    await db.flush()
    return batch


async def _check_host_quota(db: AsyncSession, owner_user_id: str, incoming_bytes: int) -> User:
    settings = get_settings()
    if incoming_bytes > settings.max_upload_file_bytes:
        raise SnapSphereError(
            status_code=status.HTTP_413_PAYLOAD_TOO_LARGE,
            code="PAYLOAD_TOO_LARGE",
            message=f"File exceeds maximum allowed size ({settings.max_upload_file_bytes} bytes).",
            details={"max_upload_file_bytes": settings.max_upload_file_bytes},
        )
    owner = (await db.execute(select(User).where(User.id == owner_user_id))).scalar_one_or_none()
    if owner is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message="Event owner account not found.",
        )
    if int(owner.storage_used_bytes) + incoming_bytes > int(owner.storage_quota_bytes):
        raise SnapSphereError(
            status_code=status.HTTP_413_PAYLOAD_TOO_LARGE,
            code="PAYLOAD_TOO_LARGE",
            message="Host storage quota exceeded.",
            details={
                "reason": "QUOTA_EXCEEDED",
                "storage_used_bytes": int(owner.storage_used_bytes),
                "storage_quota_bytes": int(owner.storage_quota_bytes),
            },
        )
    return owner


@router.post("/api/uploads/{event_id}/batch", status_code=status.HTTP_201_CREATED)
async def create_upload_batch(
    event_id: str,
    payload: CreateUploadBatchRequest,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Create a named upload batch for an event (host or assigned photographer)."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    await _touch_member_last_used(actor)

    batch = UploadBatch(
        id=new_uuid(),
        event_id=event.id,
        uploaded_by_user_id=actor.user_id,
        event_member_id=actor.member.id if actor.member else None,
        label=payload.label.strip(),
        source_type=payload.source_type,
        source_path_hint=payload.source_path_hint,
        status="created",
        total_files=payload.total_files,
        total_bytes=payload.total_bytes,
    )
    db.add(batch)
    await db.flush()
    if event.status in ("draft", "qr_ready", "awaiting_upload"):
        event.status = "uploading"

    await log_activity(
        db,
        action="upload.batch_created",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="upload_batch",
        resource_id=batch.id,
        metadata={"label": batch.label, "total_files": batch.total_files},
    )
    await db.commit()
    await db.refresh(batch)
    return {"batch": batch_to_dto(batch)}


@router.post("/api/uploads/{event_id}/init")
async def init_chunked_upload(
    event_id: str,
    payload: InitChunkedUploadRequest,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    """Initialize or resume a chunked upload, or deduplicate by event + SHA-256."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    await _touch_member_last_used(actor)

    if payload.mime_type.lower() not in ALLOWED_EVENT_MIMES:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Unsupported MIME type. Only image/jpeg, image/png, and video/mp4 are allowed.",
            details={"mime_type": payload.mime_type},
        )

    await _check_host_quota(db, event.owner_user_id, payload.file_size_bytes)
    storage = get_local_storage()

    existing = (
        await db.execute(
            select(MediaAsset).where(
                MediaAsset.event_id == event.id,
                MediaAsset.sha256_checksum == payload.sha256_checksum,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        if existing.processing_status in ("created", "uploading") and existing.upload_id:
            received = storage.list_received_chunks(existing.upload_id)
            existing.uploaded_chunks = len(received)
            await db.commit()
            return JSONResponse(
                status_code=status.HTTP_201_CREATED,
                content={
                    "upload_required": True,
                    "duplicate": False,
                    "resumed": True,
                    "upload_id": existing.upload_id,
                    "media_id": existing.id,
                    "received_chunks": received,
                    "media": media_to_dto(existing),
                },
            )
        if existing.processing_status != "failed":
            if payload.batch_id:
                batch = (
                    await db.execute(
                        select(UploadBatch).where(
                            UploadBatch.id == payload.batch_id,
                            UploadBatch.event_id == event.id,
                        )
                    )
                ).scalar_one_or_none()
                if batch is not None:
                    batch.duplicate_files = int(batch.duplicate_files) + 1
                    await db.commit()
            return JSONResponse(
                status_code=status.HTTP_200_OK,
                content={
                    "upload_required": False,
                    "duplicate": True,
                    "resumed": False,
                    "upload_id": None,
                    "media_id": existing.id,
                    "received_chunks": [],
                    "media": media_to_dto(existing),
                },
            )

        # Reset previously failed record for re-upload
        upload_id = f"upl_{uuid.uuid4().hex[:24]}"
        existing.upload_id = upload_id
        existing.uploaded_chunks = 0
        existing.total_chunks = payload.total_chunks
        existing.processing_status = "uploading"
        existing.processing_error = None
        existing.file_size_bytes = payload.file_size_bytes
        existing.original_filename = sanitize_filename(payload.original_filename)
        await db.commit()
        await db.refresh(existing)
        return JSONResponse(
            status_code=status.HTTP_201_CREATED,
            content={
                "upload_required": True,
                "duplicate": False,
                "resumed": False,
                "upload_id": upload_id,
                "media_id": existing.id,
                "received_chunks": [],
                "media": media_to_dto(existing),
            },
        )

    batch = await _resolve_or_create_batch(
        db,
        event=event,
        actor=actor,
        batch_id=payload.batch_id,
    )
    upload_id = f"upl_{uuid.uuid4().hex[:24]}"
    media_id = new_uuid()
    mime_lower = payload.mime_type.lower()
    media_type = "video" if mime_lower == "video/mp4" else "photo"
    orig_key, _, _ = build_media_keys(event.id, media_id, mime_lower)

    asset = MediaAsset(
        id=media_id,
        event_id=event.id,
        batch_id=batch.id,
        uploaded_by_member_id=actor.member.id if actor.member else None,
        media_type=media_type,
        original_filename=sanitize_filename(payload.original_filename),
        mime_type=mime_lower,
        file_size_bytes=payload.file_size_bytes,
        sha256_checksum=payload.sha256_checksum,
        storage_provider=event.storage_provider,
        original_storage_key=orig_key,
        upload_id=upload_id,
        uploaded_chunks=0,
        total_chunks=payload.total_chunks,
        processing_status="uploading",
    )
    db.add(asset)
    if event.status in ("draft", "qr_ready", "awaiting_upload"):
        event.status = "uploading"
    batch.status = "uploading"
    await db.commit()
    await db.refresh(asset)

    return JSONResponse(
        status_code=status.HTTP_201_CREATED,
        content={
            "upload_required": True,
            "duplicate": False,
            "resumed": False,
            "upload_id": upload_id,
            "media_id": asset.id,
            "received_chunks": [],
            "media": media_to_dto(asset),
        },
    )


@router.put("/api/uploads/{event_id}/chunk/{upload_id}")
async def upload_chunk(
    event_id: str,
    upload_id: str,
    request: Request,
    chunk_index: int = Query(..., ge=0),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Receive one chunk (raw binary or multipart field 'chunk') for an active upload."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    await _touch_member_last_used(actor)

    asset = (
        await db.execute(
            select(MediaAsset).where(
                MediaAsset.event_id == event.id,
                MediaAsset.upload_id == upload_id,
            )
        )
    ).scalar_one_or_none()
    if asset is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message="Chunk upload session not found.",
        )

    if asset.processing_status not in ("created", "uploading"):
        raise SnapSphereError(status_code=409, code="UPLOAD_CLOSED", message="Upload session is closed.")

    if chunk_index >= asset.total_chunks:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message=f"chunk_index {chunk_index} out of range (total_chunks={asset.total_chunks}).",
        )

    content_type = request.headers.get("content-type", "").lower()
    if "multipart/form-data" in content_type:
        form = await request.form()
        chunk_field = form.get("chunk")
        if chunk_field is None or not hasattr(chunk_field, "read"):
            raise SnapSphereError(
                status_code=status.HTTP_400_BAD_REQUEST,
                code="VALIDATION_ERROR",
                message="Multipart request must include a file field named 'chunk'.",
            )
        chunk_bytes = await chunk_field.read()
    else:
        chunk_bytes = await request.body()

    if not chunk_bytes:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="Chunk payload cannot be empty.",
        )

    settings = get_settings()
    if len(chunk_bytes) > min(settings.max_upload_file_bytes, asset.file_size_bytes):
        raise SnapSphereError(
            status_code=status.HTTP_413_PAYLOAD_TOO_LARGE,
            code="PAYLOAD_TOO_LARGE",
            message="Chunk exceeds maximum file size limit.",
        )

    storage = get_local_storage()
    storage.write_chunk(upload_id, chunk_index, chunk_bytes)
    received = storage.list_received_chunks(upload_id)
    asset.uploaded_chunks = len(received)
    await db.commit()

    return {
        "upload_id": upload_id,
        "media_id": asset.id,
        "chunk_index": chunk_index,
        "uploaded_chunks": len(received),
        "total_chunks": int(asset.total_chunks),
        "bytes_received": len(chunk_bytes),
    }


@router.post("/api/uploads/{event_id}/complete/{upload_id}")
async def complete_chunked_upload(
    event_id: str,
    upload_id: str,
    background_tasks: BackgroundTasks,
    payload: CompleteChunkedUploadRequest | None = Body(default=None),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Assemble chunks, verify SHA-256 and magic bytes, persist original, and enqueue CV job."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    await _touch_member_last_used(actor)

    asset = (
        await db.execute(
            select(MediaAsset).where(
                MediaAsset.event_id == event.id,
                MediaAsset.upload_id == upload_id,
            )
        )
    ).scalar_one_or_none()
    if asset is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message="Upload session not found.",
        )

    # A lost completion response can cause a retry after the parts are gone.
    if asset.processing_status not in ("created", "uploading"):
        if asset.processing_status == "failed":
            raise SnapSphereError(status_code=409, code="UPLOAD_CLOSED", message="Reinitialize failed upload.")
        if payload and payload.sha256_checksum and payload.sha256_checksum.strip().lower() != asset.sha256_checksum.lower():
            raise SnapSphereError(status_code=400, code="CHECKSUM_MISMATCH", message="Checksum differs from upload.")
        return {"media": media_to_dto(asset)}

    storage = get_local_storage()
    actual_size, actual_sha256, dest_path = storage.assemble_chunks(
        upload_id,
        asset.total_chunks,
        asset.original_storage_key,
    )

    expected_sha256 = asset.sha256_checksum.lower()
    if payload and payload.sha256_checksum:
        if payload.sha256_checksum.strip().lower() != expected_sha256:
            storage.delete_key(asset.original_storage_key)
            asset.processing_status = "failed"
            asset.processing_error = "SHA-256 checksum mismatch against initialized upload."
            await db.commit()
            raise SnapSphereError(
                status_code=status.HTTP_400_BAD_REQUEST,
                code="CHECKSUM_MISMATCH",
                message="Provided completion SHA-256 checksum does not match upload session.",
            )

    if actual_size != asset.file_size_bytes:
        storage.delete_key(asset.original_storage_key)
        asset.processing_status = "failed"
        asset.processing_error = "Assembled size differs from initialized upload."
        await db.commit()
        raise SnapSphereError(status_code=400, code="SIZE_MISMATCH", message=asset.processing_error)

    if actual_sha256 != expected_sha256:
        storage.delete_key(asset.original_storage_key)
        asset.processing_status = "failed"
        asset.processing_error = "Assembled file SHA-256 checksum mismatch."
        await db.commit()
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="CHECKSUM_MISMATCH",
            message="Uploaded file SHA-256 verification failed.",
            details={"expected": expected_sha256, "actual": actual_sha256},
        )

    with dest_path.open("rb") as fh:
        header = fh.read(64)
    try:
        detected_mime = validate_event_media_magic(header, asset.mime_type)
    except SnapSphereError:
        storage.delete_key(asset.original_storage_key)
        asset.processing_status = "failed"
        asset.processing_error = "Invalid file magic bytes."
        await db.commit()
        raise

    if asset.storage_provider == "r2":
        r2 = CloudflareR2Storage()
        r2.ensure_configured()
        await r2.put_bytes(asset.original_storage_key, dest_path.read_bytes(), content_type=detected_mime)
    elif asset.storage_provider == "supabase":
        supa = SupabaseStorage()
        supa.ensure_configured()
        await supa.put_bytes(asset.original_storage_key, dest_path.read_bytes(), content_type=detected_mime)

    asset.mime_type = detected_mime
    asset.media_type = "video" if detected_mime == "video/mp4" else "photo"
    asset.file_size_bytes = actual_size
    asset.processing_status = "verified"
    asset.processing_error = None
    await db.flush()

    await recalc_user_storage_used(db, event.owner_user_id)
    await refresh_batch_and_event_status(db, event_id=event.id, batch_id=asset.batch_id)
    await log_activity(
        db,
        action="media.uploaded",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="media_asset",
        resource_id=asset.id,
        metadata={"filename": asset.original_filename, "bytes": actual_size},
    )
    await db.commit()
    await db.refresh(asset)

    background_tasks.add_task(process_media_asset, asset.id, event.id)
    return {"media": media_to_dto(asset)}


@router.post("/api/uploads/{event_id}/direct")
async def direct_upload(
    event_id: str,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    batch_id: str | None = Form(default=None),
    label: str | None = Form(default=None),
    source_type: str = Form(default="web_uppy"),
    sha256_checksum: str | None = Form(default=None),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    """Direct single-request multipart upload preserving original quality and deduplicating by SHA-256."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    await _touch_member_last_used(actor)

    raw_bytes = await file.read()
    if not raw_bytes:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="Uploaded file is empty.",
        )

    await _check_host_quota(db, event.owner_user_id, len(raw_bytes))
    detected_mime = validate_event_media_magic(raw_bytes[:64])

    computed_sha256 = compute_sha256_bytes(raw_bytes)
    if sha256_checksum and sha256_checksum.strip().lower() != computed_sha256:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="CHECKSUM_MISMATCH",
            message="Uploaded file SHA-256 checksum does not match supplied checksum.",
        )

    existing = (
        await db.execute(
            select(MediaAsset).where(
                MediaAsset.event_id == event.id,
                MediaAsset.sha256_checksum == computed_sha256,
            )
        )
    ).scalar_one_or_none()

    if existing is not None and existing.processing_status not in ("created", "uploading", "failed"):
        resolved_batch_id = existing.batch_id
        if batch_id:
            batch = (
                await db.execute(
                    select(UploadBatch).where(
                        UploadBatch.id == batch_id,
                        UploadBatch.event_id == event.id,
                    )
                )
            ).scalar_one_or_none()
            if batch is not None:
                batch.duplicate_files = int(batch.duplicate_files) + 1
                resolved_batch_id = batch.id
                await db.commit()
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content={
                "duplicate": True,
                "batch_id": resolved_batch_id or "",
                "media": media_to_dto(existing),
            },
        )

    batch = await _resolve_or_create_batch(
        db,
        event=event,
        actor=actor,
        batch_id=batch_id,
        label=label,
        source_type=source_type,
    )

    media_id = existing.id if existing is not None else new_uuid()
    orig_key, _, _ = build_media_keys(event.id, media_id, detected_mime)
    storage = get_local_storage()
    storage.write_bytes(orig_key, raw_bytes)

    if event.storage_provider == "r2":
        r2 = CloudflareR2Storage()
        r2.ensure_configured()
        await r2.put_bytes(orig_key, raw_bytes, content_type=detected_mime)
    elif event.storage_provider == "supabase":
        supa = SupabaseStorage()
        supa.ensure_configured()
        await supa.put_bytes(orig_key, raw_bytes, content_type=detected_mime)

    media_type = "video" if detected_mime == "video/mp4" else "photo"
    clean_name = sanitize_filename(file.filename or f"upload{'.mp4' if media_type == 'video' else '.jpg'}")

    if existing is not None:
        asset = existing
        asset.batch_id = batch.id
        asset.original_filename = clean_name
        asset.mime_type = detected_mime
        asset.media_type = media_type
        asset.file_size_bytes = len(raw_bytes)
        asset.storage_provider = event.storage_provider
        asset.original_storage_key = orig_key
        asset.processing_status = "verified"
        asset.processing_error = None
    else:
        asset = MediaAsset(
            id=media_id,
            event_id=event.id,
            batch_id=batch.id,
            uploaded_by_member_id=actor.member.id if actor.member else None,
            media_type=media_type,
            original_filename=clean_name,
            mime_type=detected_mime,
            file_size_bytes=len(raw_bytes),
            sha256_checksum=computed_sha256,
            storage_provider=event.storage_provider,
            original_storage_key=orig_key,
            total_chunks=1,
            uploaded_chunks=1,
            processing_status="verified",
        )
        db.add(asset)

    batch.total_files = max(int(batch.total_files), int(batch.uploaded_files) + 1)
    batch.total_bytes = int(batch.total_bytes) + len(raw_bytes)
    await db.flush()

    await recalc_user_storage_used(db, event.owner_user_id)
    await refresh_batch_and_event_status(db, event_id=event.id, batch_id=batch.id)
    await log_activity(
        db,
        action="media.uploaded",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="media_asset",
        resource_id=asset.id,
        metadata={"filename": clean_name, "bytes": len(raw_bytes), "source": "direct"},
    )
    await db.commit()
    await db.refresh(asset)

    background_tasks.add_task(process_media_asset, asset.id, event.id)
    return JSONResponse(
        status_code=status.HTTP_201_CREATED,
        content={
            "duplicate": False,
            "batch_id": batch.id,
            "media": media_to_dto(asset),
        },
    )


@router.get("/api/events/{event_id}/processing")
async def get_event_processing_status(
    event_id: str,
    batch_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return live media processing pipeline counts, upload batches, and asset statuses."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)

    status_rows = (
        await db.execute(
            select(
                MediaAsset.processing_status,
                func.count(MediaAsset.id),
                func.coalesce(func.sum(MediaAsset.face_count), 0),
            )
            .where(MediaAsset.event_id == event.id)
            .group_by(MediaAsset.processing_status)
        )
    ).all()

    by_status = {st: int(cnt or 0) for st, cnt, _faces in status_rows}
    faces_total = sum(int(faces or 0) for _st, _cnt, faces in status_rows)
    duplicates_skipped = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(UploadBatch.duplicate_files), 0)).where(
                    UploadBatch.event_id == event.id
                )
            )
        ).scalar_one()
        or 0
    )

    counts = {
        "total": sum(by_status.values()),
        "created": by_status.get("created", 0),
        "uploading": by_status.get("uploading", 0),
        "uploaded": by_status.get("uploaded", 0),
        "verified": by_status.get("verified", 0),
        "deduplicated": by_status.get("deduplicated", 0),
        "preview_generated": by_status.get("preview_generated", 0),
        "face_indexing": by_status.get("face_indexing", 0),
        "ready": by_status.get("ready", 0),
        "retry_wait": by_status.get("retry_wait", 0),
        "failed": by_status.get("failed", 0),
        "duplicates_skipped": duplicates_skipped,
        "faces_detected_total": faces_total,
    }

    batches = (
        await db.execute(
            select(UploadBatch)
            .where(UploadBatch.event_id == event.id)
            .order_by(UploadBatch.created_at.desc())
        )
    ).scalars().all()

    asset_where = [MediaAsset.event_id == event.id]
    if batch_id:
        asset_where.append(MediaAsset.batch_id == batch_id)
    if status_filter:
        asset_where.append(MediaAsset.processing_status == status_filter)

    assets = (
        await db.execute(
            select(MediaAsset)
            .where(*asset_where)
            .order_by(MediaAsset.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars().all()

    return {
        "event_id": event.id,
        "counts": counts,
        "batches": [batch_to_dto(b) for b in batches],
        "assets": [media_to_dto(a) for a in assets],
    }


@router.post("/api/events/{event_id}/processing/retry")
async def retry_failed_processing(
    event_id: str,
    background_tasks: BackgroundTasks,
    payload: RetryProcessingRequest | None = Body(default=None),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Requeue failed or retry_wait media assets for idempotent reprocessing."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)

    where_clauses = [
        MediaAsset.event_id == event.id,
        MediaAsset.processing_status.in_(("failed", "retry_wait")),
    ]
    if payload and payload.media_ids:
        where_clauses.append(MediaAsset.id.in_(payload.media_ids))
    if payload and payload.batch_id:
        where_clauses.append(MediaAsset.batch_id == payload.batch_id)

    assets = (await db.execute(select(MediaAsset).where(*where_clauses))).scalars().all()
    requeued_ids: list[str] = []
    batch_ids: set[str] = set()
    for asset in assets:
        asset.processing_status = "verified"
        asset.processing_error = None
        asset.retry_count = int(asset.retry_count) + 1
        requeued_ids.append(asset.id)
        if asset.batch_id:
            batch_ids.add(asset.batch_id)

    for bid in batch_ids:
        await refresh_batch_and_event_status(db, event_id=event.id, batch_id=bid)
    if not batch_ids and requeued_ids:
        await refresh_batch_and_event_status(db, event_id=event.id)

    await db.commit()

    if requeued_ids:
        background_tasks.add_task(process_media_batch, requeued_ids, event.id)

    return {
        "event_id": event.id,
        "requeued_count": len(requeued_ids),
        "requeued_media_ids": requeued_ids,
    }
