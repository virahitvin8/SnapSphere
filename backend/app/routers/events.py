"""Event CRUD, QR rotation, activity audit logs, and printable banner PDF export."""

from __future__ import annotations

from datetime import timedelta
import csv
import io
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    ActorContext,
    generate_event_slug,
    get_current_actor,
    hash_secret,
    load_authorized_event,
    require_host_or_admin,
)
from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import (
    ActivityLog,
    Download,
    Event,
    EventMember,
    FaceOccurrence,
    MediaAsset,
    SearchSession,
    UploadBatch,
    format_utc_iso,
    new_uuid,
    utc_now,
)
from app.schemas import (
    VALID_PAPER_SIZES,
    CreateEventRequest,
    UpdateEventRequest,
    activity_to_dto,
    batch_to_dto,
    build_guest_url,
    default_banner_config,
    default_guest_page_config,
    event_to_summary_dto,
)
from app.services.banner_pdf_service import generate_banner_pdf, generate_qr_svg
from app.services.event_helpers import get_event_stats, get_events_stats_map, log_activity
from app.services.storage_service import (
    CloudflareR2Storage,
    SupabaseStorage,
    get_local_storage,
)
from app.services.worker_service import recalc_user_storage_used

router = APIRouter(prefix="/api/events", tags=["events"])


async def _allocate_unique_slug(db: AsyncSession) -> str:
    for _ in range(10):
        candidate = generate_event_slug()
        exists = (await db.execute(select(Event.id).where(Event.slug == candidate))).scalar_one_or_none()
        if exists is None:
            return candidate
    return new_uuid().replace("-", "")[:16]


@router.get("")
async def list_events(
    status_filter: str | None = Query(default=None, alias="status"),
    event_state: str | None = Query(default=None),
    publish_state: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """List events owned by the host, assigned to the photographer, or all for admin."""
    base_where = [Event.deleted_at.is_(None)]
    if actor.role == "host":
        base_where.append(Event.owner_user_id == actor.user_id)
    elif actor.role == "photographer":
        base_where.append(Event.id == actor.scoped_event_id)

    if status_filter:
        base_where.append(Event.status == status_filter)
    if event_state:
        base_where.append(Event.event_state == event_state)
    if publish_state:
        base_where.append(Event.publish_state == publish_state)

    total = int(
        (await db.execute(select(func.count(Event.id)).where(*base_where))).scalar_one() or 0
    )
    events = (
        await db.execute(
            select(Event)
            .where(*base_where)
            .order_by(Event.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars().all()

    stats_map = await get_events_stats_map(db, [ev.id for ev in events])
    return {
        "events": [event_to_summary_dto(ev, stats_map[ev.id]) for ev in events],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_event(
    payload: CreateEventRequest,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Create a new SnapSphere event with QR slug, banner design, and privacy controls."""
    if "storage_provider" not in payload.model_fields_set:
        payload.storage_provider = get_settings().storage_provider_default
    if payload.storage_provider == "r2":
        CloudflareR2Storage().ensure_configured()
    elif payload.storage_provider == "supabase":
        SupabaseStorage().ensure_configured()

    slug = await _allocate_unique_slug(db)
    now = utc_now()
    banner_cfg = default_banner_config(
        payload.custom_function_label or payload.function_type,
        payload.banner_config_json,
    )
    guest_page_cfg = default_guest_page_config(payload.guest_page_config_json)
    effective_public_link = (
        False if payload.publish_state == "deactivated" else payload.public_link_enabled
    )

    event = Event(
        id=new_uuid(),
        owner_user_id=actor.user_id or "",
        slug=slug,
        title=payload.title.strip(),
        function_type=payload.function_type.strip(),
        custom_function_label=payload.custom_function_label.strip() if payload.custom_function_label else None,
        host_name=payload.host_name.strip(),
        event_date=payload.event_date,
        venue=payload.venue,
        welcome_line=payload.welcome_line,
        status="qr_ready",
        event_state=payload.event_state,
        publish_state=payload.publish_state,
        cross_event_archive_enabled=payload.cross_event_archive_enabled,
        banner_config_json=banner_cfg,
        guest_page_config_json=guest_page_cfg,
        public_link_enabled=effective_public_link,
        face_search_enabled=payload.face_search_enabled,
        gallery_browse_enabled=payload.gallery_browse_enabled,
        strict_face_isolation=payload.strict_face_isolation,
        pin_hash=hash_secret(payload.pin) if payload.pin else None,
        storage_provider=payload.storage_provider,
        retention_days=payload.retention_days,
        expires_at=now + timedelta(days=payload.retention_days),
        qr_version=1,
    )
    db.add(event)
    await db.flush()

    await log_activity(
        db,
        action="event.created",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={"title": event.title, "function_type": event.function_type},
    )
    await db.commit()
    await db.refresh(event)

    stats = await get_event_stats(db, event.id)
    summary = event_to_summary_dto(event, stats)
    summary["qr_svg"] = generate_qr_svg(summary["guest_url"])
    return {"event": summary}


@router.get("/{event_id}")
async def get_event(
    event_id: str,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Retrieve event details including SVG QR asset."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    stats = await get_event_stats(db, event.id)
    detail = event_to_summary_dto(event, stats)
    detail["qr_svg"] = generate_qr_svg(detail["guest_url"])
    return {"event": detail}


@router.patch("/{event_id}")
async def update_event(
    event_id: str,
    payload: UpdateEventRequest,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Partially update event settings, banner config, access policy, or PIN."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)

    if payload.storage_provider == "r2":
        CloudflareR2Storage().ensure_configured()
    elif payload.storage_provider == "supabase":
        SupabaseStorage().ensure_configured()

    simple_fields = (
        "title",
        "function_type",
        "custom_function_label",
        "host_name",
        "event_date",
        "venue",
        "welcome_line",
        "status",
        "event_state",
        "publish_state",
        "cross_event_archive_enabled",
        "public_link_enabled",
        "face_search_enabled",
        "gallery_browse_enabled",
        "strict_face_isolation",
        "storage_provider",
        "drive_folder_id",
    )
    for field in simple_fields:
        if field in payload.model_fields_set:
            val = getattr(payload, field)
            if isinstance(val, str):
                val = val.strip()
            if field == "drive_folder_id" and val != event.drive_folder_id:
                from sqlalchemy import update

                await db.execute(update(MediaAsset).where(MediaAsset.event_id == event.id).values(drive_file_id=None))
            setattr(event, field, val)

    if "publish_state" in payload.model_fields_set and "public_link_enabled" not in payload.model_fields_set:
        if payload.publish_state == "deactivated":
            event.public_link_enabled = False
        elif payload.publish_state == "published":
            event.public_link_enabled = True

    if "banner_config_json" in payload.model_fields_set and payload.banner_config_json is not None:
        merged = dict(event.banner_config_json or {})
        merged.update(payload.banner_config_json)
        if "palette" in payload.banner_config_json and isinstance(payload.banner_config_json["palette"], dict):
            existing_pal = dict((event.banner_config_json or {}).get("palette") or {})
            existing_pal.update(payload.banner_config_json["palette"])
            merged["palette"] = existing_pal
        event.banner_config_json = default_banner_config(
            event.custom_function_label or event.function_type,
            merged,
        )

    if "guest_page_config_json" in payload.model_fields_set and payload.guest_page_config_json is not None:
        merged_guest = dict(event.guest_page_config_json or {})
        merged_guest.update(payload.guest_page_config_json)
        event.guest_page_config_json = default_guest_page_config(merged_guest)

    if "pin" in payload.model_fields_set:
        if payload.pin is None or payload.pin == "":
            event.pin_hash = None
        else:
            event.pin_hash = hash_secret(payload.pin)

    if "retention_days" in payload.model_fields_set and payload.retention_days is not None:
        event.retention_days = payload.retention_days
        event.expires_at = event.created_at + timedelta(days=payload.retention_days)

    await log_activity(
        db,
        action="event.updated",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={"updated_fields": sorted(payload.model_fields_set)},
    )
    await db.commit()
    await db.refresh(event)

    stats = await get_event_stats(db, event.id)
    detail = event_to_summary_dto(event, stats)
    detail["qr_svg"] = generate_qr_svg(detail["guest_url"])
    return {"event": detail}


@router.delete("/{event_id}")
async def delete_event(
    event_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Purge all event media, face descriptors, search sessions, invites, and close event."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)

    media_rows = (
        await db.execute(select(MediaAsset).where(MediaAsset.event_id == event.id))
    ).scalars().all()
    purged_media_count = len(media_rows)
    purged_faces_count = int(
        (
            await db.execute(
                select(func.count(FaceOccurrence.id)).where(FaceOccurrence.event_id == event.id)
            )
        ).scalar_one()
        or 0
    )
    purged_search_sessions_count = int(
        (
            await db.execute(
                select(func.count(SearchSession.id)).where(SearchSession.event_id == event.id)
            )
        ).scalar_one()
        or 0
    )

    # Best-effort external R2 / Supabase Storage deletion
    r2 = CloudflareR2Storage()
    supa = SupabaseStorage()
    for asset in media_rows:
        if asset.storage_provider == "r2" and r2.is_configured():
            for key in (asset.original_storage_key, asset.thumbnail_storage_key, asset.preview_storage_key):
                if key:
                    try:
                        await r2.delete_object(key)
                    except Exception:
                        pass
        elif asset.storage_provider == "supabase" and supa.is_configured():
            for key in (asset.original_storage_key, asset.thumbnail_storage_key, asset.preview_storage_key):
                if key:
                    try:
                        await supa.delete_object(key)
                    except Exception:
                        pass

    # Delete local files inside private storage
    storage = get_local_storage()
    for asset in media_rows:
        storage.cleanup_chunks(asset.upload_id)
    storage.delete_event_directory(event.id)

    await db.execute(delete(FaceOccurrence).where(FaceOccurrence.event_id == event.id))
    await db.execute(delete(Download).where(Download.event_id == event.id))
    await db.execute(delete(SearchSession).where(SearchSession.event_id == event.id))
    await db.execute(delete(MediaAsset).where(MediaAsset.event_id == event.id))
    await db.execute(delete(UploadBatch).where(UploadBatch.event_id == event.id))
    await db.execute(delete(EventMember).where(EventMember.event_id == event.id))

    event.deleted_at = utc_now()
    event.status = "archived"
    event.publish_state = "deactivated"
    event.public_link_enabled = False
    event.face_search_enabled = False
    event.gallery_browse_enabled = False

    await db.flush()
    await recalc_user_storage_used(db, event.owner_user_id)

    await log_activity(
        db,
        action="event.deleted",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={
            "purged_media_count": purged_media_count,
            "purged_faces_count": purged_faces_count,
            "purged_search_sessions_count": purged_search_sessions_count,
        },
    )
    await db.commit()

    return {
        "deleted": True,
        "event_id": event.id,
        "purged_media_count": purged_media_count,
        "purged_faces_count": purged_faces_count,
        "purged_search_sessions_count": purged_search_sessions_count,
    }


@router.post("/{event_id}/rotate-qr")
async def rotate_qr(
    event_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Rotate the public event slug, invalidating the old QR route immediately."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    old_slug = event.slug
    new_slug = await _allocate_unique_slug(db)
    now = utc_now()

    event.slug = new_slug
    event.qr_version = int(event.qr_version) + 1
    event.qr_rotated_at = now

    await log_activity(
        db,
        action="event.qr_rotated",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={"previous_slug": old_slug, "qr_version": event.qr_version},
    )
    await db.commit()
    await db.refresh(event)

    guest_url = build_guest_url(event.slug)
    return {
        "event_id": event.id,
        "slug": event.slug,
        "qr_version": int(event.qr_version),
        "qr_rotated_at": format_utc_iso(event.qr_rotated_at),
        "guest_url": guest_url,
        "qr_svg": generate_qr_svg(guest_url),
    }


@router.get("/{event_id}/activity")
async def get_event_activity(
    event_id: str,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Fetch paginated audit activity logs for an owned event."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    total = int(
        (
            await db.execute(
                select(func.count(ActivityLog.id)).where(ActivityLog.event_id == event.id)
            )
        ).scalar_one()
        or 0
    )
    logs = (
        await db.execute(
            select(ActivityLog)
            .where(ActivityLog.event_id == event.id)
            .order_by(ActivityLog.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars().all()
    return {
        "event_id": event.id,
        "activities": [activity_to_dto(entry) for entry in logs],
        "total": total,
    }


@router.get("/{event_id}/banner/pdf")
async def export_banner_pdf(
    event_id: str,
    paper_size: str | None = Query(default=None),
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Export print-ready vector PDF banner with quiet-zone QR code."""
    if paper_size is not None and paper_size not in VALID_PAPER_SIZES:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message=f"Unsupported paper_size '{paper_size}'. Allowed: {', '.join(VALID_PAPER_SIZES)}.",
        )

    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    guest_url = build_guest_url(event.slug)
    pdf_bytes = generate_banner_pdf(event, guest_url, paper_size_override=paper_size)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="snapsphere-banner-{event.slug}.pdf"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/{event_id}/publish")
async def publish_event(
    event_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Publish an event QR & guest page without altering event_date or event_state."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    stats = await get_event_stats(db, event.id)

    event.publish_state = "published"
    event.public_link_enabled = True
    if event.status == "draft":
        event.status = "ready" if (stats["ready_photos"] + stats["ready_videos"]) > 0 else "qr_ready"

    await log_activity(
        db,
        action="event.published",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={"event_state": event.event_state, "publish_state": event.publish_state},
    )
    await db.commit()
    await db.refresh(event)

    stats = await get_event_stats(db, event.id)
    detail = event_to_summary_dto(event, stats)
    detail["qr_svg"] = generate_qr_svg(detail["guest_url"])
    return {"event": detail}


@router.post("/{event_id}/deactivate")
async def deactivate_event(
    event_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Deactivate guest QR & public access for an event while preserving media & metadata."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    event.publish_state = "deactivated"
    event.public_link_enabled = False

    await log_activity(
        db,
        action="event.deactivated",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={"event_state": event.event_state, "publish_state": event.publish_state},
    )
    await db.commit()
    await db.refresh(event)

    stats = await get_event_stats(db, event.id)
    detail = event_to_summary_dto(event, stats)
    detail["qr_svg"] = generate_qr_svg(detail["guest_url"])
    return {"event": detail}


@router.get("/{event_id}/import-report")
async def get_event_import_report(
    event_id: str,
    report_format: str = Query(default="json", alias="format"),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
) -> object:
    """Return import/upload batch verification summary as JSON or downloadable CSV."""
    fmt = report_format.strip().lower()
    if fmt not in ("json", "csv"):
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="Unsupported format. Use 'json' or 'csv'.",
        )

    event = await load_authorized_event(event_id, actor, db, allow_photographer=True)
    stats = await get_event_stats(db, event.id)
    batches = (
        await db.execute(
            select(UploadBatch)
            .where(UploadBatch.event_id == event.id)
            .order_by(UploadBatch.created_at.desc())
        )
    ).scalars().all()

    duplicates_skipped = sum(int(b.duplicate_files or 0) for b in batches)
    failed_files = int(stats["failed_assets"])
    accepted_media = max(0, int(stats["total_assets"]) - failed_files)
    total_files_attempted = max(
        sum(int(b.total_files or 0) for b in batches),
        int(stats["total_assets"]) + duplicates_skipped,
    )
    qr_url = build_guest_url(event.slug)

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "event_id",
                "title",
                "event_state",
                "publish_state",
                "qr_url",
                "batch_id",
                "batch_label",
                "source_type",
                "batch_status",
                "total_files",
                "uploaded_files",
                "verified_files",
                "indexed_files",
                "duplicate_files",
                "failed_files",
                "total_bytes",
                "created_at",
                "completed_at",
            ]
        )
        if batches:
            for b in batches:
                writer.writerow(
                    [
                        event.id,
                        event.title,
                        event.event_state,
                        event.publish_state,
                        qr_url,
                        b.id,
                        b.label,
                        b.source_type,
                        b.status,
                        int(b.total_files),
                        int(b.uploaded_files),
                        int(b.verified_files),
                        int(b.indexed_files),
                        int(b.duplicate_files),
                        int(b.failed_files),
                        int(b.total_bytes),
                        format_utc_iso(b.created_at) or "",
                        format_utc_iso(b.completed_at) or "",
                    ]
                )
        else:
            writer.writerow(
                [
                    event.id,
                    event.title,
                    event.event_state,
                    event.publish_state,
                    qr_url,
                    "",
                    "No batches",
                    "",
                    "",
                    total_files_attempted,
                    accepted_media,
                    accepted_media,
                    int(stats["ready_photos"] + stats["ready_videos"]),
                    duplicates_skipped,
                    failed_files,
                    int(stats["storage_used_bytes"]),
                    format_utc_iso(event.created_at) or "",
                    "",
                ]
            )
        return Response(
            content=buf.getvalue().encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="snapsphere-import-report-{event.slug}.csv"',
                "Cache-Control": "no-store",
            },
        )

    return {
        "event_id": event.id,
        "title": event.title,
        "event_state": event.event_state or "live",
        "publish_state": event.publish_state or "published",
        "qr_url": qr_url,
        "total_batches": len(batches),
        "total_files_attempted": total_files_attempted,
        "accepted_media": accepted_media,
        "duplicates_skipped": duplicates_skipped,
        "failed_files": failed_files,
        "faces_indexed": int(stats["faces_indexed"]),
        "storage_used_bytes": int(stats["storage_used_bytes"]),
        "batches": [batch_to_dto(b) for b in batches],
    }
