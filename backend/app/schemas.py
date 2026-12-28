"""Pydantic v2 request/response schemas and canonical DTO builders."""

from __future__ import annotations

import math
import re
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.config import get_settings
from app.models import (
    ActivityLog,
    Event,
    EventMember,
    MediaAsset,
    SearchSession,
    UploadBatch,
    User,
    format_utc_iso,
)

# ----------------------------------------------------------------------------
# Constants & Defaults
# ----------------------------------------------------------------------------

VALID_BANNER_TEMPLATES = (
    "royal_purple_gold",
    "wisteria",
    "olive",
    "midnight",
    "rose",
    "ivory",
    "modern",
    "temple",
)
VALID_FONT_STYLES = ("script", "editorial", "modern", "classic")
VALID_PAPER_SIZES = ("A3", "A2", "A1", "tabletop", "portrait_2x3")
VALID_EVENT_STATUSES = (
    "draft",
    "qr_ready",
    "awaiting_upload",
    "uploading",
    "processing",
    "ready",
    "archived",
    "expired",
)
VALID_EVENT_STATES = ("upcoming", "live", "completed", "archived")
VALID_PUBLISH_STATES = ("draft", "published", "deactivated")
VALID_GUEST_BG_PRESETS = (
    "royal_purple_gold",
    "ivory_editorial",
    "midnight_velvet",
    "rose_atelier",
    "olive_botanical",
    "wisteria_bloom",
    "temple_arch",
    "modern_frame",
)
VALID_TEXT_ORDERS = ("names_first", "event_first", "welcome_first", "scan_first")
VALID_NOTICE_MODES = ("auto", "manual")
VALID_STORAGE_PROVIDERS = ("local", "r2", "google_drive", "supabase")

BANNER_DEFAULT_PALETTES: dict[str, dict[str, str]] = {
    "royal_purple_gold": {
        "background": "#241238",
        "primary": "#513078",
        "accent": "#C8A45D",
        "text": "#F8F5EF",
        "border": "#C8A45D",
    },
    "wisteria": {
        "background": "#e5e5ee",
        "primary": "#f5e4eb",
        "accent": "#3f354e",
        "text": "#2e2940",
        "border": "#8a7c98",
    },
    "olive": {
        "background": "#dce2d4",
        "primary": "#eef0e8",
        "accent": "#3d4a3a",
        "text": "#2f3a2d",
        "border": "#7d8c77",
    },
    "midnight": {
        "background": "#393046",
        "primary": "#635274",
        "accent": "#f1e8d7",
        "text": "#f5eee0",
        "border": "#c7a86a",
    },
    "rose": {
        "background": "#f3dce0",
        "primary": "#fbede8",
        "accent": "#684b58",
        "text": "#4c3440",
        "border": "#b58d99",
    },
    "ivory": {
        "background": "#efe7d6",
        "primary": "#fbf8f0",
        "accent": "#665239",
        "text": "#453624",
        "border": "#b39b71",
    },
    "modern": {
        "background": "#e6e2ed",
        "primary": "#f7f4f7",
        "accent": "#40364f",
        "text": "#292234",
        "border": "#7f7293",
    },
    "temple": {
        "background": "#fbf6ee",
        "primary": "#5a1f42",
        "accent": "#c6933c",
        "text": "#3a1530",
        "border": "#c6933c",
    },
}

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PIN_REGEX = re.compile(r"^\d{4}$")


def _clamp_float(val: Any, lo: float, hi: float, default: float) -> float:
    if isinstance(val, bool) or val is None:
        return default
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return max(lo, min(hi, num))


def _clamp_int(val: Any, lo: int, hi: int, default: int) -> int:
    if isinstance(val, bool) or val is None:
        return default
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return max(lo, min(hi, int(round(num))))


def default_banner_config(function_type: str = "Celebration", partial: dict[str, Any] | None = None) -> dict[str, Any]:
    """Merge partial banner config into a complete canonical BannerConfig dictionary."""
    raw = dict(partial or {})
    template = raw.get("template") or "royal_purple_gold"
    if template not in VALID_BANNER_TEMPLATES:
        template = "royal_purple_gold"

    palette_defaults = dict(BANNER_DEFAULT_PALETTES[template])
    if isinstance(raw.get("palette"), dict):
        for k, v in raw["palette"].items():
            if isinstance(v, str) and v.strip():
                palette_defaults[k] = v.strip()

    font_style = raw.get("font_style") or "script"
    if font_style not in VALID_FONT_STYLES:
        font_style = "script"

    paper_size = raw.get("paper_size") or "A3"
    if paper_size not in VALID_PAPER_SIZES:
        paper_size = "A3"

    custom_lines: list[str] = []
    raw_lines = raw.get("custom_lines")
    if isinstance(raw_lines, list):
        for item in raw_lines:
            if isinstance(item, str):
                cleaned = item.strip()[:80].strip()
                if cleaned:
                    custom_lines.append(cleaned)
                    if len(custom_lines) >= 4:
                        break

    return {
        "template": template,
        "palette": palette_defaults,
        "instruction": raw.get("instruction") or "Scan here, get your photos",
        "tagline": raw.get("tagline") or "Capture · Cherish · Relive",
        "event_label": raw.get("event_label") or function_type,
        "font_style": font_style,
        "show_short_url": bool(raw.get("show_short_url", True)),
        "kicker": raw.get("kicker") or "A celebration of togetherness",
        "footer_subline": raw.get("footer_subline") or "Your moments, gathered in one place",
        "border_intensity": raw.get("border_intensity") or "medium",
        "paper_size": paper_size,
        "qr_scale": _clamp_float(raw.get("qr_scale"), 0.6, 1.5, 1.0),
        "qr_offset_x": _clamp_int(raw.get("qr_offset_x"), -120, 120, 0),
        "qr_offset_y": _clamp_int(raw.get("qr_offset_y"), -120, 120, 0),
        "title_scale": _clamp_float(raw.get("title_scale"), 0.7, 1.4, 1.0),
        "custom_lines": custom_lines,
    }


def default_guest_page_config(partial: dict[str, Any] | None = None) -> dict[str, Any]:
    """Merge partial guest page config into a complete canonical GuestPageConfig dictionary."""
    raw = dict(partial or {})
    bg_preset = raw.get("background_preset") or "royal_purple_gold"
    if bg_preset not in VALID_GUEST_BG_PRESETS:
        bg_preset = "royal_purple_gold"

    text_order = raw.get("text_order") or "names_first"
    if text_order not in VALID_TEXT_ORDERS:
        text_order = "names_first"

    notice_mode = raw.get("notice_mode") or "auto"
    if notice_mode not in VALID_NOTICE_MODES:
        notice_mode = "auto"

    custom_bg = raw.get("custom_background_url")
    if isinstance(custom_bg, str):
        custom_bg = custom_bg.strip() or None
    else:
        custom_bg = None

    manual_text = raw.get("notice_manual_text")
    manual_text_str = manual_text if isinstance(manual_text, str) else ""

    return {
        "background_preset": bg_preset,
        "custom_background_url": custom_bg,
        "text_order": text_order,
        "welcome_heading": (raw.get("welcome_heading") or "Find your moments").strip() if isinstance(raw.get("welcome_heading"), str) else "Find your moments",
        "welcome_body": (raw.get("welcome_body") or "Take a quick selfie with explicit consent to see every photo and video you appear in.").strip()
        if isinstance(raw.get("welcome_body"), str)
        else "Take a quick selfie with explicit consent to see every photo and video you appear in.",
        "cta_label": (raw.get("cta_label") or "Find my photos").strip() if isinstance(raw.get("cta_label"), str) else "Find my photos",
        "notice_enabled": bool(raw.get("notice_enabled", True)),
        "notice_mode": notice_mode,
        "notice_manual_text": manual_text_str,
    }


def build_guest_url(slug: str) -> str:
    origin = get_settings().frontend_origin.rstrip("/")
    return f"{origin}/e/{slug}"


# ----------------------------------------------------------------------------
# Request Models
# ----------------------------------------------------------------------------


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        v = v.strip().lower()
        if not EMAIL_REGEX.match(v):
            raise ValueError("Invalid email address format")
        return v

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Full name cannot be empty")
        return v


class LoginRequest(BaseModel):
    email: str
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _clean_email(cls, v: str) -> str:
        return v.strip().lower()


class DemoSessionRequest(BaseModel):
    preset: Literal["bhargav-divya"] = "bhargav-divya"


class CreateEventRequest(BaseModel):
    title: str = Field(min_length=1, max_length=140)
    function_type: str = Field(min_length=1, max_length=80)
    custom_function_label: str | None = Field(default=None, max_length=80)
    host_name: str = Field(min_length=1, max_length=120)
    event_date: str | None = Field(default=None, max_length=32)
    venue: str | None = Field(default=None, max_length=200)
    welcome_line: str | None = Field(default=None, max_length=280)
    event_state: Literal["upcoming", "live", "completed", "archived"] = "live"
    publish_state: Literal["draft", "published", "deactivated"] = "published"
    cross_event_archive_enabled: bool = False
    banner_config_json: dict[str, Any] | None = None
    guest_page_config_json: dict[str, Any] | None = None
    public_link_enabled: bool = True
    face_search_enabled: bool = True
    gallery_browse_enabled: bool = False
    strict_face_isolation: bool = True
    pin: str | None = None
    storage_provider: Literal["local", "r2", "google_drive", "supabase"] = "local"
    retention_days: int = Field(default=30, ge=1, le=3650)

    @field_validator("pin")
    @classmethod
    def _validate_pin(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        v = v.strip()
        if not PIN_REGEX.match(v):
            raise ValueError("PIN must be exactly 4 digits")
        return v


class UpdateEventRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=140)
    function_type: str | None = Field(default=None, min_length=1, max_length=80)
    custom_function_label: str | None = Field(default=None, max_length=80)
    host_name: str | None = Field(default=None, min_length=1, max_length=120)
    event_date: str | None = Field(default=None, max_length=32)
    venue: str | None = Field(default=None, max_length=200)
    welcome_line: str | None = Field(default=None, max_length=280)
    status: Literal[
        "draft",
        "qr_ready",
        "awaiting_upload",
        "uploading",
        "processing",
        "ready",
        "archived",
        "expired",
    ] | None = None
    event_state: Literal["upcoming", "live", "completed", "archived"] | None = None
    publish_state: Literal["draft", "published", "deactivated"] | None = None
    cross_event_archive_enabled: bool | None = None
    banner_config_json: dict[str, Any] | None = None
    guest_page_config_json: dict[str, Any] | None = None
    public_link_enabled: bool | None = None
    face_search_enabled: bool | None = None
    gallery_browse_enabled: bool | None = None
    strict_face_isolation: bool | None = None
    pin: str | None = None
    storage_provider: Literal["local", "r2", "google_drive", "supabase"] | None = None
    drive_folder_id: str | None = Field(default=None, max_length=256, pattern=r"^[A-Za-z0-9_-]+$")
    retention_days: int | None = Field(default=None, ge=1, le=3650)

    @field_validator("pin")
    @classmethod
    def _validate_pin(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return v
        v = v.strip()
        if not PIN_REGEX.match(v):
            raise ValueError("PIN must be exactly 4 digits or empty to clear")
        return v


class CreateInviteRequest(BaseModel):
    photographer_name: str = Field(min_length=1, max_length=120)
    photographer_email: str | None = Field(default=None, max_length=200)
    expires_in_hours: int = Field(default=72, ge=1, le=720)

    @field_validator("photographer_email")
    @classmethod
    def _validate_email(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        v = v.strip().lower()
        if not EMAIL_REGEX.match(v):
            raise ValueError("Invalid photographer email format")
        return v


class VerifyPhotographerTokenRequest(BaseModel):
    invite_token: str = Field(min_length=8, max_length=256)


class CreateUploadBatchRequest(BaseModel):
    label: str = Field(min_length=1, max_length=160)
    source_type: Literal["web_uppy", "folder_watcher", "direct_api"] = "web_uppy"
    source_path_hint: str | None = Field(default=None, max_length=300)
    total_files: int = Field(default=0, ge=0)
    total_bytes: int = Field(default=0, ge=0)


class InitChunkedUploadRequest(BaseModel):
    batch_id: str | None = None
    original_filename: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(min_length=3, max_length=64)
    file_size_bytes: int = Field(gt=0)
    sha256_checksum: str = Field(min_length=64, max_length=64)
    total_chunks: int = Field(ge=1, le=10000)
    chunk_size_bytes: int | None = Field(default=None, gt=0)

    @field_validator("sha256_checksum")
    @classmethod
    def _validate_sha256(cls, v: str) -> str:
        v = v.strip().lower()
        if not re.fullmatch(r"[0-9a-f]{64}", v):
            raise ValueError("sha256_checksum must be 64 lowercase hex characters")
        return v


class CompleteChunkedUploadRequest(BaseModel):
    sha256_checksum: str | None = None


class RetryProcessingRequest(BaseModel):
    media_ids: list[str] | None = None
    batch_id: str | None = None


class VerifyGuestPinRequest(BaseModel):
    pin: str

    @field_validator("pin")
    @classmethod
    def _validate_pin(cls, v: str) -> str:
        v = v.strip()
        if not PIN_REGEX.match(v):
            raise ValueError("PIN must be exactly 4 digits")
        return v


class GuestDownloadZipRequest(BaseModel):
    search_token: str | None = None
    media_ids: list[str] | None = None


class GoogleDriveAuthUrlRequest(BaseModel):
    redirect_uri: str | None = None


class GoogleDriveCallbackRequest(BaseModel):
    code: str = Field(min_length=1)
    state: str = Field(min_length=1)
    redirect_uri: str | None = None


class BackupSyncRequest(BaseModel):
    target_provider: Literal["r2", "google_drive", "local", "supabase"] = "google_drive"
    drive_folder_name: str | None = Field(default=None, max_length=160)


# ----------------------------------------------------------------------------
# DTO Serialization Helpers
# ----------------------------------------------------------------------------


class ORMSerializable(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def user_to_dto(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "is_demo": bool(user.is_demo),
        "google_drive_connected": bool(user.google_drive_connected),
        "google_drive_email": user.google_drive_email,
        "storage_quota_bytes": int(user.storage_quota_bytes),
        "storage_used_bytes": int(user.storage_used_bytes),
        "created_at": format_utc_iso(user.created_at),
        "updated_at": format_utc_iso(user.updated_at),
    }


def event_stats_dict(
    *,
    total_assets: int = 0,
    ready_photos: int = 0,
    ready_videos: int = 0,
    processing_assets: int = 0,
    failed_assets: int = 0,
    faces_indexed: int = 0,
    search_sessions_count: int = 0,
    downloads_count: int = 0,
    storage_used_bytes: int = 0,
) -> dict[str, Any]:
    return {
        "total_assets": total_assets,
        "ready_photos": ready_photos,
        "ready_videos": ready_videos,
        "processing_assets": processing_assets,
        "failed_assets": failed_assets,
        "faces_indexed": faces_indexed,
        "search_sessions_count": search_sessions_count,
        "downloads_count": downloads_count,
        "storage_used_bytes": storage_used_bytes,
    }


def event_to_summary_dto(event: Event, stats: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": event.id,
        "owner_user_id": event.owner_user_id,
        "slug": event.slug,
        "title": event.title,
        "function_type": event.function_type,
        "custom_function_label": event.custom_function_label,
        "host_name": event.host_name,
        "event_date": event.event_date,
        "venue": event.venue,
        "welcome_line": event.welcome_line,
        "status": event.status,
        "event_state": event.event_state or "live",
        "publish_state": event.publish_state or "published",
        "cross_event_archive_enabled": bool(event.cross_event_archive_enabled),
        "banner_config_json": event.banner_config_json,
        "guest_page_config_json": default_guest_page_config(event.guest_page_config_json),
        "public_link_enabled": bool(event.public_link_enabled),
        "face_search_enabled": bool(event.face_search_enabled),
        "gallery_browse_enabled": bool(event.gallery_browse_enabled),
        "strict_face_isolation": bool(event.strict_face_isolation),
        "pin_required": bool(event.pin_hash),
        "storage_provider": event.storage_provider,
        "drive_folder_id": event.drive_folder_id,
        "drive_folder_name": event.drive_folder_name,
        "retention_days": int(event.retention_days),
        "expires_at": format_utc_iso(event.expires_at),
        "qr_version": int(event.qr_version),
        "qr_rotated_at": format_utc_iso(event.qr_rotated_at),
        "guest_url": build_guest_url(event.slug),
        "stats": stats,
        "created_at": format_utc_iso(event.created_at),
        "updated_at": format_utc_iso(event.updated_at),
    }


def guest_event_info_dto(event: Event, *, pin_verified: bool = True) -> dict[str, Any]:
    """Build sanitized GuestEventInfoDTO for guest landing & archive group results."""
    return {
        "id": event.id,
        "slug": event.slug,
        "title": event.title,
        "function_type": event.function_type,
        "custom_function_label": event.custom_function_label,
        "host_name": event.host_name,
        "event_date": event.event_date,
        "venue": event.venue,
        "welcome_line": event.welcome_line,
        "status": event.status,
        "event_state": event.event_state or "live",
        "publish_state": event.publish_state or "published",
        "cross_event_archive_enabled": bool(event.cross_event_archive_enabled),
        "banner_config_json": event.banner_config_json,
        "guest_page_config_json": default_guest_page_config(event.guest_page_config_json),
        "face_search_enabled": bool(event.face_search_enabled),
        "gallery_browse_enabled": bool(event.gallery_browse_enabled),
        "strict_face_isolation": bool(event.strict_face_isolation),
        "pin_required": bool(event.pin_hash),
        "pin_verified": pin_verified,
    }


def effective_notice_dict(
    event: Event,
    *,
    ready_media_count: int,
    pending_media_count: int,
) -> dict[str, Any]:
    """Derive truthful EffectiveGuestNoticeDTO from guest_page_config_json and real processing counts."""
    cfg = default_guest_page_config(event.guest_page_config_json)
    if not cfg.get("notice_enabled", True):
        return {
            "enabled": False,
            "text": None,
            "tone": "info",
            "source": "auto",
        }

    notice_mode = cfg.get("notice_mode", "auto")
    if notice_mode == "manual":
        manual_text = str(cfg.get("notice_manual_text") or "").strip()
        if manual_text:
            return {
                "enabled": True,
                "text": manual_text,
                "tone": "info",
                "source": "manual",
            }

    # Auto mode: strictly reflect actual pipeline state; NEVER report ready while pending > 0
    if pending_media_count > 0:
        return {
            "enabled": True,
            "text": "More photos are being uploaded and indexed. Check back shortly.",
            "tone": "processing",
            "source": "auto",
        }

    if ready_media_count > 0:
        text = (
            "Archive updated — all memories are ready for face search."
            if (event.event_state or "live") == "archived"
            else "Your gallery is ready — scan your face to view your photos."
        )
        return {
            "enabled": True,
            "text": text,
            "tone": "ready",
            "source": "auto",
        }

    return {
        "enabled": True,
        "text": "Event QR is active — awaiting the first photo upload batch.",
        "tone": "info",
        "source": "auto",
    }


def member_to_dto(member: EventMember) -> dict[str, Any]:
    return {
        "id": member.id,
        "event_id": member.event_id,
        "user_id": member.user_id,
        "role": member.role,
        "photographer_name": member.photographer_name,
        "photographer_email": member.photographer_email,
        "invite_token_hint": member.invite_token_hint,
        "status": member.status,
        "expires_at": format_utc_iso(member.expires_at),
        "accepted_at": format_utc_iso(member.accepted_at),
        "last_used_at": format_utc_iso(member.last_used_at),
        "revoked_at": format_utc_iso(member.revoked_at),
        "created_at": format_utc_iso(member.created_at),
    }


def batch_to_dto(batch: UploadBatch) -> dict[str, Any]:
    return {
        "id": batch.id,
        "event_id": batch.event_id,
        "uploaded_by_user_id": batch.uploaded_by_user_id,
        "event_member_id": batch.event_member_id,
        "label": batch.label,
        "source_type": batch.source_type,
        "source_path_hint": batch.source_path_hint,
        "status": batch.status,
        "total_files": int(batch.total_files),
        "uploaded_files": int(batch.uploaded_files),
        "verified_files": int(batch.verified_files),
        "indexed_files": int(batch.indexed_files),
        "duplicate_files": int(batch.duplicate_files),
        "failed_files": int(batch.failed_files),
        "total_bytes": int(batch.total_bytes),
        "created_at": format_utc_iso(batch.created_at),
        "updated_at": format_utc_iso(batch.updated_at),
        "completed_at": format_utc_iso(batch.completed_at),
    }


def media_to_dto(asset: MediaAsset) -> dict[str, Any]:
    return {
        "id": asset.id,
        "event_id": asset.event_id,
        "batch_id": asset.batch_id,
        "media_type": asset.media_type,
        "original_filename": asset.original_filename,
        "mime_type": asset.mime_type,
        "file_size_bytes": int(asset.file_size_bytes),
        "sha256_checksum": asset.sha256_checksum,
        "storage_provider": asset.storage_provider,
        "drive_file_id": asset.drive_file_id,
        "width": asset.width,
        "height": asset.height,
        "duration_ms": asset.duration_ms,
        "captured_at": format_utc_iso(asset.captured_at),
        "processing_status": asset.processing_status,
        "processing_error": asset.processing_error,
        "retry_count": int(asset.retry_count),
        "face_count": int(asset.face_count),
        "indexed_at": format_utc_iso(asset.indexed_at),
        "created_at": format_utc_iso(asset.created_at),
        "updated_at": format_utc_iso(asset.updated_at),
    }


def guest_media_to_dto(
    asset: MediaAsset,
    *,
    slug: str,
    search_token: str | None = None,
    similarity_score: float | None = None,
    matched_frames_ms: list[int] | None = None,
) -> dict[str, Any]:
    """Build sanitized GuestMediaItemDTO (no storage keys, checksums, EXIF GPS, or embeddings)."""
    token_qs = f"?search_token={search_token}" if search_token else ""
    frames = (matched_frames_ms or []) if asset.media_type == "video" else []
    return {
        "id": asset.id,
        "event_id": asset.event_id,
        "media_type": asset.media_type,
        "original_filename": asset.original_filename,
        "mime_type": asset.mime_type,
        "file_size_bytes": int(asset.file_size_bytes),
        "width": asset.width,
        "height": asset.height,
        "duration_ms": asset.duration_ms,
        "captured_at": format_utc_iso(asset.captured_at),
        "similarity_score": round(similarity_score, 4) if similarity_score is not None else None,
        "matched_frames_ms": frames,
        "thumbnail_url": f"/api/guest/e/{slug}/media/{asset.id}/thumbnail{token_qs}",
        "download_url": f"/api/guest/e/{slug}/media/{asset.id}/download{token_qs}",
    }


def search_session_to_dto(session: SearchSession) -> dict[str, Any]:
    return {
        "id": session.id,
        "event_id": session.event_id,
        "precision_mode": session.precision_mode,
        "similarity_threshold_used": float(session.similarity_threshold_used),
        "match_count": int(session.match_count),
        "expires_at": format_utc_iso(session.expires_at),
        "created_at": format_utc_iso(session.created_at),
    }


def activity_to_dto(log: ActivityLog) -> dict[str, Any]:
    return {
        "id": log.id,
        "event_id": log.event_id,
        "actor_user_id": log.actor_user_id,
        "actor_role": log.actor_role,
        "action": log.action,
        "resource_type": log.resource_type,
        "resource_id": log.resource_id,
        "metadata_json": log.metadata_json or {},
        "created_at": format_utc_iso(log.created_at),
    }
