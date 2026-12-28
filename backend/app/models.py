"""SQLAlchemy 2.x ORM models matching all 9 canonical SnapSphere tables."""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects import postgresql as pg_dialect
from sqlalchemy.types import TypeDecorator, UserDefinedType
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    """Return lowercase hyphenated UUIDv4 string."""
    return str(uuid.uuid4())


def format_utc_iso(dt: datetime | None) -> str | None:
    """Format a datetime as canonical ISO-8601 UTC string."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


class UUIDVariant(TypeDecorator[str]):
    """Uses native UUID in PostgreSQL and String(36) in SQLite."""

    impl = String(36)
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(pg_dialect.UUID(as_uuid=False))
        return dialect.type_descriptor(String(36))

    def process_bind_param(self, value: Any, dialect: Any) -> str | None:
        if value is None:
            return None
        return str(value)

    def process_result_value(self, value: Any, dialect: Any) -> str | None:
        if value is None:
            return None
        return str(value)


class UTCDateTimeText(TypeDecorator[datetime]):
    """Uses native TIMESTAMPTZ in PostgreSQL and ISO-8601 Text in SQLite."""

    impl = Text
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(pg_dialect.TIMESTAMP(timezone=True))
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value: datetime | str | None, dialect: Any) -> datetime | str | None:
        if value is None:
            return None
        if dialect.name == "postgresql":
            if isinstance(value, str):
                normalized = value.replace("Z", "+00:00") if value.endswith("Z") else value
                dt = datetime.fromisoformat(normalized)
                return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
            return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        if isinstance(value, str):
            return value
        return format_utc_iso(value)

    def process_result_value(self, value: datetime | str | None, dialect: Any) -> datetime | None:
        if value is None:
            return None
        if isinstance(value, datetime):
            return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        normalized = value.replace("Z", "+00:00") if value.endswith("Z") else value
        dt = datetime.fromisoformat(normalized)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


class DateStringVariant(TypeDecorator[str]):
    """Uses native DATE in PostgreSQL and YYYY-MM-DD Text in SQLite."""

    impl = Text
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(pg_dialect.DATE())
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value: date | str | None, dialect: Any) -> date | str | None:
        if value is None:
            return None
        if isinstance(value, str):
            cleaned = value.strip()
            if not cleaned:
                return None
            if dialect.name == "postgresql":
                return date.fromisoformat(cleaned[:10])
            return cleaned
        if dialect.name == "postgresql":
            return value
        return value.isoformat()

    def process_result_value(self, value: date | str | None, dialect: Any) -> str | None:
        if value is None:
            return None
        if isinstance(value, date):
            return value.isoformat()
        return str(value)


class JSONText(TypeDecorator[Any]):
    """Uses native JSONB in PostgreSQL and serialized JSON Text in SQLite."""

    impl = Text
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(pg_dialect.JSONB(astext_type=Text()))
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        if dialect.name == "postgresql":
            if isinstance(value, str):
                return json.loads(value)
            return value
        if isinstance(value, str):
            return value
        return json.dumps(value, separators=(",", ":"), ensure_ascii=False)

    def process_result_value(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        if isinstance(value, (dict, list)):
            return value
        return json.loads(value)


class ExtensionsVectorType(UserDefinedType[Any]):
    """PostgreSQL vector(N) bound to Supabase extensions.vector(N)."""

    cache_ok = True

    def __init__(self, dim: int = 128) -> None:
        self.dim = dim

    def get_col_spec(self, **_kw: Any) -> str:
        return f"extensions.vector({self.dim})"


class Vector128Variant(TypeDecorator[Any]):
    """Stores 128-d pgvector in PostgreSQL and nullable placeholder in SQLite."""

    impl = LargeBinary
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(ExtensionsVectorType(128))
        return dialect.type_descriptor(LargeBinary())

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        if dialect.name == "postgresql":
            if isinstance(value, str):
                return value
            return "[" + ",".join(f"{float(v):.8f}" for v in value) + "]"
        if isinstance(value, (bytes, bytearray)):
            return bytes(value)
        return None

    def process_result_value(self, value: Any, dialect: Any) -> Any:
        return value


class User(Base):
    """1. users — Registered hosts, admins, and optional linked accounts."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    email: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    full_name: Mapped[str] = mapped_column(Text, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    role: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="host",
    )
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    google_drive_connected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    google_drive_email: Mapped[str | None] = mapped_column(Text, nullable=True)
    google_drive_refresh_token_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    google_drive_token_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    storage_quota_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=10 * 1024 * 1024 * 1024)
    storage_used_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now, onupdate=utc_now)

    __table_args__ = (
        CheckConstraint("role IN ('host', 'photographer', 'admin')", name="chk_users_role"),
        CheckConstraint("storage_quota_bytes >= 0", name="chk_users_quota_nonneg"),
        CheckConstraint("storage_used_bytes >= 0", name="chk_users_used_nonneg"),
    )

    events: Mapped[list["Event"]] = relationship(
        "Event",
        back_populates="owner",
        cascade="all, delete-orphan",
    )


DEFAULT_GUEST_PAGE_CONFIG_JSON: dict[str, Any] = {
    "background_preset": "royal_purple_gold",
    "custom_background_url": None,
    "text_order": "names_first",
    "welcome_heading": "Find your moments",
    "welcome_body": "Take a quick selfie with explicit consent to see every photo and video you appear in.",
    "cta_label": "Find my photos",
    "notice_enabled": True,
    "notice_mode": "auto",
    "notice_manual_text": "",
}


class Event(Base):
    """2. events — Event container for QR route, banner, media, face policy & storage."""

    __tablename__ = "events"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    owner_user_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    slug: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    function_type: Mapped[str] = mapped_column(Text, nullable=False)
    custom_function_label: Mapped[str | None] = mapped_column(Text, nullable=True)
    host_name: Mapped[str] = mapped_column(Text, nullable=False)
    event_date: Mapped[str | None] = mapped_column(DateStringVariant, nullable=True)
    venue: Mapped[str | None] = mapped_column(Text, nullable=True)
    welcome_line: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="qr_ready")
    event_state: Mapped[str] = mapped_column(String(32), nullable=False, default="live")
    publish_state: Mapped[str] = mapped_column(String(32), nullable=False, default="published")
    cross_event_archive_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    banner_config_json: Mapped[dict[str, Any]] = mapped_column(JSONText, nullable=False)
    guest_page_config_json: Mapped[dict[str, Any]] = mapped_column(
        JSONText,
        nullable=False,
        default=lambda: dict(DEFAULT_GUEST_PAGE_CONFIG_JSON),
    )
    public_link_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    face_search_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    gallery_browse_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    strict_face_isolation: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    pin_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    storage_provider: Mapped[str] = mapped_column(String(32), nullable=False, default="local")
    drive_folder_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    drive_folder_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    retention_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    qr_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    qr_rotated_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now, onupdate=utc_now)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)

    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'qr_ready', 'awaiting_upload', 'uploading', 'processing', 'ready', 'archived', 'expired')",
            name="chk_events_status",
        ),
        CheckConstraint(
            "event_state IN ('upcoming', 'live', 'completed', 'archived')",
            name="chk_events_event_state",
        ),
        CheckConstraint(
            "publish_state IN ('draft', 'published', 'deactivated')",
            name="chk_events_publish_state",
        ),
        CheckConstraint(
            "storage_provider IN ('local', 'r2', 'google_drive', 'supabase')",
            name="chk_events_storage_provider",
        ),
        CheckConstraint("retention_days BETWEEN 1 AND 3650", name="chk_events_retention_days"),
        Index("idx_events_owner", "owner_user_id"),
        Index("idx_events_slug", "slug"),
        Index(
            "idx_events_archive_published",
            "owner_user_id",
            "publish_state",
            "cross_event_archive_enabled",
        ),
    )

    owner: Mapped["User"] = relationship("User", back_populates="events")
    members: Mapped[list["EventMember"]] = relationship(
        "EventMember",
        back_populates="event",
        cascade="all, delete-orphan",
    )
    batches: Mapped[list["UploadBatch"]] = relationship(
        "UploadBatch",
        back_populates="event",
        cascade="all, delete-orphan",
    )
    media_assets: Mapped[list["MediaAsset"]] = relationship(
        "MediaAsset",
        back_populates="event",
        cascade="all, delete-orphan",
    )
    search_sessions: Mapped[list["SearchSession"]] = relationship(
        "SearchSession",
        back_populates="event",
        cascade="all, delete-orphan",
    )


class EventMember(Base):
    """3. event_members — Host membership & revocable event-scoped photographer invites."""

    __tablename__ = "event_members"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    photographer_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    photographer_email: Mapped[str | None] = mapped_column(Text, nullable=True)
    invite_token_hash: Mapped[str | None] = mapped_column(Text, nullable=True, unique=True)
    invite_token_hint: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    invited_by_user_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now, onupdate=utc_now)

    __table_args__ = (
        CheckConstraint("role IN ('host', 'photographer')", name="chk_event_members_role"),
        CheckConstraint("status IN ('pending', 'active', 'revoked', 'expired')", name="chk_event_members_status"),
        Index("idx_event_members_event", "event_id"),
        Index("idx_event_members_token_hash", "invite_token_hash"),
    )

    event: Mapped["Event"] = relationship("Event", back_populates="members")


class UploadBatch(Base):
    """4. upload_batches — Camera-card or folder upload batch tracking."""

    __tablename__ = "upload_batches"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    uploaded_by_user_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    event_member_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("event_members.id", ondelete="SET NULL"),
        nullable=True,
    )
    label: Mapped[str] = mapped_column(Text, nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, default="web_uppy")
    source_path_hint: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="created")
    total_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    uploaded_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    verified_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    indexed_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duplicate_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now, onupdate=utc_now)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)

    __table_args__ = (
        CheckConstraint("source_type IN ('web_uppy', 'folder_watcher', 'direct_api')", name="chk_batch_source"),
        CheckConstraint(
            "status IN ('created', 'uploading', 'processing', 'completed', 'partial_failure', 'failed', 'paused')",
            name="chk_batch_status",
        ),
        Index("idx_upload_batches_event", "event_id"),
    )

    event: Mapped["Event"] = relationship("Event", back_populates="batches")


class MediaAsset(Base):
    """5. media_assets — Original photos/videos, checksums, derivatives & CV pipeline state."""

    __tablename__ = "media_assets"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    batch_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("upload_batches.id", ondelete="SET NULL"),
        nullable=True,
    )
    uploaded_by_member_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("event_members.id", ondelete="SET NULL"),
        nullable=True,
    )
    media_type: Mapped[str] = mapped_column(String(16), nullable=False)
    original_filename: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(64), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256_checksum: Mapped[str] = mapped_column(Text, nullable=False)
    storage_provider: Mapped[str] = mapped_column(String(32), nullable=False, default="local")
    original_storage_key: Mapped[str] = mapped_column(Text, nullable=False)
    thumbnail_storage_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    preview_storage_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    drive_file_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    captured_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    exif_json: Mapped[dict[str, Any] | None] = mapped_column(JSONText, nullable=True)
    upload_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    uploaded_chunks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_chunks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    processing_status: Mapped[str] = mapped_column(String(32), nullable=False, default="created")
    processing_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    face_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    indexed_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now, onupdate=utc_now)

    __table_args__ = (
        CheckConstraint("media_type IN ('photo', 'video')", name="chk_media_type"),
        CheckConstraint("storage_provider IN ('local', 'r2', 'google_drive', 'supabase')", name="chk_media_storage_provider"),
        CheckConstraint(
            "processing_status IN ('created', 'uploading', 'uploaded', 'verified', 'deduplicated', "
            "'preview_generated', 'face_indexing', 'ready', 'retry_wait', 'failed')",
            name="chk_media_processing_status",
        ),
        UniqueConstraint("id", "event_id", name="uq_media_assets_id_event"),
        UniqueConstraint("event_id", "sha256_checksum", name="uq_media_assets_event_checksum"),
        Index("idx_media_assets_event_status", "event_id", "processing_status"),
        Index("idx_media_assets_batch", "batch_id"),
        Index("idx_media_assets_upload_id", "upload_id"),
    )

    event: Mapped["Event"] = relationship("Event", back_populates="media_assets")
    faces: Mapped[list["FaceOccurrence"]] = relationship(
        "FaceOccurrence",
        back_populates="media_asset",
        cascade="all, delete-orphan",
        overlaps="event",
    )


class FaceOccurrence(Base):
    """6. face_occurrences — Event-scoped 128-d float32 SFace embedding occurrences."""

    __tablename__ = "face_occurrences"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    media_id: Mapped[str] = mapped_column(UUIDVariant, nullable=False)
    face_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    embedding: Mapped[Any | None] = mapped_column(Vector128Variant, nullable=True)
    embedding_blob: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    embedding_dim: Mapped[int] = mapped_column(Integer, nullable=False, default=128)
    bbox_json: Mapped[dict[str, Any]] = mapped_column(JSONText, nullable=False)
    det_score: Mapped[float] = mapped_column(Float, nullable=False)
    quality_score: Mapped[float] = mapped_column(Float, nullable=False)
    frame_timestamp_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    model_version: Mapped[str] = mapped_column(Text, nullable=False, default="yunet_2023mar+sface_2021dec")
    preprocessing_version: Mapped[str] = mapped_column(Text, nullable=False, default="v1_align_112")
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)

    __table_args__ = (
        ForeignKeyConstraint(
            ["media_id", "event_id"],
            ["media_assets.id", "media_assets.event_id"],
            ondelete="CASCADE",
            name="fk_face_media_event",
        ),
        UniqueConstraint(
            "event_id",
            "media_id",
            "frame_timestamp_ms",
            "face_index",
            "model_version",
            name="uq_face_occurrence_idempotent",
        ),
        CheckConstraint("det_score >= 0.0 AND det_score <= 1.0", name="chk_face_det_score"),
        CheckConstraint("quality_score >= 0.0 AND quality_score <= 1.0", name="chk_face_quality_score"),
        CheckConstraint("frame_timestamp_ms >= 0", name="chk_face_frame_ts"),
        Index("idx_face_occurrences_event_media", "event_id", "media_id"),
    )

    media_asset: Mapped["MediaAsset"] = relationship(
        "MediaAsset",
        back_populates="faces",
        overlaps="event",
    )


class SearchSession(Base):
    """7. search_sessions — Scoped guest face-search grant; never stores raw selfie bytes."""

    __tablename__ = "search_sessions"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    search_token_hash: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    consent_given: Mapped[bool] = mapped_column(Boolean, nullable=False)
    consent_timestamp: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)
    consent_version: Mapped[str] = mapped_column(Text, nullable=False, default="v1")
    precision_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="strict")
    similarity_threshold_used: Mapped[float] = mapped_column(Float, nullable=False)
    query_det_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    query_quality_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    model_version: Mapped[str] = mapped_column(Text, nullable=False, default="yunet_2023mar+sface_2021dec")
    matched_media_ids_json: Mapped[list[str]] = mapped_column(JSONText, nullable=False, default=list)
    scores_json: Mapped[dict[str, Any]] = mapped_column(JSONText, nullable=False, default=dict)
    match_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    client_ip_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)

    __table_args__ = (
        CheckConstraint("consent_given = TRUE", name="chk_search_consent"),
        CheckConstraint("precision_mode IN ('strict', 'balanced')", name="chk_search_precision"),
        Index("idx_search_sessions_event", "event_id"),
        Index("idx_search_sessions_expires", "expires_at"),
    )

    event: Mapped["Event"] = relationship("Event", back_populates="search_sessions")


class Download(Base):
    """8. downloads — Audit trail for single original & ZIP bundle downloads."""

    __tablename__ = "downloads"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    search_session_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("search_sessions.id", ondelete="SET NULL"),
        nullable=True,
    )
    download_type: Mapped[str] = mapped_column(String(32), nullable=False)
    media_ids_json: Mapped[list[str]] = mapped_column(JSONText, nullable=False, default=list)
    asset_count: Mapped[int] = mapped_column(Integer, nullable=False)
    total_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="completed")
    bundle_storage_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTimeText, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)

    __table_args__ = (
        CheckConstraint("download_type IN ('single_original', 'zip_bundle')", name="chk_download_type"),
        CheckConstraint(
            "status IN ('pending', 'streaming', 'completed', 'expired', 'failed')",
            name="chk_download_status",
        ),
        Index("idx_downloads_event", "event_id"),
    )


class ActivityLog(Base):
    """9. activity_logs — Event & system audit logs."""

    __tablename__ = "activity_logs"

    id: Mapped[str] = mapped_column(UUIDVariant, primary_key=True, default=new_uuid)
    event_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=True,
    )
    actor_user_id: Mapped[str | None] = mapped_column(
        UUIDVariant,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    resource_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    resource_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSONText, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTimeText, nullable=False, default=utc_now)

    __table_args__ = (
        CheckConstraint(
            "actor_role IN ('host', 'photographer', 'guest', 'admin', 'system')",
            name="chk_activity_actor_role",
        ),
        Index("idx_activity_logs_event_created", "event_id", "created_at"),
    )
