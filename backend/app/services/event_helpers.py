"""Shared DB query helpers for event stats, activity logging, and demo seeding."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import generate_event_slug
from app.config import get_settings
from app.models import (
    ActivityLog,
    Download,
    Event,
    FaceOccurrence,
    MediaAsset,
    SearchSession,
    UploadBatch,
    User,
    new_uuid,
    utc_now,
)
from app.schemas import default_banner_config, default_guest_page_config, event_stats_dict
from app.services.media_service import compute_sha256_bytes
from app.services.storage_service import build_media_keys, get_local_storage
from app.services.worker_service import recalc_user_storage_used


async def log_activity(
    db: AsyncSession,
    *,
    action: str,
    actor_role: str,
    event_id: str | None = None,
    actor_user_id: str | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    """Append an audit entry to activity_logs."""
    db.add(
        ActivityLog(
            event_id=event_id,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            metadata_json=metadata or {},
        )
    )


async def get_event_stats(db: AsyncSession, event_id: str) -> dict[str, Any]:
    """Compute canonical EventStatsDTO dictionary for a single event."""
    media_rows = (
        await db.execute(
            select(
                MediaAsset.media_type,
                MediaAsset.processing_status,
                func.count(MediaAsset.id),
                func.coalesce(func.sum(MediaAsset.file_size_bytes), 0),
                func.coalesce(func.sum(MediaAsset.face_count), 0),
            )
            .where(MediaAsset.event_id == event_id)
            .group_by(MediaAsset.media_type, MediaAsset.processing_status)
        )
    ).all()

    total_assets = 0
    ready_photos = 0
    ready_videos = 0
    processing_assets = 0
    failed_assets = 0
    faces_indexed = 0
    storage_used_bytes = 0

    for media_type, proc_status, cnt, bytes_sum, faces_sum in media_rows:
        c = int(cnt or 0)
        total_assets += c
        storage_used_bytes += int(bytes_sum or 0)
        if proc_status == "ready":
            faces_indexed += int(faces_sum or 0)
            if media_type == "photo":
                ready_photos += c
            elif media_type == "video":
                ready_videos += c
        elif proc_status == "failed":
            failed_assets += c
        else:
            processing_assets += c

    occ_count = int(
        (
            await db.execute(
                select(func.count(FaceOccurrence.id)).where(FaceOccurrence.event_id == event_id)
            )
        ).scalar_one()
        or 0
    )
    if occ_count > faces_indexed:
        faces_indexed = occ_count

    search_count = int(
        (
            await db.execute(
                select(func.count(SearchSession.id)).where(
                    SearchSession.event_id == event_id,
                    SearchSession.deleted_at.is_(None),
                )
            )
        ).scalar_one()
        or 0
    )
    downloads_count = int(
        (
            await db.execute(
                select(func.count(Download.id)).where(Download.event_id == event_id)
            )
        ).scalar_one()
        or 0
    )

    return event_stats_dict(
        total_assets=total_assets,
        ready_photos=ready_photos,
        ready_videos=ready_videos,
        processing_assets=processing_assets,
        failed_assets=failed_assets,
        faces_indexed=faces_indexed,
        search_sessions_count=search_count,
        downloads_count=downloads_count,
        storage_used_bytes=storage_used_bytes,
    )


async def get_events_stats_map(db: AsyncSession, event_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Compute EventStatsDTO dictionaries for a list of event IDs."""
    return {eid: await get_event_stats(db, eid) for eid in event_ids}


def _find_demo_gallery_files() -> list[Path]:
    settings = get_settings()
    for candidate_dir in settings.demo_assets_dirs:
        if candidate_dir.is_dir():
            files = [candidate_dir / f"gallery-0{i}.jpg" for i in range(1, 7)]
            existing = [p for p in files if p.is_file()]
            if existing:
                return existing
    return []


async def _seed_demo_event_with_files(
    db: AsyncSession,
    *,
    owner: User,
    title: str,
    function_type: str,
    host_name: str,
    event_date: str,
    venue: str,
    welcome_line: str,
    event_state: str,
    batch_label: str,
    demo_files: list[Path],
) -> tuple[Event, list[str]]:
    now = utc_now()
    retention_days = 30
    ev = Event(
        id=new_uuid(),
        owner_user_id=owner.id,
        slug=generate_event_slug(),
        title=title,
        function_type=function_type,
        custom_function_label=None,
        host_name=host_name,
        event_date=event_date,
        venue=venue,
        welcome_line=welcome_line,
        status="processing" if demo_files else "qr_ready",
        event_state=event_state,
        publish_state="published",
        cross_event_archive_enabled=True,
        banner_config_json=default_banner_config(
            function_type,
            {
                "template": "royal_purple_gold",
                "event_label": function_type,
                "instruction": "Scan here, get your photos",
                "tagline": "Capture · Cherish · Relive",
                "font_style": "script",
                "show_short_url": True,
                "kicker": "Together with their families",
            },
        ),
        guest_page_config_json=default_guest_page_config(),
        public_link_enabled=True,
        face_search_enabled=True,
        gallery_browse_enabled=False,
        strict_face_isolation=True,
        pin_hash=None,
        storage_provider="local",
        retention_days=retention_days,
        expires_at=now + timedelta(days=retention_days),
        qr_version=1,
    )
    db.add(ev)
    await db.flush()

    media_ids_to_index: list[str] = []
    if demo_files:
        storage = get_local_storage()
        total_bytes = sum(p.stat().st_size for p in demo_files)
        batch = UploadBatch(
            id=new_uuid(),
            event_id=ev.id,
            uploaded_by_user_id=owner.id,
            label=batch_label,
            source_type="direct_api",
            source_path_hint="SnapSphere_Prototype/assets",
            status="processing",
            total_files=len(demo_files),
            uploaded_files=len(demo_files),
            verified_files=len(demo_files),
            total_bytes=total_bytes,
        )
        db.add(batch)
        await db.flush()

        for file_path in demo_files:
            raw = file_path.read_bytes()
            checksum = compute_sha256_bytes(raw)
            media_id = new_uuid()
            orig_key, _, _ = build_media_keys(ev.id, media_id, "image/jpeg")
            storage.write_bytes(orig_key, raw)

            db.add(
                MediaAsset(
                    id=media_id,
                    event_id=ev.id,
                    batch_id=batch.id,
                    media_type="photo",
                    original_filename=file_path.name,
                    mime_type="image/jpeg",
                    file_size_bytes=len(raw),
                    sha256_checksum=checksum,
                    storage_provider="local",
                    original_storage_key=orig_key,
                    processing_status="verified",
                )
            )
            media_ids_to_index.append(media_id)

    await log_activity(
        db,
        action="event.demo_seeded",
        actor_role="system",
        event_id=ev.id,
        actor_user_id=owner.id,
        resource_type="event",
        resource_id=ev.id,
        metadata={"event_state": event_state, "seeded_photos": len(media_ids_to_index)},
    )
    return ev, media_ids_to_index


async def get_or_create_demo_host_and_seed(
    db: AsyncSession,
) -> tuple[User, Event, list[tuple[str, list[str]]]]:
    """Get or create demo host user and seed both live & archived sample events ONLY if empty.

    Returns (demo_user, primary_live_event, [(event_id, media_ids_to_process), ...]).
    """
    demo_email = "demo.host@snapsphere.local"
    demo_user = (
        await db.execute(select(User).where(User.email == demo_email))
    ).scalar_one_or_none()

    if demo_user is None:
        demo_user = User(
            id=new_uuid(),
            email=demo_email,
            full_name="Studio Demo Host",
            password_hash=None,
            role="host",
            is_demo=True,
            storage_quota_bytes=get_settings().default_storage_quota_bytes,
            storage_used_bytes=0,
        )
        db.add(demo_user)
        await db.flush()

    existing_events = (
        await db.execute(
            select(Event)
            .where(Event.owner_user_id == demo_user.id, Event.deleted_at.is_(None))
            .order_by(Event.created_at.asc())
        )
    ).scalars().all()

    if existing_events:
        live_ev = next((ev for ev in existing_events if ev.event_state == "live"), existing_events[0])
        return demo_user, live_ev, []

    demo_files = _find_demo_gallery_files()
    live_event, live_ids = await _seed_demo_event_with_files(
        db,
        owner=demo_user,
        title="Gangotri & Sambasiva",
        function_type="Wedding reception",
        host_name="The Host Family",
        event_date="2027-02-14",
        venue="Grand Pavilion, Hyderabad",
        welcome_line="A day to remember, moments to keep.",
        event_state="live",
        batch_label="Sample Studio Set (gallery-01..06)",
        demo_files=demo_files,
    )

    archive_files = demo_files[:3] if demo_files else []
    archive_event, archive_ids = await _seed_demo_event_with_files(
        db,
        owner=demo_user,
        title="Arjun & Nisha · Archive",
        function_type="Engagement",
        host_name="The Kapoor Family",
        event_date="2024-11-18",
        venue="Falaknuma Courtyard, Hyderabad",
        welcome_line="Timeless memories preserved in our family archive.",
        event_state="archived",
        batch_label="Past USB Archive Import (gallery-01..03)",
        demo_files=archive_files,
    )

    await db.flush()
    await recalc_user_storage_used(db, demo_user.id)
    await db.commit()

    jobs: list[tuple[str, list[str]]] = []
    if live_ids:
        jobs.append((live_event.id, live_ids))
    if archive_ids:
        jobs.append((archive_event.id, archive_ids))
    return demo_user, live_event, jobs
