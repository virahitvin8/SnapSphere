"""Storage overview, Google Drive OAuth (drive.file visible folder), backup sync & manifest."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Body, Depends, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    ActorContext,
    create_oauth_state_token,
    decrypt_sensitive_value,
    encrypt_sensitive_value,
    load_authorized_event,
    require_host_or_admin,
    verify_oauth_state_token,
)
from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import ActivityLog, Event, MediaAsset, User, format_utc_iso, utc_now
from app.schemas import (
    BackupSyncRequest,
    GoogleDriveAuthUrlRequest,
    GoogleDriveCallbackRequest,
    event_to_summary_dto,
)
from app.services.event_helpers import get_event_stats, log_activity
from app.services.storage_service import (
    GOOGLE_DRIVE_FILE_SCOPE,
    CloudflareR2Storage,
    GoogleDriveStorage,
    StorageProviderNotConfiguredError,
    SupabaseStorage,
    get_local_storage,
)

router = APIRouter(tags=["storage"])


@router.get("/api/storage/overview")
async def get_storage_overview(
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Return host storage quota usage and per-event storage breakdown."""
    user = actor.user
    assert user is not None

    settings = get_settings()
    where_clauses = [Event.deleted_at.is_(None)]
    if actor.role != "admin":
        where_clauses.append(Event.owner_user_id == user.id)

    events = (
        await db.execute(select(Event).where(*where_clauses).order_by(Event.created_at.desc()))
    ).scalars().all()

    event_rows: list[dict[str, Any]] = []
    total_used_across_events = 0
    for ev in events:
        media_count, bytes_used = (
            await db.execute(
                select(
                    func.count(MediaAsset.id),
                    func.coalesce(func.sum(MediaAsset.file_size_bytes), 0),
                ).where(MediaAsset.event_id == ev.id)
            )
        ).one()
        last_sync = (
            await db.execute(
                select(ActivityLog.created_at)
                .where(
                    ActivityLog.event_id == ev.id,
                    ActivityLog.action == "storage.backup_synced",
                )
                .order_by(ActivityLog.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

        used_int = int(bytes_used or 0)
        total_used_across_events += used_int
        event_rows.append(
            {
                "event_id": ev.id,
                "title": ev.title,
                "storage_provider": ev.storage_provider,
                "drive_folder_id": ev.drive_folder_id,
                "media_count": int(media_count or 0),
                "storage_used_bytes": used_int,
                "last_backup_at": format_utc_iso(last_sync),
            }
        )

    quota = max(1, int(user.storage_quota_bytes))
    used = int(user.storage_used_bytes) if actor.role != "admin" else total_used_across_events
    usage_pct = round((used / quota) * 100.0, 2)

    return {
        "storage_used_bytes": used,
        "storage_quota_bytes": int(user.storage_quota_bytes),
        "usage_percent": usage_pct,
        "quota_warning": usage_pct >= 80.0,
        "default_provider": settings.storage_provider_default,
        "r2_configured": CloudflareR2Storage(settings).is_configured(),
        "supabase_configured": SupabaseStorage(settings).is_configured(),
        "supabase_bucket": settings.supabase_storage_bucket,
        "google_drive_connected": bool(user.google_drive_connected),
        "google_drive_email": user.google_drive_email,
        "events": event_rows,
    }


@router.post("/api/storage/google-drive/auth-url")
async def get_google_drive_auth_url(
    payload: GoogleDriveAuthUrlRequest | None = Body(default=None),
    actor: ActorContext = Depends(require_host_or_admin),
) -> dict[str, object]:
    """Generate narrow drive.file Google Drive OAuth URL or return 503 if unconfigured."""
    assert actor.user is not None
    drive = GoogleDriveStorage()
    drive.ensure_configured()

    state = create_oauth_state_token(actor.user.id)
    redirect_uri = payload.redirect_uri if payload else None
    auth_url = drive.build_auth_url(redirect_uri, state)
    return {
        "configured": True,
        "auth_url": auth_url,
        "scopes": [GOOGLE_DRIVE_FILE_SCOPE],
        "state": state,
    }


@router.post("/api/storage/google-drive/callback")
async def google_drive_oauth_callback(
    payload: GoogleDriveCallbackRequest,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Exchange Google Drive OAuth authorization code and store encrypted refresh token."""
    assert actor.user is not None
    if not verify_oauth_state_token(payload.state, actor.user.id):
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FORBIDDEN",
            message="Invalid or expired Google Drive OAuth CSRF state.",
        )

    drive = GoogleDriveStorage()
    tokens = await drive.exchange_code(payload.code, payload.redirect_uri)

    if not (tokens.get("refresh_token") or "").strip() or not tokens.get("email"):
        raise SnapSphereError(400, "VALIDATION_ERROR", "Reconnect Google Drive with offline access.")
    user = (await db.execute(select(User).where(User.id == actor.user.id))).scalar_one()
    user.google_drive_connected = True
    user.google_drive_email = tokens["email"]
    user.google_drive_refresh_token_enc = encrypt_sensitive_value(tokens["refresh_token"])
    user.google_drive_token_expires_at = utc_now() + timedelta(seconds=int(tokens.get("expires_in", 3600)))

    await log_activity(
        db,
        action="storage.google_drive_connected",
        actor_role=actor.role,
        actor_user_id=user.id,
        resource_type="user",
        resource_id=user.id,
        metadata={"google_drive_email": user.google_drive_email},
    )
    await db.commit()

    return {
        "connected": True,
        "google_drive_email": user.google_drive_email,
        "scopes": [GOOGLE_DRIVE_FILE_SCOPE],
    }


@router.post("/api/events/{event_id}/backup/sync")
async def sync_event_backup(
    event_id: str,
    payload: BackupSyncRequest | None = Body(default=None),
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Sync original event media to visible Google Drive folder or verify local storage."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    target_provider = payload.target_provider if payload else "google_drive"
    storage = get_local_storage()

    assets = (
        await db.execute(
            select(MediaAsset).where(
                MediaAsset.event_id == event.id,
                MediaAsset.processing_status == "ready",
            )
        )
    ).scalars().all()

    synced_count = 0
    skipped_count = 0
    failed_count = 0

    if target_provider == "google_drive":
        drive = GoogleDriveStorage()
        drive.ensure_configured()

        owner = (await db.execute(select(User).where(User.id == event.owner_user_id))).scalar_one()
        if not owner.google_drive_connected or not owner.google_drive_refresh_token_enc:
            raise StorageProviderNotConfiguredError(
                provider="google_drive",
                required_env=GoogleDriveStorage.REQUIRED_ENV,
                message="Host Google Drive account is not connected via OAuth yet.",
            )

        try:
            refresh_token = decrypt_sensitive_value(owner.google_drive_refresh_token_enc)
        except ValueError:
            raise SnapSphereError(409, "CONFLICT", "Reconnect Google Drive to refresh access.") from None
        access_token = await drive.refresh_access_token(refresh_token)
        folder_name = (payload.drive_folder_name if payload else None) or f"SnapSphere - {event.title}"
        folder_id, resolved_name = await drive.ensure_visible_event_folder(
            access_token,
            folder_name,
            existing_folder_id=event.drive_folder_id,
        )
        same_folder = event.drive_folder_id == folder_id
        event.drive_folder_id = folder_id
        event.drive_folder_name = resolved_name
        # Drive is a backup. Keep the source used for uploads and guest reads.

        for asset in assets:
            if same_folder and asset.drive_file_id:
                skipped_count += 1
                continue
            asset.drive_file_id = None
            try:
                key = asset.original_storage_key
                if storage.exists(key):
                    file_bytes = storage.read_bytes(key)
                elif asset.storage_provider == "r2":
                    file_bytes = await CloudflareR2Storage().get_bytes(key)
                elif asset.storage_provider == "supabase":
                    file_bytes = await SupabaseStorage().get_bytes(key)
                else:
                    failed_count += 1
                    continue
                drive_id = await drive.upload_file_to_folder(
                    access_token,
                    folder_id,
                    asset.original_filename,
                    asset.mime_type,
                    file_bytes,
                )
                asset.drive_file_id = drive_id
                synced_count += 1
            except Exception:
                failed_count += 1
    elif target_provider in {"r2", "supabase"}:
        remote = CloudflareR2Storage() if target_provider == "r2" else SupabaseStorage()
        remote.ensure_configured()
        for asset in assets:
            try:
                if not storage.exists(asset.original_storage_key):
                    failed_count += 1
                    continue
                await remote.put_bytes(
                    asset.original_storage_key,
                    storage.read_bytes(asset.original_storage_key),
                    content_type=asset.mime_type,
                )
                for derived_key in (asset.thumbnail_storage_key, asset.preview_storage_key):
                    if derived_key:
                        await remote.put_bytes(
                            derived_key,
                            storage.read_bytes(derived_key),
                            content_type="image/jpeg",
                        )
                asset.storage_provider = target_provider
                synced_count += 1
            except Exception:
                failed_count += 1
        if not failed_count:
            event.storage_provider = target_provider
    else:
        for asset in assets:
            if storage.exists(asset.original_storage_key):
                synced_count += 1
            else:
                failed_count += 1

    now = utc_now()
    await log_activity(
        db,
        action="storage.backup_failed" if failed_count else "storage.backup_synced",
        actor_role=actor.role,
        event_id=event.id,
        actor_user_id=actor.user_id,
        resource_type="event",
        resource_id=event.id,
        metadata={
            "target_provider": target_provider,
            "synced_count": synced_count,
            "skipped_count": skipped_count,
            "failed_count": failed_count,
        },
    )
    await db.commit()

    return {
        "event_id": event.id,
        "storage_provider": target_provider,
        "drive_folder_id": event.drive_folder_id,
        "drive_folder_name": event.drive_folder_name,
        "synced_count": synced_count,
        "skipped_count": skipped_count,
        "failed_count": failed_count,
        "synced_at": format_utc_iso(now),
    }


@router.get("/api/events/{event_id}/backup/manifest")
async def export_event_backup_manifest(
    event_id: str,
    actor: ActorContext = Depends(require_host_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Export machine-readable JSON manifest of all event media, checksums, and face counts."""
    event = await load_authorized_event(event_id, actor, db, allow_photographer=False)
    stats = await get_event_stats(db, event.id)
    assets = (
        await db.execute(
            select(MediaAsset)
            .where(MediaAsset.event_id == event.id)
            .order_by(MediaAsset.created_at.asc())
        )
    ).scalars().all()

    total_bytes = sum(int(a.file_size_bytes) for a in assets)
    return {
        "manifest_version": "1.0",
        "exported_at": format_utc_iso(utc_now()),
        "event": event_to_summary_dto(event, stats),
        "total_assets": len(assets),
        "total_bytes": total_bytes,
        "assets": [
            {
                "media_id": a.id,
                "original_filename": a.original_filename,
                "media_type": a.media_type,
                "mime_type": a.mime_type,
                "file_size_bytes": int(a.file_size_bytes),
                "sha256_checksum": a.sha256_checksum,
                "captured_at": format_utc_iso(a.captured_at),
                "face_count": int(a.face_count),
                "storage_provider": a.storage_provider,
                "drive_file_id": a.drive_file_id,
            }
            for a in assets
        ],
    }
