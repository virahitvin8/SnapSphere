"""Application configuration using pydantic-settings."""

from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
SNAPSPHERE_ROOT_DIR = BACKEND_DIR.parent
WORKSPACE_ROOT_DIR = SNAPSPHERE_ROOT_DIR.parent


class Settings(BaseSettings):
    """Runtime settings for the SnapSphere FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Core Server
    app_env: str = "development"
    app_debug: bool = False
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    frontend_origin: str = "http://localhost:5173"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000"

    # Database
    database_url: str = Field(
        default_factory=lambda: f"sqlite+aiosqlite:///{(BACKEND_DIR / 'data' / 'snapsphere.db').as_posix()}"
    )

    # Security & JWT (ephemeral random key generated in dev if not explicitly supplied)
    jwt_secret_key: str = Field(default_factory=lambda: secrets.token_urlsafe(48))
    jwt_algorithm: str = "HS256"
    host_token_expire_seconds: int = 86400
    photographer_token_expire_seconds: int = 43200
    pin_token_expire_seconds: int = 43200
    search_session_expire_hours: int = 24
    pbkdf2_iterations: int = 210_000

    # Rate limits (sliding window in memory)
    pin_rate_limit_max_attempts: int = 10
    pin_rate_limit_window_seconds: int = 60
    face_search_rate_limit_max_attempts: int = 30
    face_search_rate_limit_window_seconds: int = 60

    # Storage & Limits
    storage_provider_default: Literal["local", "r2", "google_drive"] = "local"
    storage_local_dir: Path = Field(default_factory=lambda: BACKEND_DIR / "storage")
    default_storage_quota_bytes: int = 10 * 1024 * 1024 * 1024  # 10 GB
    max_upload_file_bytes: int = 250 * 1024 * 1024  # 250 MB
    max_selfie_bytes: int = 10 * 1024 * 1024  # 10 MB
    chunk_size_bytes: int = 5 * 1024 * 1024  # 5 MB

    # Optional Cloudflare R2
    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket_name: str | None = None
    r2_endpoint_url: str | None = None
    r2_region: str = "auto"

    # Optional Google Drive OAuth (narrow drive.file scope)
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str = "http://localhost:5173/storage/drive-callback"
    google_drive_token_enc_key: str | None = None

    # Computer Vision (YuNet + SFace)
    cv_models_dir: Path = Field(default_factory=lambda: BACKEND_DIR / "models_cv")
    cv_strict_threshold: float = 0.42
    cv_balanced_threshold: float = 0.363
    cv_candidate_min_det_strict: float = 0.65
    cv_candidate_min_quality_strict: float = 0.35
    cv_candidate_min_det_balanced: float = 0.60
    cv_candidate_min_quality_balanced: float = 0.30
    cv_video_sample_fps: float = 1.0
    cv_video_max_frames: int = 180

    # Demo Seeding
    seed_demo_on_startup: bool = False

    @field_validator("storage_local_dir", "cv_models_dir", mode="before")
    @classmethod
    def _resolve_relative_path(cls, value: str | Path) -> Path:
        p = Path(value)
        if not p.is_absolute():
            return (BACKEND_DIR / p).resolve()
        return p.resolve()

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def resolved_database_url(self) -> str:
        url = self.database_url
        prefix = "sqlite+aiosqlite:///./"
        if url.startswith(prefix):
            rel = url[len(prefix) :]
            return f"sqlite+aiosqlite:///{(BACKEND_DIR / rel).as_posix()}"
        return url

    @property
    def demo_assets_dirs(self) -> list[Path]:
        return [
            WORKSPACE_ROOT_DIR / "SnapSphere_Prototype" / "assets",
            SNAPSPHERE_ROOT_DIR / "frontend" / "public" / "assets",
        ]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
