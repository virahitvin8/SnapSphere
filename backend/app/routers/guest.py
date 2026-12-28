"""Guest event landing, PIN verification, volatile-memory face search & strict face isolation."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, Response, StreamingResponse
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    create_pin_token,
    generate_search_token,
    hash_client_ip,
    hash_token,
    rate_limiter,
    verify_pin_token,
    verify_secret,
)
from app.config import get_settings
from app.db import get_db
from app.errors import SnapSphereError
from app.models import (
    Download,
    Event,
    FaceOccurrence,
    MediaAsset,
    SearchSession,
    format_utc_iso,
    new_uuid,
    utc_now,
)
from app.schemas import (
    GuestDownloadZipRequest,
    VerifyGuestPinRequest,
    effective_notice_dict,
    guest_event_info_dto,
    guest_media_to_dto,
    search_session_to_dto,
)
from app.services.cv_pipeline import CV_MODEL_VERSION, FaceAdmissionError
from app.services.event_helpers import log_activity
from app.services.media_service import validate_selfie_magic
from app.services.storage_service import (
    CloudflareR2Storage,
    SupabaseStorage,
    get_local_storage,
)
from app.services.worker_service import extract_selfie_embedding_sync, match_embeddings_sync
from app.services.zip_service import (
    build_temp_zip_from_paths,
    disambiguate_filenames,
    iter_file_and_cleanup,
)

router = APIRouter(prefix="/api/guest/e", tags=["guest"])


def _resolve_pin_token(
    x_pin_token: str | None,
    pin_token_qs: str | None,
) -> str | None:
    return (x_pin_token or pin_token_qs or "").strip() or None


def _resolve_search_token(
    x_search_token: str | None,
    search_token_qs: str | None,
    body_token: str | None = None,
) -> str | None:
    return (x_search_token or search_token_qs or body_token or "").strip() or None


async def _load_public_event(
    slug: str,
    db: AsyncSession,
    *,
    pin_token: str | None = None,
    require_pin: bool = True,
) -> tuple[Event, bool]:
    """Load public guest event by slug, enforcing expiry, link enablement, and PIN gate."""
    event = (
        await db.execute(
            select(Event).where(Event.slug == slug, Event.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if event is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="EVENT_NOT_FOUND",
            message="Event not found.",
        )

    now = utc_now()
    if event.status == "expired" or (
        event.expires_at is not None
        and event.expires_at <= now
        and (event.event_state or "live") != "archived"
    ):
        raise SnapSphereError(
            status_code=status.HTTP_410_GONE,
            code="EVENT_EXPIRED",
            message="This event gallery has expired.",
        )

    if (event.publish_state or "published") == "deactivated" or not event.public_link_enabled:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="EVENT_LINK_DISABLED",
            message="Public guest access is currently disabled for this event.",
        )

    pin_required = bool(event.pin_hash)
    if not pin_required:
        return event, True

    pin_ok = verify_pin_token(pin_token, event)
    if require_pin and not pin_ok:
        if not pin_token:
            raise SnapSphereError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                code="PIN_REQUIRED",
                message="A 4-digit event PIN is required to access this event.",
            )
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="PIN_INVALID",
            message="Invalid or expired PIN token.",
        )

    return event, pin_ok


async def _resolve_valid_search_session(
    event: Event,
    raw_search_token: str,
    db: AsyncSession,
) -> SearchSession:
    """Resolve active non-deleted SearchSession bound strictly to this event_id."""
    token_hash = hash_token(raw_search_token)
    session = (
        await db.execute(
            select(SearchSession).where(
                SearchSession.search_token_hash == token_hash,
                SearchSession.event_id == event.id,
                SearchSession.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if session is None or session.expires_at <= utc_now():
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INVALID_SEARCH_SESSION",
            message="Search session is missing, expired, deleted, or belongs to another event.",
        )
    return session


async def _enforce_guest_media_access(
    event: Event,
    media_id: str,
    search_token: str | None,
    db: AsyncSession,
) -> tuple[MediaAsset, SearchSession | None]:
    """Enforce strict face isolation & event scoping on single-media endpoints."""
    session: SearchSession | None = None

    if search_token:
        session = await _resolve_valid_search_session(event, search_token, db)
        allowed_ids = set(session.matched_media_ids_json or [])
        if media_id not in allowed_ids:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="MEDIA_ACCESS_DENIED",
                message="Requested photo or video is not included in your face-search results.",
            )
    elif not event.gallery_browse_enabled:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="SEARCH_TOKEN_REQUIRED",
            message="Face search is required to access photos for this event.",
        )

    asset = (
        await db.execute(
            select(MediaAsset).where(
                MediaAsset.id == media_id,
                MediaAsset.event_id == event.id,
                MediaAsset.processing_status == "ready",
            )
        )
    ).scalar_one_or_none()
    if asset is None:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="MEDIA_NOT_FOUND",
            message="Media asset not found or not ready for this event.",
        )
    return asset, session


@router.get("/{slug}")
async def guest_event_landing(
    slug: str,
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Public guest landing metadata and readiness summary for an event QR slug."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, pin_verified = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=False)
    pin_required = bool(event.pin_hash)

    if pin_required and not pin_verified:
        ready_count = 0
        pending_count = 0
        photos_are_ready = False
    else:
        rows = (
            await db.execute(
                select(MediaAsset.processing_status, func.count(MediaAsset.id))
                .where(MediaAsset.event_id == event.id)
                .group_by(MediaAsset.processing_status)
            )
        ).all()
        counts = {st: int(cnt or 0) for st, cnt in rows}
        ready_count = counts.get("ready", 0)
        pending_count = sum(
            cnt for st, cnt in counts.items() if st not in ("ready", "failed")
        )
        photos_are_ready = ready_count > 0

    return {
        "event": guest_event_info_dto(event, pin_verified=pin_verified),
        "processing_summary": {
            "ready_media_count": ready_count,
            "pending_media_count": pending_count,
            "photos_are_ready": photos_are_ready,
        },
        "effective_notice": effective_notice_dict(
            event,
            ready_media_count=ready_count,
            pending_media_count=pending_count,
        ),
    }


@router.post("/{slug}/verify-pin")
async def verify_guest_pin(
    slug: str,
    payload: VerifyGuestPinRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Verify 4-digit guest PIN and issue a scoped guest PIN token."""
    event, _ = await _load_public_event(slug, db, require_pin=False)
    settings = get_settings()
    client_ip = request.client.host if request.client else "unknown"
    rate_limiter.check(
        f"pin:{event.id}:{hash_client_ip(client_ip)}",
        settings.pin_rate_limit_max_attempts,
        settings.pin_rate_limit_window_seconds,
    )

    if not event.pin_hash:
        return {
            "verified": True,
            "pin_token": "",
            "expires_in": settings.pin_token_expire_seconds,
        }

    if not verify_secret(payload.pin, event.pin_hash):
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="PIN_INVALID",
            message="Incorrect 4-digit event PIN.",
        )

    pin_token, expires_in = create_pin_token(event)
    return {
        "verified": True,
        "pin_token": pin_token,
        "expires_in": expires_in,
    }


async def _extract_query_face_in_memory(selfie: UploadFile, settings: Any) -> Any:
    """Read selfie bytes strictly in RAM, validate, extract single-face embedding, and discard bytes."""
    selfie_bytes: bytes | bytearray = await selfie.read()
    try:
        if not selfie_bytes:
            raise SnapSphereError(
                status_code=status.HTTP_400_BAD_REQUEST,
                code="VALIDATION_ERROR",
                message="Selfie image cannot be empty.",
            )
        if len(selfie_bytes) > settings.max_selfie_bytes:
            raise SnapSphereError(
                status_code=status.HTTP_413_PAYLOAD_TOO_LARGE,
                code="PAYLOAD_TOO_LARGE",
                message=f"Selfie exceeds maximum size ({settings.max_selfie_bytes} bytes).",
            )

        validate_selfie_magic(bytes(selfie_bytes[:64]))

        try:
            return await asyncio.to_thread(extract_selfie_embedding_sync, bytes(selfie_bytes))
        except FaceAdmissionError as exc:
            raise SnapSphereError(
                status_code=422,
                code=exc.code,
                message=exc.message,
            ) from exc
    finally:
        # Explicitly drop reference to raw selfie bytes immediately after descriptor extraction
        selfie_bytes = b""


async def _match_faces_for_event(
    db: AsyncSession,
    *,
    event: Event,
    query_embedding: Any,
    mode: str,
    settings: Any,
) -> tuple[float, dict[str, dict[str, Any]]]:
    """Run vector similarity matching strictly within one event_id."""
    if settings.is_postgres:
        vec_literal = "[" + ",".join(f"{float(v):.8f}" for v in query_embedding.tolist()) + "]"
        threshold_used = (
            settings.cv_strict_threshold if mode == "strict" else settings.cv_balanced_threshold
        )
        min_det = settings.cv_candidate_min_det_strict if mode == "strict" else settings.cv_candidate_min_det_balanced
        min_qual = (
            settings.cv_candidate_min_quality_strict if mode == "strict" else settings.cv_candidate_min_quality_balanced
        )
        pg_rows = (
            await db.execute(
                text(
                    """
                    SELECT media_id::text, max_similarity, matched_frames_ms
                    FROM private.match_event_faces(
                        CAST(:event_id AS uuid),
                        CAST(:query_vec AS extensions.vector(128)),
                        :threshold,
                        :model_version,
                        :min_det,
                        :min_qual,
                        500
                    )
                    """
                ),
                {
                    "event_id": event.id,
                    "query_vec": vec_literal,
                    "threshold": threshold_used,
                    "model_version": CV_MODEL_VERSION,
                    "min_det": min_det,
                    "min_qual": min_qual,
                },
            )
        ).all()
        matched_scores: dict[str, dict[str, Any]] = {}
        for mid, sim, frames in pg_rows:
            matched_scores[str(mid)] = {
                "score": float(sim),
                "matched_frames_ms": list(frames or []),
            }
        return threshold_used, matched_scores

    occ_rows = (
        await db.execute(
            select(
                FaceOccurrence.media_id,
                FaceOccurrence.frame_timestamp_ms,
                FaceOccurrence.embedding_blob,
                FaceOccurrence.det_score,
                FaceOccurrence.quality_score,
            )
            .join(
                MediaAsset,
                (MediaAsset.id == FaceOccurrence.media_id)
                & (MediaAsset.event_id == FaceOccurrence.event_id),
            )
            .where(
                FaceOccurrence.event_id == event.id,
                MediaAsset.event_id == event.id,
                MediaAsset.processing_status == "ready",
                FaceOccurrence.model_version == CV_MODEL_VERSION,
            )
        )
    ).all()
    candidates = [
        (str(mid), int(ts_ms), bytes(blob), float(det), float(qual))
        for mid, ts_ms, blob, det, qual in occ_rows
    ]
    return match_embeddings_sync(
        query_embedding,
        candidates,
        precision_mode=mode,
    )


async def _create_search_session_and_matches(
    db: AsyncSession,
    *,
    event: Event,
    query_face: Any,
    threshold_used: float,
    matched_scores: dict[str, dict[str, Any]],
    mode: str,
    ip_hash: str | None,
    settings: Any,
    action_name: str,
) -> tuple[str, SearchSession, list[dict[str, Any]]]:
    """Persist an event-scoped SearchSession and construct sanitized GuestMediaItemDTO matches."""
    ordered_media_ids = list(matched_scores.keys())
    scores_json = {
        mid: {
            "max_similarity": float(entry["score"]),
            "matched_frames_ms": list(entry.get("matched_frames_ms", [])),
        }
        for mid, entry in matched_scores.items()
    }

    now = utc_now()
    session_exp = now + timedelta(hours=settings.search_session_expire_hours)
    if (event.event_state or "live") != "archived" and event.expires_at is not None and event.expires_at < session_exp:
        session_exp = event.expires_at

    raw_search_token, token_hash = generate_search_token()
    session = SearchSession(
        id=new_uuid(),
        event_id=event.id,
        search_token_hash=token_hash,
        consent_given=True,
        consent_timestamp=now,
        consent_version="v1",
        precision_mode=mode,
        similarity_threshold_used=float(threshold_used),
        query_det_score=float(query_face.det_score),
        query_quality_score=float(query_face.quality_score),
        model_version=CV_MODEL_VERSION,
        matched_media_ids_json=ordered_media_ids,
        scores_json=scores_json,
        match_count=len(ordered_media_ids),
        client_ip_hash=ip_hash,
        expires_at=session_exp,
    )
    db.add(session)
    await log_activity(
        db,
        action=action_name,
        actor_role="guest",
        event_id=event.id,
        resource_type="search_session",
        resource_id=session.id,
        metadata={"precision_mode": mode, "match_count": len(ordered_media_ids)},
    )

    matches: list[dict[str, Any]] = []
    if ordered_media_ids:
        assets = (
            await db.execute(
                select(MediaAsset).where(
                    MediaAsset.event_id == event.id,
                    MediaAsset.processing_status == "ready",
                    MediaAsset.id.in_(ordered_media_ids),
                )
            )
        ).scalars().all()
        assets_by_id = {a.id: a for a in assets}
        for mid in ordered_media_ids:
            asset = assets_by_id.get(mid)
            if asset is None:
                continue
            sc_entry = scores_json.get(mid, {})
            matches.append(
                guest_media_to_dto(
                    asset,
                    slug=event.slug,
                    search_token=raw_search_token,
                    similarity_score=sc_entry.get("max_similarity"),
                    matched_frames_ms=sc_entry.get("matched_frames_ms", []),
                )
            )

    return raw_search_token, session, matches


@router.post("/{slug}/face-search")
async def guest_face_search(
    slug: str,
    request: Request,
    selfie: UploadFile = File(...),
    consent_given: str = Form(default="false"),
    precision_mode: str = Form(default="strict"),
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Process guest selfie strictly in volatile memory, search event faces, and discard selfie bytes."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)

    if not event.face_search_enabled:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FACE_SEARCH_DISABLED",
            message="Face search is disabled for this event.",
        )

    settings = get_settings()
    client_ip = request.client.host if request.client else "unknown"
    ip_hash = hash_client_ip(client_ip)
    rate_limiter.check(
        f"face:{event.id}:{ip_hash}",
        settings.face_search_rate_limit_max_attempts,
        settings.face_search_rate_limit_window_seconds,
    )

    if consent_given.strip().lower() not in ("true", "1", "yes"):
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="CONSENT_REQUIRED",
            message="Explicit opt-in consent is required before processing your selfie.",
        )

    mode = precision_mode.strip().lower()
    if mode not in ("strict", "balanced"):
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="precision_mode must be 'strict' or 'balanced'.",
        )

    query_face = await _extract_query_face_in_memory(selfie, settings)
    threshold_used, matched_scores = await _match_faces_for_event(
        db,
        event=event,
        query_embedding=query_face.embedding,
        mode=mode,
        settings=settings,
    )
    raw_search_token, session, matches = await _create_search_session_and_matches(
        db,
        event=event,
        query_face=query_face,
        threshold_used=threshold_used,
        matched_scores=matched_scores,
        mode=mode,
        ip_hash=ip_hash,
        settings=settings,
        action_name="guest.face_search",
    )
    await db.commit()
    await db.refresh(session)

    count = len(matches)
    msg = (
        f"Found {count} matching {'moment' if count == 1 else 'moments'}."
        if count > 0
        else "No confident photo matches found for this selfie in this event."
    )

    return {
        "search_token": raw_search_token,
        "session": search_session_to_dto(session),
        "matches": matches,
        "message": msg,
    }


@router.post("/{slug}/archive-face-search")
async def guest_archive_face_search(
    slug: str,
    request: Request,
    selfie: UploadFile = File(...),
    consent_given: str = Form(default="false"),
    archive_opt_in: str = Form(default="false"),
    precision_mode: str = Form(default="strict"),
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Opt-in host-scoped cross-event archive face search returning matches grouped per event."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    origin_event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)

    if not origin_event.cross_event_archive_enabled:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="CROSS_EVENT_ARCHIVE_DISABLED",
            message="Cross-event memory archive search is not enabled for this event.",
        )
    if not origin_event.face_search_enabled:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FACE_SEARCH_DISABLED",
            message="Face search is disabled for this event.",
        )
    if consent_given.strip().lower() not in ("true", "1", "yes"):
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="CONSENT_REQUIRED",
            message="Explicit opt-in consent is required before processing your selfie.",
        )
    if archive_opt_in.strip().lower() not in ("true", "1", "yes"):
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="ARCHIVE_OPT_IN_REQUIRED",
            message="Explicit guest archive opt-in is required to search across the host's archive events.",
        )

    settings = get_settings()
    client_ip = request.client.host if request.client else "unknown"
    ip_hash = hash_client_ip(client_ip)
    rate_limiter.check(
        f"archive_face:{origin_event.id}:{ip_hash}",
        settings.face_search_rate_limit_max_attempts,
        settings.face_search_rate_limit_window_seconds,
    )

    mode = precision_mode.strip().lower()
    if mode not in ("strict", "balanced"):
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="precision_mode must be 'strict' or 'balanced'.",
        )

    query_face = await _extract_query_face_in_memory(selfie, settings)

    now = utc_now()
    candidate_events = (
        await db.execute(
            select(Event)
            .where(
                Event.owner_user_id == origin_event.owner_user_id,
                Event.deleted_at.is_(None),
                Event.cross_event_archive_enabled.is_(True),
                Event.publish_state == "published",
                Event.public_link_enabled.is_(True),
                Event.face_search_enabled.is_(True),
                Event.status != "expired",
                (Event.id == origin_event.id) | (Event.pin_hash.is_(None)),
            )
            .order_by(Event.event_date.desc(), Event.created_at.desc())
        )
    ).scalars().all()

    groups: list[dict[str, Any]] = []
    total_matches = 0
    for cand_event in candidate_events:
        if (
            (cand_event.event_state or "live") != "archived"
            and cand_event.expires_at is not None
            and cand_event.expires_at <= now
        ):
            continue

        threshold_used, matched_scores = await _match_faces_for_event(
            db,
            event=cand_event,
            query_embedding=query_face.embedding,
            mode=mode,
            settings=settings,
        )
        if not matched_scores:
            continue

        raw_search_token, _session, matches = await _create_search_session_and_matches(
            db,
            event=cand_event,
            query_face=query_face,
            threshold_used=threshold_used,
            matched_scores=matched_scores,
            mode=mode,
            ip_hash=ip_hash,
            settings=settings,
            action_name="guest.archive_face_search",
        )
        if matches:
            total_matches += len(matches)
            groups.append(
                {
                    "event": guest_event_info_dto(cand_event, pin_verified=True),
                    "search_token": raw_search_token,
                    "matches": matches,
                }
            )

    await db.commit()

    # Put origin event first if present, preserving score/chronological order otherwise
    groups.sort(key=lambda g: (0 if g["event"]["id"] == origin_event.id else 1))
    msg = (
        f"Found {total_matches} matching {'moment' if total_matches == 1 else 'moments'} "
        f"across {len(groups)} published archive {'event' if len(groups) == 1 else 'events'}."
        if total_matches > 0
        else "No confident photo matches found across published host archive events."
    )
    return {
        "groups": groups,
        "total_matches": total_matches,
        "message": msg,
    }


@router.get("/{slug}/gallery")
async def guest_gallery(
    slug: str,
    media_type: str = Query(default="all"),
    browse: bool = Query(default=False),
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    x_search_token: str | None = Header(default=None),
    search_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Return strictly face-matched items (or full event gallery only when gallery_browse_enabled=true & browse=true)."""
    if media_type not in ("all", "photo", "video"):
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="media_type must be 'all', 'photo', or 'video'.",
        )

    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)
    resolved_search = _resolve_search_token(x_search_token, search_token)

    items: list[dict[str, Any]] = []
    mode: str

    if resolved_search:
        session = await _resolve_valid_search_session(event, resolved_search, db)
        matched_ids = list(session.matched_media_ids_json or [])
        scores_map = session.scores_json or {}
        mode = "face_matched"

        if matched_ids:
            where_clauses = [
                MediaAsset.event_id == event.id,
                MediaAsset.processing_status == "ready",
                MediaAsset.id.in_(matched_ids),
            ]
            if media_type != "all":
                where_clauses.append(MediaAsset.media_type == media_type)

            assets = (await db.execute(select(MediaAsset).where(*where_clauses))).scalars().all()
            assets_by_id = {a.id: a for a in assets}
            for mid in matched_ids:
                asset = assets_by_id.get(mid)
                if asset is None:
                    continue
                entry = scores_map.get(mid, {})
                sim = entry.get("max_similarity") if "max_similarity" in entry else entry.get("score")
                items.append(
                    guest_media_to_dto(
                        asset,
                        slug=event.slug,
                        search_token=resolved_search,
                        similarity_score=sim,
                        matched_frames_ms=entry.get("matched_frames_ms", []),
                    )
                )
    else:
        if not event.gallery_browse_enabled:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="SEARCH_TOKEN_REQUIRED",
                message="Face search is required to access photos for this event.",
            )
        if not browse:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="SEARCH_TOKEN_REQUIRED",
                message="Provide a search_token or browse=true to view the event gallery.",
            )

        mode = "event_browse"
        where_clauses = [
            MediaAsset.event_id == event.id,
            MediaAsset.processing_status == "ready",
        ]
        if media_type != "all":
            where_clauses.append(MediaAsset.media_type == media_type)

        assets = (
            await db.execute(
                select(MediaAsset).where(*where_clauses).order_by(MediaAsset.created_at.desc())
            )
        ).scalars().all()
        for asset in assets:
            items.append(
                guest_media_to_dto(
                    asset,
                    slug=event.slug,
                    search_token=None,
                    similarity_score=None,
                    matched_frames_ms=[],
                )
            )

    photos_count = sum(1 for item in items if item["media_type"] == "photo")
    videos_count = sum(1 for item in items if item["media_type"] == "video")

    return {
        "event_id": event.id,
        "mode": mode,
        "total": len(items),
        "photos_count": photos_count,
        "videos_count": videos_count,
        "items": items,
    }


@router.get("/{slug}/media/{media_id}/thumbnail")
async def guest_media_thumbnail(
    slug: str,
    media_id: str,
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    x_search_token: str | None = Header(default=None),
    search_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Serve derived JPEG thumbnail strictly for authorized guest media."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)
    resolved_search = _resolve_search_token(x_search_token, search_token)

    asset, _session = await _enforce_guest_media_access(event, media_id, resolved_search, db)
    storage = get_local_storage()
    key = asset.thumbnail_storage_key or asset.preview_storage_key

    if key and storage.exists(key):
        thumb_bytes = storage.read_bytes(key)
    elif key and asset.storage_provider == "r2":
        thumb_bytes = await CloudflareR2Storage().get_bytes(key)
    elif key and asset.storage_provider == "supabase":
        thumb_bytes = await SupabaseStorage().get_bytes(key)
    else:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="MEDIA_NOT_FOUND",
            message="Thumbnail not yet available for this media item.",
        )

    return Response(
        content=thumb_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=300"},
    )


@router.get("/{slug}/media/{media_id}/download")
async def guest_media_download(
    slug: str,
    media_id: str,
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    x_search_token: str | None = Header(default=None),
    search_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Download unmodified original JPG/PNG/MP4 strictly for authorized guest media."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)
    resolved_search = _resolve_search_token(x_search_token, search_token)

    asset, session = await _enforce_guest_media_access(event, media_id, resolved_search, db)
    storage = get_local_storage()

    db.add(
        Download(
            event_id=event.id,
            search_session_id=session.id if session else None,
            download_type="single_original",
            media_ids_json=[asset.id],
            asset_count=1,
            total_bytes=asset.file_size_bytes,
            status="completed",
        )
    )
    await db.commit()

    disposition = f'attachment; filename="{asset.original_filename}"'
    if storage.exists(asset.original_storage_key):
        orig_path = storage.resolve_key(asset.original_storage_key)
        return FileResponse(
            path=orig_path,
            media_type=asset.mime_type,
            filename=asset.original_filename,
            headers={"Cache-Control": "private, no-store"},
        )

    if asset.storage_provider == "r2":
        orig_bytes = await CloudflareR2Storage().get_bytes(asset.original_storage_key)
        return Response(
            content=orig_bytes,
            media_type=asset.mime_type,
            headers={
                "Content-Disposition": disposition,
                "Cache-Control": "private, no-store",
            },
        )

    if asset.storage_provider == "supabase":
        orig_bytes = await SupabaseStorage().get_bytes(asset.original_storage_key)
        return Response(
            content=orig_bytes,
            media_type=asset.mime_type,
            headers={
                "Content-Disposition": disposition,
                "Cache-Control": "private, no-store",
            },
        )

    raise SnapSphereError(
        status_code=status.HTTP_404_NOT_FOUND,
        code="MEDIA_NOT_FOUND",
        message="Original file not found in storage.",
    )


@router.post("/{slug}/download-zip")
async def guest_download_zip(
    slug: str,
    payload: GuestDownloadZipRequest,
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    x_search_token: str | None = Header(default=None),
    search_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Build and stream a ZIP archive of selected authorized original JPG/PNG/MP4 files."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)
    resolved_search = _resolve_search_token(x_search_token, search_token, payload.search_token)

    session: SearchSession | None = None
    requested_ids = list(dict.fromkeys(payload.media_ids or []))

    if resolved_search:
        session = await _resolve_valid_search_session(event, resolved_search, db)
        allowed_list = list(session.matched_media_ids_json or [])
        allowed_set = set(allowed_list)
        if requested_ids:
            if any(mid not in allowed_set for mid in requested_ids):
                raise SnapSphereError(
                    status_code=status.HTTP_403_FORBIDDEN,
                    code="MEDIA_ACCESS_DENIED",
                    message="One or more requested media IDs are not part of your face-search matches.",
                )
            target_ids = requested_ids
        else:
            target_ids = allowed_list
    else:
        if not event.gallery_browse_enabled:
            raise SnapSphereError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="SEARCH_TOKEN_REQUIRED",
                message="Face search is required to download photos for this event.",
            )
        target_ids = requested_ids

    if resolved_search and not target_ids:
        raise SnapSphereError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="VALIDATION_ERROR",
            message="No matched media items available to package in ZIP.",
        )

    where_clauses = [
        MediaAsset.event_id == event.id,
        MediaAsset.processing_status == "ready",
    ]
    if target_ids:
        where_clauses.append(MediaAsset.id.in_(target_ids))

    assets = (await db.execute(select(MediaAsset).where(*where_clauses))).scalars().all()
    if not assets:
        raise SnapSphereError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="MEDIA_NOT_FOUND",
            message="No downloadable ready media items found.",
        )

    if target_ids and len(assets) != len(set(target_ids)):
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="MEDIA_ACCESS_DENIED",
            message="Requested media items do not belong to this event or are unavailable.",
        )

    storage = get_local_storage()
    filename_map = disambiguate_filenames([(a.id, a.original_filename) for a in assets])

    entries: list[tuple[str, Path]] = []
    temp_r2_files: list[Path] = []
    try:
        for asset in assets:
            arcname = filename_map[asset.id]
            if storage.exists(asset.original_storage_key):
                entries.append((arcname, storage.resolve_key(asset.original_storage_key)))
            elif asset.storage_provider == "r2":
                import tempfile

                raw = await CloudflareR2Storage().get_bytes(asset.original_storage_key)
                tmp = Path(tempfile.gettempdir()) / f"ss_zip_item_{asset.id}"
                tmp.write_bytes(raw)
                temp_r2_files.append(tmp)
                entries.append((arcname, tmp))
            elif asset.storage_provider == "supabase":
                import tempfile

                raw = await SupabaseStorage().get_bytes(asset.original_storage_key)
                tmp = Path(tempfile.gettempdir()) / f"ss_zip_item_{asset.id}"
                tmp.write_bytes(raw)
                temp_r2_files.append(tmp)
                entries.append((arcname, tmp))
            else:
                raise SnapSphereError(
                    status_code=status.HTTP_404_NOT_FOUND,
                    code="MEDIA_NOT_FOUND",
                    message=f"Original media file missing for {asset.original_filename}.",
                )

        zip_path, zip_size = await asyncio.to_thread(build_temp_zip_from_paths, entries)
    finally:
        for tmp in temp_r2_files:
            tmp.unlink(missing_ok=True)

    db.add(
        Download(
            event_id=event.id,
            search_session_id=session.id if session else None,
            download_type="zip_bundle",
            media_ids_json=[a.id for a in assets],
            asset_count=len(assets),
            total_bytes=sum(int(a.file_size_bytes) for a in assets),
            status="completed",
        )
    )
    await db.commit()

    return StreamingResponse(
        iter_file_and_cleanup(zip_path),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="snapsphere-{event.slug}-photos.zip"',
            "Content-Length": str(zip_size),
            "Cache-Control": "private, no-store",
        },
    )


@router.delete("/{slug}/search-session/{search_token}")
async def delete_guest_search_session(
    slug: str,
    search_token: str,
    x_pin_token: str | None = Header(default=None),
    pin_token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Delete/invalidate a guest face-search session immediately."""
    resolved_pin = _resolve_pin_token(x_pin_token, pin_token)
    event, _ = await _load_public_event(slug, db, pin_token=resolved_pin, require_pin=True)

    token_hash = hash_token(search_token.strip())
    session = (
        await db.execute(
            select(SearchSession).where(
                SearchSession.event_id == event.id,
                SearchSession.search_token_hash == token_hash,
                SearchSession.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if session is None:
        raise SnapSphereError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="INVALID_SEARCH_SESSION",
            message="Search session does not exist or has already been deleted.",
        )

    now = utc_now()
    session.deleted_at = now
    session.matched_media_ids_json = []
    session.scores_json = {}
    session.match_count = 0

    await log_activity(
        db,
        action="guest.session_deleted",
        actor_role="guest",
        event_id=event.id,
        resource_type="search_session",
        resource_id=session.id,
    )
    await db.commit()

    return {
        "deleted": True,
        "event_id": event.id,
        "deleted_at": format_utc_iso(now),
    }
