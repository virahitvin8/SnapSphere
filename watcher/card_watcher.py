#!/usr/bin/env python3
"""SnapSphere photographer card-reader / DCIM folder-watcher daemon.

Zero-dependency Python 3 standard-library CLI tool that watches a mounted SD
card, DCIM directory, or tethered shoot folder on Windows, macOS, or Linux,
computes SHA-256 checksums locally, avoids duplicates via a local SQLite state
database, uploads original JPG/PNG/MP4 media in resumable chunks with
exponential backoff retries, and prints live progress.

Note: An unplugged SD card cannot upload on its own — it must be connected to
a host computer (via card reader or tethered camera) with a network path to the
SnapSphere API server.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import http.client
import json
import logging
import math
import os
from pathlib import Path
import signal
import sqlite3
import sys
import threading
import time
from typing import Any, Callable, Optional
import urllib.error
import urllib.parse
import urllib.request


DEFAULT_API_URL = "http://127.0.0.1:8000"
DEFAULT_POLL_INTERVAL = 3.0
DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024  # 2 MiB
DEFAULT_STABLE_WAIT = 1.0
DEFAULT_MAX_STABILITY_CHECKS = 10
DEFAULT_MAX_RETRIES = 3
DEFAULT_RETRY_DELAY = 1.0
DEFAULT_REQUEST_TIMEOUT = 30.0
DEFAULT_STATE_DB_PATH = Path.home() / ".snapsphere_watcher" / "state.db"
ENV_TOKEN_KEY = "SNAPSPHERE_INVITE_TOKEN"
HASH_READ_BLOCK_SIZE = 1024 * 1024  # 1 MiB
MAX_CHUNKS_PER_UPLOAD = 10000
MAX_BATCH_LABEL_LEN = 160
MAX_SOURCE_PATH_HINT_LEN = 300
MAX_FILENAME_LEN = 255

EXTENSION_MIME_MAP: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".mp4": "video/mp4",
}

IGNORED_DIR_NAMES: frozenset[str] = frozenset(
    {
        ".trashes",
        ".spotlight-v100",
        ".fseventsd",
        ".temporaryitems",
        "__macosx",
        "$recycle.bin",
        "system volume information",
    }
)

RETRYABLE_HTTP_STATUS_CODES: frozenset[int] = frozenset(
    {408, 425, 429, 500, 502, 503, 504}
)


def utc_now_iso() -> str:
    """Return current UTC timestamp formatted as ISO-8601."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def mask_token(token: Optional[str]) -> str:
    """Return a masked token representation safe for terminal logs."""
    if not token:
        return "<unset>"
    if len(token) < 8:
        return "****"
    return f"***{token[-4:]}"


def format_bytes(num_bytes: int) -> str:
    """Format byte counts in human-readable IEC/decimal units."""
    if num_bytes < 1024:
        return f"{num_bytes} B"
    units = ("KB", "MB", "GB", "TB")
    value = float(num_bytes)
    for unit in units:
        value /= 1024.0
        if value < 1024.0 or unit == units[-1]:
            return f"{value:.2f} {unit}"
    return f"{num_bytes} B"


def compute_sha256(file_path: Path) -> str:
    """Stream-compute lowercase hex SHA-256 checksum for a file."""
    hasher = hashlib.sha256()
    with file_path.open("rb") as fh:
        while True:
            block = fh.read(HASH_READ_BLOCK_SIZE)
            if not block:
                break
            hasher.update(block)
    return hasher.hexdigest()


def is_ignored_relative_path(rel_path: Path) -> bool:
    """Return True if any path segment represents hidden/OS junk metadata."""
    parts = rel_path.parts
    if not parts:
        return True
    for folder in parts[:-1]:
        lower = folder.lower()
        if lower.startswith(".") or lower in IGNORED_DIR_NAMES:
            return True
    filename = parts[-1]
    if filename.startswith(".") or filename.startswith("._"):
        return True
    return False


class WatcherError(Exception):
    """Base error for card watcher operations."""


class AuthError(WatcherError):
    """Raised when invite token verification fails permanently."""


class InviteRevokedError(AuthError):
    """Raised when photographer invite token is revoked or expired."""


class ApiRequestError(WatcherError):
    """Structured API error returned from SnapSphere backend."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Optional[dict[str, Any]] = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(f"HTTP {status_code} [{code}]: {message}")
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}
        self.retryable = retryable

    @property
    def is_permanent_upload_error(self) -> bool:
        """Return True for client/validation upload errors that should not auto-retry."""
        return self.status_code in {400, 404, 410, 413, 415, 422}


@dataclass(frozen=True)
class WatcherConfig:
    """Runtime configuration for the photographer card watcher."""

    api_url: str
    token: str
    watch_dir: Path
    label: str
    interval: float = DEFAULT_POLL_INTERVAL
    once: bool = False
    chunk_size: int = DEFAULT_CHUNK_SIZE
    state_db: Path = DEFAULT_STATE_DB_PATH
    stable_wait: float = DEFAULT_STABLE_WAIT
    max_stability_checks: int = DEFAULT_MAX_STABILITY_CHECKS
    max_retries: int = DEFAULT_MAX_RETRIES
    retry_delay: float = DEFAULT_RETRY_DELAY
    request_timeout: float = DEFAULT_REQUEST_TIMEOUT
    verbose: bool = False


@dataclass
class AuthSession:
    """Event-scoped photographer JWT session from verify-token."""

    access_token: str
    event_id: str
    event_title: str
    expires_in: int
    member_id: Optional[str] = None


@dataclass
class FileRecord:
    """Checkpoint record stored per (event_id, sha256) in SQLite."""

    event_id: str
    sha256: str
    file_path: str
    original_filename: str
    mime_type: str
    file_size_bytes: int
    chunk_size_bytes: int
    total_chunks: int
    batch_id: Optional[str]
    upload_id: Optional[str]
    media_id: Optional[str]
    uploaded_chunks: list[int]
    status: str
    permanent_failure: bool
    last_error: Optional[str]
    created_at: str
    updated_at: str
    completed_at: Optional[str]


@dataclass
class PendingMediaFile:
    """Discovered stable media file ready for upload or resume."""

    path: Path
    original_filename: str
    mime_type: str
    file_size: int
    mtime_ns: int
    sha256: str


@dataclass
class ScanStats:
    """Counters summarizing one watch pass or full run."""

    discovered: int = 0
    uploaded: int = 0
    resumed: int = 0
    skipped_local: int = 0
    skipped_server: int = 0
    unstable_deferred: int = 0
    failed: int = 0
    batches_created: int = 0


@dataclass
class WatcherSummary:
    """Top-level result returned by CardWatcher.run()."""

    event_id: Optional[str] = None
    event_title: Optional[str] = None
    stats: ScanStats = field(default_factory=ScanStats)
    exit_code: int = 0
    aborted_reason: Optional[str] = None


class StateStore:
    """Local SQLite checkpoint store keyed by (event_id, sha256)."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._conn:
            self._conn.execute("PRAGMA journal_mode = WAL")
            self._conn.execute("PRAGMA foreign_keys = ON")
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS file_uploads (
                    event_id TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    original_filename TEXT NOT NULL,
                    mime_type TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL,
                    chunk_size_bytes INTEGER NOT NULL,
                    total_chunks INTEGER NOT NULL,
                    batch_id TEXT,
                    upload_id TEXT,
                    media_id TEXT,
                    uploaded_chunks_json TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL DEFAULT 'pending' CHECK (
                        status IN ('pending', 'uploading', 'completed', 'duplicate', 'failed')
                    ),
                    permanent_failure INTEGER NOT NULL DEFAULT 0 CHECK (permanent_failure IN (0, 1)),
                    last_error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    completed_at TEXT,
                    PRIMARY KEY (event_id, sha256)
                )
                """
            )
            self._conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_file_uploads_status
                ON file_uploads(event_id, status)
                """
            )
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS scanned_paths (
                    event_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL,
                    mtime_ns INTEGER NOT NULL,
                    sha256 TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (event_id, file_path)
                )
                """
            )

    def close(self) -> None:
        """Close the underlying SQLite connection cleanly."""
        self._conn.close()

    def __enter__(self) -> StateStore:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    @staticmethod
    def _row_to_record(row: sqlite3.Row) -> FileRecord:
        try:
            chunks = json.loads(row["uploaded_chunks_json"] or "[]")
        except json.JSONDecodeError:
            chunks = []
        return FileRecord(
            event_id=row["event_id"],
            sha256=row["sha256"],
            file_path=row["file_path"],
            original_filename=row["original_filename"],
            mime_type=row["mime_type"],
            file_size_bytes=int(row["file_size_bytes"]),
            chunk_size_bytes=int(row["chunk_size_bytes"]),
            total_chunks=int(row["total_chunks"]),
            batch_id=row["batch_id"],
            upload_id=row["upload_id"],
            media_id=row["media_id"],
            uploaded_chunks=[int(c) for c in chunks],
            status=row["status"],
            permanent_failure=bool(row["permanent_failure"]),
            last_error=row["last_error"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            completed_at=row["completed_at"],
        )

    def get_file_record(self, event_id: str, sha256: str) -> Optional[FileRecord]:
        """Fetch upload checkpoint for (event_id, sha256) if present."""
        cur = self._conn.execute(
            "SELECT * FROM file_uploads WHERE event_id = ? AND sha256 = ?",
            (event_id, sha256),
        )
        row = cur.fetchone()
        return self._row_to_record(row) if row is not None else None

    def get_cached_sha_for_unchanged_path(
        self,
        event_id: str,
        file_path: str,
        file_size: int,
        mtime_ns: int,
    ) -> Optional[str]:
        """Return cached SHA-256 if file path, size, and mtime_ns match."""
        cur = self._conn.execute(
            """
            SELECT sha256 FROM scanned_paths
            WHERE event_id = ? AND file_path = ? AND file_size_bytes = ? AND mtime_ns = ?
            """,
            (event_id, file_path, file_size, mtime_ns),
        )
        row = cur.fetchone()
        return str(row["sha256"]) if row is not None else None

    def record_scanned_path(
        self,
        event_id: str,
        file_path: str,
        file_size: int,
        mtime_ns: int,
        sha256: str,
    ) -> None:
        """Persist file metadata -> SHA-256 mapping to avoid unnecessary re-hashing."""
        now = utc_now_iso()
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO scanned_paths (
                    event_id, file_path, file_size_bytes, mtime_ns, sha256, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(event_id, file_path) DO UPDATE SET
                    file_size_bytes = excluded.file_size_bytes,
                    mtime_ns = excluded.mtime_ns,
                    sha256 = excluded.sha256,
                    updated_at = excluded.updated_at
                """,
                (event_id, file_path, file_size, mtime_ns, sha256, now),
            )

    def upsert_upload_session(
        self,
        *,
        event_id: str,
        sha256: str,
        file_path: str,
        original_filename: str,
        mime_type: str,
        file_size_bytes: int,
        chunk_size_bytes: int,
        total_chunks: int,
        batch_id: Optional[str],
        upload_id: Optional[str],
        media_id: Optional[str],
        uploaded_chunks: list[int],
        status: str,
        permanent_failure: bool = False,
        last_error: Optional[str] = None,
    ) -> None:
        """Insert or update an upload checkpoint row."""
        now = utc_now_iso()
        completed_at = now if status in ("completed", "duplicate") else None
        chunks_json = json.dumps(sorted(set(int(c) for c in uploaded_chunks)))
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO file_uploads (
                    event_id, sha256, file_path, original_filename, mime_type,
                    file_size_bytes, chunk_size_bytes, total_chunks, batch_id,
                    upload_id, media_id, uploaded_chunks_json, status,
                    permanent_failure, last_error, created_at, updated_at, completed_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(event_id, sha256) DO UPDATE SET
                    file_path = excluded.file_path,
                    original_filename = excluded.original_filename,
                    mime_type = excluded.mime_type,
                    file_size_bytes = excluded.file_size_bytes,
                    chunk_size_bytes = excluded.chunk_size_bytes,
                    total_chunks = excluded.total_chunks,
                    batch_id = COALESCE(excluded.batch_id, file_uploads.batch_id),
                    upload_id = excluded.upload_id,
                    media_id = COALESCE(excluded.media_id, file_uploads.media_id),
                    uploaded_chunks_json = excluded.uploaded_chunks_json,
                    status = excluded.status,
                    permanent_failure = excluded.permanent_failure,
                    last_error = excluded.last_error,
                    updated_at = excluded.updated_at,
                    completed_at = COALESCE(excluded.completed_at, file_uploads.completed_at)
                """,
                (
                    event_id,
                    sha256,
                    file_path,
                    original_filename,
                    mime_type,
                    file_size_bytes,
                    chunk_size_bytes,
                    total_chunks,
                    batch_id,
                    upload_id,
                    media_id,
                    chunks_json,
                    status,
                    1 if permanent_failure else 0,
                    last_error,
                    now,
                    now,
                    completed_at,
                ),
            )

    def mark_chunk_uploaded(
        self,
        event_id: str,
        sha256: str,
        chunk_index: int,
    ) -> list[int]:
        """Atomically append a confirmed chunk_index to the checkpoint row."""
        existing = self.get_file_record(event_id, sha256)
        chunks = set(existing.uploaded_chunks) if existing else set()
        chunks.add(int(chunk_index))
        sorted_chunks = sorted(chunks)
        now = utc_now_iso()
        with self._conn:
            self._conn.execute(
                """
                UPDATE file_uploads
                SET uploaded_chunks_json = ?, status = 'uploading', updated_at = ?, last_error = NULL
                WHERE event_id = ? AND sha256 = ?
                """,
                (json.dumps(sorted_chunks), now, event_id, sha256),
            )
        return sorted_chunks

    def mark_completed(
        self,
        event_id: str,
        sha256: str,
        *,
        media_id: Optional[str],
        status: str = "completed",
        uploaded_chunks: Optional[list[int]] = None,
    ) -> None:
        """Mark an upload as completed or server-deduplicated."""
        now = utc_now_iso()
        chunks_json = (
            json.dumps(sorted(set(int(c) for c in uploaded_chunks)))
            if uploaded_chunks is not None
            else None
        )
        with self._conn:
            if chunks_json is not None:
                self._conn.execute(
                    """
                    UPDATE file_uploads
                    SET status = ?,
                        media_id = COALESCE(?, media_id),
                        uploaded_chunks_json = ?,
                        permanent_failure = 0,
                        last_error = NULL,
                        updated_at = ?,
                        completed_at = COALESCE(completed_at, ?)
                    WHERE event_id = ? AND sha256 = ?
                    """,
                    (status, media_id, chunks_json, now, now, event_id, sha256),
                )
            else:
                self._conn.execute(
                    """
                    UPDATE file_uploads
                    SET status = ?,
                        media_id = COALESCE(?, media_id),
                        permanent_failure = 0,
                        last_error = NULL,
                        updated_at = ?,
                        completed_at = COALESCE(completed_at, ?)
                    WHERE event_id = ? AND sha256 = ?
                    """,
                    (status, media_id, now, now, event_id, sha256),
                )

    def mark_failed(
        self,
        event_id: str,
        sha256: str,
        error_message: str,
        *,
        permanent: bool = False,
    ) -> None:
        """Record failure state while preserving uploaded_chunks_json for resume."""
        now = utc_now_iso()
        with self._conn:
            self._conn.execute(
                """
                UPDATE file_uploads
                SET status = 'failed',
                    permanent_failure = ?,
                    last_error = ?,
                    updated_at = ?
                WHERE event_id = ? AND sha256 = ?
                """,
                (1 if permanent else 0, error_message, now, event_id, sha256),
            )


class SnapSphereClient:
    """Zero-dependency HTTP client for SnapSphere photographer upload endpoints."""

    def __init__(
        self,
        api_url: str,
        *,
        max_retries: int = DEFAULT_MAX_RETRIES,
        retry_delay: float = DEFAULT_RETRY_DELAY,
        timeout: float = DEFAULT_REQUEST_TIMEOUT,
        sleep_fn: Callable[[float], None] = time.sleep,
        logger: Optional[logging.Logger] = None,
    ) -> None:
        self.api_url = api_url.rstrip("/")
        self.max_retries = max(0, max_retries)
        self.retry_delay = max(0.0, retry_delay)
        self.timeout = max(1.0, timeout)
        self._sleep = sleep_fn
        self._logger = logger or logging.getLogger("snapsphere.watcher")

    @staticmethod
    def _parse_error_response(
        status_code: int, raw_body: bytes
    ) -> ApiRequestError:
        code = f"HTTP_{status_code}"
        message = f"Request failed with HTTP {status_code}"
        details: dict[str, Any] = {}
        if raw_body:
            text = raw_body.decode("utf-8", errors="replace")
            try:
                payload = json.loads(text)
            except json.JSONDecodeError:
                message = text[:300]
            else:
                if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
                    err = payload["error"]
                    code = str(err.get("code") or code)
                    message = str(err.get("message") or message)
                    raw_details = err.get("details")
                    if isinstance(raw_details, dict):
                        details = raw_details
                elif isinstance(payload, dict) and "detail" in payload:
                    message = str(payload["detail"])
        retryable = status_code in RETRYABLE_HTTP_STATUS_CODES
        return ApiRequestError(
            status_code=status_code,
            code=code,
            message=message,
            details=details,
            retryable=retryable,
        )

    def _send_once(
        self,
        method: str,
        path: str,
        *,
        body: Optional[bytes] = None,
        headers: Optional[dict[str, str]] = None,
    ) -> tuple[int, dict[str, Any]]:
        url = f"{self.api_url}{path}"
        req_headers = {"Accept": "application/json"}
        if headers:
            req_headers.update(headers)
        if body is not None and "Content-Length" not in req_headers:
            req_headers["Content-Length"] = str(len(body))

        request = urllib.request.Request(
            url=url,
            data=body,
            headers=req_headers,
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as resp:
                status_code = int(getattr(resp, "status", 200))
                raw = resp.read()
                parsed = json.loads(raw.decode("utf-8")) if raw else {}
                return status_code, parsed
        except urllib.error.HTTPError as exc:
            try:
                raw_err = exc.read()
            finally:
                exc.close()
            api_err = self._parse_error_response(int(exc.code), raw_err)
            if api_err.code == "INVITE_REVOKED_OR_EXPIRED":
                raise InviteRevokedError(api_err.message) from exc
            raise api_err from exc
        except (
            urllib.error.URLError,
            TimeoutError,
            ConnectionError,
            http.client.HTTPException,
            OSError,
        ) as exc:
            raise ApiRequestError(
                status_code=0,
                code="NETWORK_ERROR",
                message=str(exc),
                retryable=True,
            ) from exc

    def _request_with_retry(
        self,
        method: str,
        path: str,
        *,
        body: Optional[bytes] = None,
        headers: Optional[dict[str, str]] = None,
        context_label: str = "request",
    ) -> dict[str, Any]:
        attempt = 0
        while True:
            try:
                _, payload = self._send_once(
                    method, path, body=body, headers=headers
                )
                return payload
            except InviteRevokedError:
                raise
            except ApiRequestError as exc:
                if not exc.retryable or attempt >= self.max_retries:
                    raise
                delay = self.retry_delay * (2 ** attempt)
                attempt += 1
                self._logger.warning(
                    "Transient error on %s (%s); retry %d/%d in %.2fs",
                    context_label,
                    exc.code,
                    attempt,
                    self.max_retries,
                    delay,
                )
                if delay > 0:
                    self._sleep(delay)

    def _json_request(
        self,
        method: str,
        path: str,
        payload: Optional[dict[str, Any]] = None,
        *,
        access_token: Optional[str] = None,
        context_label: str = "api",
    ) -> dict[str, Any]:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        return self._request_with_retry(
            method,
            path,
            body=body,
            headers=headers,
            context_label=context_label,
        )

    def verify_invite_token(self, invite_token: str) -> AuthSession:
        """Exchange photographer invite token for event-scoped JWT."""
        try:
            data = self._json_request(
                "POST",
                "/api/photographer/verify-token",
                {"invite_token": invite_token},
                context_label="verify-token",
            )
        except ApiRequestError as exc:
            if exc.status_code in (401, 403, 404):
                raise AuthError(f"Token verification failed: {exc}") from exc
            raise

        access_token = data.get("access_token")
        event = data.get("event") or {}
        event_id = event.get("id")
        if not access_token or not event_id:
            raise AuthError("Malformed verify-token response: missing access_token or event.id")
        member = data.get("member") or {}
        return AuthSession(
            access_token=str(access_token),
            event_id=str(event_id),
            event_title=str(event.get("title") or event_id),
            expires_in=int(data.get("expires_in") or 43200),
            member_id=str(member["id"]) if member.get("id") else None,
        )

    def create_batch(
        self,
        session: AuthSession,
        *,
        label: str,
        source_path_hint: str,
        total_files: int,
        total_bytes: int,
    ) -> str:
        """Create an upload batch for newly discovered media files."""
        safe_label = (label or "Card Watcher")[:MAX_BATCH_LABEL_LEN]
        safe_hint = source_path_hint[-MAX_SOURCE_PATH_HINT_LEN:] if source_path_hint else None
        data = self._json_request(
            "POST",
            f"/api/uploads/{urllib.parse.quote(session.event_id, safe='')}/batch",
            {
                "label": safe_label,
                "source_type": "folder_watcher",
                "source_path_hint": safe_hint,
                "total_files": total_files,
                "total_bytes": total_bytes,
            },
            access_token=session.access_token,
            context_label="create-batch",
        )
        batch = data.get("batch") or {}
        batch_id = batch.get("id")
        if not batch_id:
            raise WatcherError("Server returned batch response without batch.id")
        return str(batch_id)

    def init_upload(
        self,
        session: AuthSession,
        *,
        batch_id: str,
        original_filename: str,
        mime_type: str,
        file_size_bytes: int,
        sha256_checksum: str,
        total_chunks: int,
        chunk_size_bytes: int,
    ) -> dict[str, Any]:
        """Initialize or resume an upload session with server-side SHA-256 dedup."""
        event_q = urllib.parse.quote(session.event_id, safe="")
        return self._json_request(
            "POST",
            f"/api/uploads/{event_q}/init",
            {
                "batch_id": batch_id,
                "original_filename": original_filename,
                "mime_type": mime_type,
                "file_size_bytes": file_size_bytes,
                "sha256_checksum": sha256_checksum,
                "total_chunks": total_chunks,
                "chunk_size_bytes": chunk_size_bytes,
            },
            access_token=session.access_token,
            context_label=f"init({original_filename})",
        )

    def upload_chunk(
        self,
        session: AuthSession,
        *,
        upload_id: str,
        chunk_index: int,
        chunk_data: bytes,
        filename_hint: str = "",
    ) -> dict[str, Any]:
        """Upload one binary chunk with exponential backoff retry."""
        event_q = urllib.parse.quote(session.event_id, safe="")
        upload_q = urllib.parse.quote(upload_id, safe="")
        path = f"/api/uploads/{event_q}/chunk/{upload_q}?chunk_index={int(chunk_index)}"
        headers = {
            "Authorization": f"Bearer {session.access_token}",
            "Content-Type": "application/octet-stream",
            "Content-Length": str(len(chunk_data)),
        }
        return self._request_with_retry(
            "PUT",
            path,
            body=chunk_data,
            headers=headers,
            context_label=f"chunk({filename_hint}#{chunk_index})",
        )

    def complete_upload(
        self,
        session: AuthSession,
        *,
        upload_id: str,
        sha256_checksum: str,
        filename_hint: str = "",
    ) -> dict[str, Any]:
        """Finalize chunked upload and verify assembled SHA-256 checksum on server."""
        event_q = urllib.parse.quote(session.event_id, safe="")
        upload_q = urllib.parse.quote(upload_id, safe="")
        return self._json_request(
            "POST",
            f"/api/uploads/{event_q}/complete/{upload_q}",
            {"sha256_checksum": sha256_checksum},
            access_token=session.access_token,
            context_label=f"complete({filename_hint})",
        )


class CardWatcher:
    """Folder watcher orchestrating stability checks, hashing, DB state, and chunked uploads."""

    def __init__(
        self,
        config: WatcherConfig,
        *,
        state_store: Optional[StateStore] = None,
        client: Optional[SnapSphereClient] = None,
        logger: Optional[logging.Logger] = None,
        progress_callback: Optional[Callable[[dict[str, Any]], None]] = None,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self.config = config
        self.logger = logger or logging.getLogger("snapsphere.watcher")
        self._sleep = sleep_fn
        self._progress_callback = progress_callback
        self._owns_store = state_store is None
        self.store = state_store or StateStore(config.state_db)
        self.client = client or SnapSphereClient(
            config.api_url,
            max_retries=config.max_retries,
            retry_delay=config.retry_delay,
            timeout=config.request_timeout,
            sleep_fn=sleep_fn,
            logger=self.logger,
        )
        self._stop_event = threading.Event()
        self._session: Optional[AuthSession] = None
        self._transient_cooldowns: dict[str, float] = {}
        self._watch_dir_missing_logged = False

    def stop(self) -> None:
        """Signal the watcher loop to stop gracefully."""
        self._stop_event.set()

    def close(self) -> None:
        """Release owned resources."""
        if self._owns_store:
            self.store.close()

    def _emit_progress(self, event_type: str, **payload: Any) -> None:
        if self._progress_callback is not None:
            self._progress_callback({"type": event_type, **payload})

    def authenticate(self) -> AuthSession:
        """Verify photographer invite token and store scoped JWT session."""
        session = self.client.verify_invite_token(self.config.token)
        if self._session is not None and session.event_id != self._session.event_id:
            raise AuthError("Invite event changed during authentication. Restart the watcher.")
        self._session = session
        self.logger.info(
            'Authenticated with token %s for event "%s" (%s)',
            mask_token(self.config.token),
            session.event_title,
            session.event_id,
        )
        self._emit_progress(
            "authenticated",
            event_id=session.event_id,
            event_title=session.event_title,
        )
        return session

    def _call_with_reauth(self, fn: Callable[[AuthSession], Any]) -> Any:
        """Execute an authenticated API call, refreshing scoped JWT once on 401."""
        assert self._session is not None
        try:
            return fn(self._session)
        except ApiRequestError as exc:
            if exc.status_code != 401:
                raise
            self.logger.warning(
                "Scoped JWT rejected (401); re-verifying invite token %s",
                mask_token(self.config.token),
            )
            self._session = self.authenticate()
            return fn(self._session)

    def _discover_candidate_paths(self) -> list[tuple[Path, str]]:
        """Recursively collect eligible media file paths under watch_dir."""
        watch_root = self.config.watch_dir
        discovered: list[tuple[Path, str]] = []
        for root_str, dirnames, filenames in os.walk(watch_root, followlinks=False):
            root_path = Path(root_str)
            # Prune hidden/OS directories before descending into them.
            dirnames[:] = sorted(
                d
                for d in dirnames
                if not d.startswith(".") and d.lower() not in IGNORED_DIR_NAMES
            )
            for name in sorted(filenames):
                file_path = root_path / name
                if file_path.is_symlink():
                    continue
                try:
                    rel_path = file_path.relative_to(watch_root)
                except ValueError:
                    continue
                if is_ignored_relative_path(rel_path):
                    continue
                mime_type = EXTENSION_MIME_MAP.get(file_path.suffix.lower())
                if mime_type is None:
                    continue
                discovered.append((file_path, mime_type))
        discovered.sort(key=lambda item: str(item[0]))
        return discovered

    @staticmethod
    def _stat_file(path: Path) -> Optional[tuple[int, int]]:
        """Return (size_bytes, mtime_ns) or None if file vanished/inaccessible."""
        try:
            st = path.stat()
            return int(st.st_size), int(st.st_mtime_ns)
        except OSError:
            return None

    @staticmethod
    def _is_readable(path: Path) -> bool:
        """Check whether the file can be opened for reading (not exclusively locked)."""
        try:
            with path.open("rb") as fh:
                fh.read(1)
            return True
        except OSError:
            return False

    def _wait_for_stable_candidates(
        self,
        candidates: list[tuple[Path, str, tuple[int, int]]],
    ) -> tuple[list[tuple[Path, str, int, int]], int]:
        """Wait until candidate files stop changing size/mtime and can be opened.

        Returns (stable_items, deferred_count).
        """
        if not candidates:
            return [], 0

        prev_stats: dict[Path, tuple[int, int]] = {
            path: stat for path, _, stat in candidates
        }
        mime_by_path: dict[Path, str] = {path: mime for path, mime, _ in candidates}
        pending_paths: list[Path] = [path for path, _, _ in candidates]
        stable: list[tuple[Path, str, int, int]] = []

        checks = 0
        max_checks = max(1, self.config.max_stability_checks)
        while pending_paths and checks < max_checks and not self._stop_event.is_set():
            if self.config.stable_wait > 0:
                self._sleep(self.config.stable_wait)
            checks += 1

            still_changing: list[Path] = []
            for path in pending_paths:
                cur_stat = self._stat_file(path)
                if cur_stat is None:
                    self.logger.debug("File disappeared while stabilizing: %s", path)
                    continue
                cur_size, cur_mtime_ns = cur_stat
                if cur_stat == prev_stats[path] and cur_size > 0 and self._is_readable(path):
                    stable.append((path, mime_by_path[path], cur_size, cur_mtime_ns))
                else:
                    if cur_stat != prev_stats[path]:
                        self.logger.debug(
                            "File still changing (%s: %d -> %d bytes), waiting...",
                            path.name,
                            prev_stats[path][0],
                            cur_size,
                        )
                    prev_stats[path] = cur_stat
                    still_changing.append(path)

            pending_paths = still_changing

        deferred_count = 0
        for path in pending_paths:
            cur_stat = self._stat_file(path)
            if cur_stat is not None and cur_stat[0] == 0:
                self.logger.warning("Skipping empty 0-byte file: %s", path)
            else:
                deferred_count += 1
                self.logger.warning(
                    "File still being written; deferring %s to next scan", path
                )
        return stable, deferred_count

    def _classify_existing_skip(self, existing: Optional[FileRecord]) -> Optional[str]:
        """Return skip reason ('synced', 'permanent', 'cooldown') or None if uploadable."""
        if existing is None:
            return None
        if existing.status in ("completed", "duplicate"):
            return "synced"
        if existing.permanent_failure:
            return "permanent"
        if time.monotonic() < self._transient_cooldowns.get(existing.sha256, 0.0):
            return "cooldown"
        return None

    def _prepare_pending_files(self, event_id: str, stats: ScanStats) -> list[PendingMediaFile]:
        """Scan watch_dir, check local cache, stabilize new files, and dedup by SHA-256."""
        candidates = self._discover_candidate_paths()
        stats.discovered += len(candidates)

        need_stability: list[tuple[Path, str, tuple[int, int]]] = []
        for path, mime_type in candidates:
            stat = self._stat_file(path)
            if stat is None:
                continue
            file_size, mtime_ns = stat
            if file_size <= 0:
                need_stability.append((path, mime_type, stat))
                continue

            resolved = str(path.resolve())
            cached_sha = self.store.get_cached_sha_for_unchanged_path(
                event_id, resolved, file_size, mtime_ns
            )
            if cached_sha is not None:
                existing = self.store.get_file_record(event_id, cached_sha)
                skip_reason = self._classify_existing_skip(existing)
                if skip_reason == "synced":
                    stats.skipped_local += 1
                    continue
                if skip_reason is not None:
                    continue
            need_stability.append((path, mime_type, stat))

        stable_items, deferred = self._wait_for_stable_candidates(need_stability)
        stats.unstable_deferred += deferred

        pending: list[PendingMediaFile] = []
        seen_batch_shas: set[str] = set()

        for path, mime_type, file_size, mtime_ns in stable_items:
            if self._stop_event.is_set():
                break
            try:
                sha256 = compute_sha256(path)
            except OSError as exc:
                self.logger.warning("Failed to read %s for hashing: %s", path, exc)
                continue

            resolved = str(path.resolve())
            existing = self.store.get_file_record(event_id, sha256)
            skip_reason = self._classify_existing_skip(existing)
            if skip_reason is not None:
                if skip_reason in ("synced", "permanent"):
                    self.store.record_scanned_path(
                        event_id, resolved, file_size, mtime_ns, sha256
                    )
                if skip_reason == "synced":
                    stats.skipped_local += 1
                    self.logger.info(
                        "  [SKIP-LOCAL] %s already synced (sha256=%s...)",
                        path.name,
                        sha256[:12],
                    )
                    self._emit_progress(
                        "skipped_local",
                        filename=path.name,
                        sha256=sha256,
                    )
                elif skip_reason == "permanent" and existing is not None:
                    self.logger.debug(
                        "Skipping permanently failed file %s (%s)",
                        path.name,
                        existing.last_error,
                    )
                continue

            if sha256 in seen_batch_shas:
                stats.skipped_local += 1
                self.logger.info(
                    "  [SKIP-LOCAL] %s duplicates another file in current scan (sha256=%s...)",
                    path.name,
                    sha256[:12],
                )
                continue

            seen_batch_shas.add(sha256)
            pending.append(
                PendingMediaFile(
                    path=path,
                    original_filename=path.name,
                    mime_type=mime_type,
                    file_size=file_size,
                    mtime_ns=mtime_ns,
                    sha256=sha256,
                )
            )
        return pending

    def _upload_single_file(
        self,
        session: AuthSession,
        batch_id: str,
        item: PendingMediaFile,
        index: int,
        total_in_batch: int,
        stats: ScanStats,
    ) -> None:
        """Upload (or resume) a single file through init -> chunks -> complete."""
        resolved_path = str(item.path.resolve())
        existing = self.store.get_file_record(session.event_id, item.sha256)
        chunk_size = self.config.chunk_size
        if (
            existing is not None
            and existing.status in ("uploading", "failed")
            and existing.upload_id
            and existing.chunk_size_bytes > 0
        ):
            # Keep original chunk boundaries when resuming an existing server upload session.
            chunk_size = existing.chunk_size_bytes
        elif math.ceil(item.file_size / chunk_size) > MAX_CHUNKS_PER_UPLOAD:
            chunk_size = math.ceil(item.file_size / MAX_CHUNKS_PER_UPLOAD)
            self.logger.info(
                "Scaling chunk size to %s for large file %s to stay within %d chunk limit",
                format_bytes(chunk_size),
                item.original_filename,
                MAX_CHUNKS_PER_UPLOAD,
            )

        safe_filename = item.original_filename[-MAX_FILENAME_LEN:]
        total_chunks = max(1, math.ceil(item.file_size / chunk_size))
        is_local_resume = (
            existing is not None
            and existing.status in ("uploading", "failed")
            and existing.upload_id is not None
        )

        if existing is None:
            self.store.upsert_upload_session(
                event_id=session.event_id,
                sha256=item.sha256,
                file_path=resolved_path,
                original_filename=item.original_filename,
                mime_type=item.mime_type,
                file_size_bytes=item.file_size,
                chunk_size_bytes=chunk_size,
                total_chunks=total_chunks,
                batch_id=batch_id,
                upload_id=None,
                media_id=None,
                uploaded_chunks=[],
                status="pending",
            )

        init_resp = self._call_with_reauth(
            lambda s: self.client.init_upload(
                s,
                batch_id=batch_id,
                original_filename=safe_filename,
                mime_type=item.mime_type,
                file_size_bytes=item.file_size,
                sha256_checksum=item.sha256,
                total_chunks=total_chunks,
                chunk_size_bytes=chunk_size,
            )
        )

        if init_resp.get("duplicate") or init_resp.get("upload_required") is False:
            media_id = (
                init_resp.get("media_id")
                or (init_resp.get("media") or {}).get("id")
            )
            self.store.upsert_upload_session(
                event_id=session.event_id,
                sha256=item.sha256,
                file_path=resolved_path,
                original_filename=item.original_filename,
                mime_type=item.mime_type,
                file_size_bytes=item.file_size,
                chunk_size_bytes=chunk_size,
                total_chunks=total_chunks,
                batch_id=batch_id,
                upload_id=None,
                media_id=str(media_id) if media_id else None,
                uploaded_chunks=[],
                status="duplicate",
            )
            self.store.record_scanned_path(
                session.event_id, resolved_path, item.file_size, item.mtime_ns, item.sha256
            )
            stats.skipped_server += 1
            self.logger.info(
                "  [%d/%d] %s -> DUPLICATE (server, media_id=%s)",
                index,
                total_in_batch,
                item.original_filename,
                media_id or "n/a",
            )
            self._emit_progress(
                "skipped_server",
                filename=item.original_filename,
                sha256=item.sha256,
                media_id=media_id,
            )
            return

        upload_id = init_resp.get("upload_id")
        if not upload_id:
            raise WatcherError(f"Server init response missing upload_id for {item.original_filename}")
        upload_id = str(upload_id)
        media_id = init_resp.get("media_id") or (init_resp.get("media") or {}).get("id")

        if "received_chunks" in init_resp:
            skip_chunks = {int(c) for c in (init_resp.get("received_chunks") or [])}
        elif (
            existing is not None
            and existing.upload_id == upload_id
            and existing.chunk_size_bytes == chunk_size
        ):
            skip_chunks = set(existing.uploaded_chunks)
        else:
            skip_chunks = set()

        server_resumed = bool(init_resp.get("resumed")) or len(skip_chunks) > 0
        self.store.upsert_upload_session(
            event_id=session.event_id,
            sha256=item.sha256,
            file_path=resolved_path,
            original_filename=item.original_filename,
            mime_type=item.mime_type,
            file_size_bytes=item.file_size,
            chunk_size_bytes=chunk_size,
            total_chunks=total_chunks,
            batch_id=batch_id,
            upload_id=upload_id,
            media_id=str(media_id) if media_id else None,
            uploaded_chunks=sorted(skip_chunks),
            status="uploading",
        )

        if server_resumed or is_local_resume:
            self.logger.info(
                "  [%d/%d] Resuming %s (%s, %d/%d chunks already on server)",
                index,
                total_in_batch,
                item.original_filename,
                format_bytes(item.file_size),
                len(skip_chunks),
                total_chunks,
            )
        else:
            self.logger.info(
                "  [%d/%d] Uploading %s (%s, %d chunk%s)",
                index,
                total_in_batch,
                item.original_filename,
                format_bytes(item.file_size),
                total_chunks,
                "s" if total_chunks != 1 else "",
            )

        bytes_done = sum(
            min(chunk_size, max(0, item.file_size - c * chunk_size))
            for c in skip_chunks
            if 0 <= c < total_chunks
        )
        uploaded_chunks = sorted(skip_chunks)
        started_at = time.monotonic()

        with item.path.open("rb") as fh:
            for chunk_idx in range(total_chunks):
                if self._stop_event.is_set():
                    self.logger.info("Interrupted during %s at chunk %d", item.original_filename, chunk_idx)
                    return
                if chunk_idx in skip_chunks:
                    self._emit_progress(
                        "chunk_skipped",
                        filename=item.original_filename,
                        chunk_index=chunk_idx,
                        total_chunks=total_chunks,
                    )
                    continue

                offset = chunk_idx * chunk_size
                fh.seek(offset)
                chunk_bytes = fh.read(chunk_size)
                expected_len = min(chunk_size, item.file_size - offset)
                if len(chunk_bytes) != expected_len or not chunk_bytes:
                    raise WatcherError(
                        f"File changed or truncated while reading chunk {chunk_idx} of {item.original_filename}"
                    )

                self._call_with_reauth(
                    lambda s, ci=chunk_idx, cb=chunk_bytes: self.client.upload_chunk(
                        s,
                        upload_id=upload_id,
                        chunk_index=ci,
                        chunk_data=cb,
                        filename_hint=item.original_filename,
                    )
                )
                uploaded_chunks = self.store.mark_chunk_uploaded(
                    session.event_id, item.sha256, chunk_idx
                )
                bytes_done += len(chunk_bytes)
                elapsed = max(0.001, time.monotonic() - started_at)
                pct = min(100.0, (bytes_done / item.file_size) * 100.0)
                speed_bps = bytes_done / elapsed
                self.logger.info(
                    "    chunk %d/%d (%.1f%%, %s / %s, %s/s)",
                    chunk_idx + 1,
                    total_chunks,
                    pct,
                    format_bytes(bytes_done),
                    format_bytes(item.file_size),
                    format_bytes(int(speed_bps)),
                )
                self._emit_progress(
                    "chunk_uploaded",
                    filename=item.original_filename,
                    chunk_index=chunk_idx,
                    total_chunks=total_chunks,
                    bytes_done=bytes_done,
                    file_size=item.file_size,
                    percent=pct,
                )

        complete_resp = self._call_with_reauth(
            lambda s: self.client.complete_upload(
                s,
                upload_id=upload_id,
                sha256_checksum=item.sha256,
                filename_hint=item.original_filename,
            )
        )
        final_media_id = (
            (complete_resp.get("media") or {}).get("id")
            or media_id
        )
        self.store.mark_completed(
            session.event_id,
            item.sha256,
            media_id=str(final_media_id) if final_media_id else None,
            status="completed",
            uploaded_chunks=uploaded_chunks,
        )
        self.store.record_scanned_path(
            session.event_id, resolved_path, item.file_size, item.mtime_ns, item.sha256
        )
        self._transient_cooldowns.pop(item.sha256, None)
        if server_resumed or is_local_resume:
            stats.resumed += 1
        else:
            stats.uploaded += 1
        self.logger.info(
            "  [%d/%d] %s -> COMPLETE (media_id=%s, sha256=%s...)",
            index,
            total_in_batch,
            item.original_filename,
            final_media_id or "n/a",
            item.sha256[:12],
        )
        self._emit_progress(
            "file_completed",
            filename=item.original_filename,
            sha256=item.sha256,
            media_id=final_media_id,
            resumed=server_resumed or is_local_resume,
        )

    def _record_file_failure(
        self,
        event_id: str,
        item: PendingMediaFile,
        idx: int,
        total_in_batch: int,
        exc: Exception,
        *,
        permanent: bool,
        stats: ScanStats,
    ) -> None:
        """Persist failure state, set transient cooldown if retryable, and report."""
        stats.failed += 1
        if self.store.get_file_record(event_id, item.sha256):
            self.store.mark_failed(
                event_id,
                item.sha256,
                str(exc),
                permanent=permanent,
            )
        if not permanent:
            self._transient_cooldowns[item.sha256] = (
                time.monotonic() + max(1.0, self.config.interval * 3.0)
            )
        self.logger.error(
            "  [%d/%d] %s -> FAILED (%s)",
            idx,
            total_in_batch,
            item.original_filename,
            exc,
        )
        self._emit_progress(
            "file_failed",
            filename=item.original_filename,
            error=str(exc),
            permanent=permanent,
        )

    def run_once(self) -> ScanStats:
        """Perform a single scan and upload wave for the configured watch directory."""
        if self._session is None:
            self.authenticate()
        assert self._session is not None

        stats = ScanStats()
        if not self.config.watch_dir.exists() or not self.config.watch_dir.is_dir():
            if self.config.once:
                raise WatcherError(
                    f"Watch directory does not exist or is not a folder: {self.config.watch_dir}"
                )
            if not self._watch_dir_missing_logged:
                self.logger.warning(
                    "Watch directory unavailable (card unplugged/unmounted?): %s. Waiting...",
                    self.config.watch_dir,
                )
                self._watch_dir_missing_logged = True
            return stats

        if self._watch_dir_missing_logged:
            self.logger.info("Watch directory detected: %s", self.config.watch_dir)
            self._watch_dir_missing_logged = False

        pending = self._prepare_pending_files(self._session.event_id, stats)
        if not pending or self._stop_event.is_set():
            return stats

        total_bytes = sum(item.file_size for item in pending)
        batch_id = self._call_with_reauth(
            lambda s: self.client.create_batch(
                s,
                label=self.config.label,
                source_path_hint=str(self.config.watch_dir),
                total_files=len(pending),
                total_bytes=total_bytes,
            )
        )
        stats.batches_created += 1
        self.logger.info(
            'Batch created: "%s" (batch_id=%s, files=%d, total=%s)',
            self.config.label,
            batch_id,
            len(pending),
            format_bytes(total_bytes),
        )
        self._emit_progress(
            "batch_created",
            batch_id=batch_id,
            total_files=len(pending),
            total_bytes=total_bytes,
        )

        for idx, item in enumerate(pending, start=1):
            if self._stop_event.is_set():
                break
            try:
                self._upload_single_file(
                    self._session,
                    batch_id,
                    item,
                    idx,
                    len(pending),
                    stats,
                )
            except InviteRevokedError:
                raise
            except ApiRequestError as exc:
                self._record_file_failure(
                    self._session.event_id,
                    item,
                    idx,
                    len(pending),
                    exc,
                    permanent=exc.is_permanent_upload_error,
                    stats=stats,
                )
            except (WatcherError, OSError) as exc:
                self._record_file_failure(
                    self._session.event_id,
                    item,
                    idx,
                    len(pending),
                    exc,
                    permanent=False,
                    stats=stats,
                )
        return stats

    def run(self) -> WatcherSummary:
        """Authenticate and run either a single pass (--once) or continuous loop."""
        summary = WatcherSummary()
        try:
            session = self.authenticate()
            summary.event_id = session.event_id
            summary.event_title = session.event_title
        except (AuthError, WatcherError) as exc:
            self.logger.error("%s", exc)
            summary.exit_code = 2
            summary.aborted_reason = str(exc)
            return summary

        try:
            while not self._stop_event.is_set():
                try:
                    pass_stats = self.run_once()
                except ApiRequestError as exc:
                    if self.config.once or not exc.retryable:
                        raise
                    self.logger.warning(
                        "Transient API error during watch pass (%s); retrying in %.1fs",
                        exc,
                        self.config.interval,
                    )
                    self._stop_event.wait(self.config.interval)
                    continue

                summary.stats.discovered += pass_stats.discovered
                summary.stats.uploaded += pass_stats.uploaded
                summary.stats.resumed += pass_stats.resumed
                summary.stats.skipped_local += pass_stats.skipped_local
                summary.stats.skipped_server += pass_stats.skipped_server
                summary.stats.unstable_deferred += pass_stats.unstable_deferred
                summary.stats.failed += pass_stats.failed
                summary.stats.batches_created += pass_stats.batches_created

                if (
                    pass_stats.uploaded
                    or pass_stats.resumed
                    or pass_stats.skipped_server
                    or pass_stats.failed
                    or self.config.once
                ):
                    self.logger.info(
                        "Pass summary: uploaded=%d resumed=%d skipped_local=%d skipped_server=%d failed=%d",
                        pass_stats.uploaded,
                        pass_stats.resumed,
                        pass_stats.skipped_local,
                        pass_stats.skipped_server,
                        pass_stats.failed,
                    )

                if self.config.once:
                    if pass_stats.failed > 0:
                        summary.exit_code = 1
                    break

                self._stop_event.wait(self.config.interval)
        except InviteRevokedError as exc:
            self.logger.error("Upload access revoked or expired: %s", exc)
            summary.exit_code = 3
            summary.aborted_reason = str(exc)
        except WatcherError as exc:
            self.logger.error("%s", exc)
            summary.exit_code = 2
            summary.aborted_reason = str(exc)
        except KeyboardInterrupt:
            self.logger.info("Watcher stopped by user interrupt.")
        return summary


def build_arg_parser() -> argparse.ArgumentParser:
    """Create the CLI argument parser for card_watcher."""
    parser = argparse.ArgumentParser(
        prog="card_watcher.py",
        description=(
            "SnapSphere photographer card-reader / DCIM folder-watcher daemon. "
            "Computes SHA-256 checksums locally, avoids duplicates via SQLite state, "
            "and uploads JPG/PNG/MP4 originals in resumable chunks."
        ),
    )
    parser.add_argument(
        "--api-url",
        default=DEFAULT_API_URL,
        help=f"SnapSphere API base URL (default: {DEFAULT_API_URL})",
    )
    parser.add_argument(
        "--token",
        default=None,
        help=(
            f"Photographer invite token (falls back to {ENV_TOKEN_KEY} env var; "
            "never logged in full)"
        ),
    )
    parser.add_argument(
        "--watch-dir",
        required=False,
        default=None,
        type=Path,
        help="Path to mounted SD card DCIM folder or tethered shoot directory",
    )
    parser.add_argument(
        "--label",
        default=None,
        help="Camera or upload batch label (default: 'Card Watcher (<folder>)')",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=DEFAULT_POLL_INTERVAL,
        help=f"Poll interval in seconds for watch loop (default: {DEFAULT_POLL_INTERVAL})",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Process current files once and exit cleanly (ideal for cron & tests)",
    )
    parser.add_argument(
        "--chunk-size",
        type=int,
        default=DEFAULT_CHUNK_SIZE,
        help=f"Upload chunk size in bytes (default: {DEFAULT_CHUNK_SIZE} = 2MB)",
    )
    parser.add_argument(
        "--state-db",
        type=Path,
        default=DEFAULT_STATE_DB_PATH,
        help=f"SQLite checkpoint DB path (default: {DEFAULT_STATE_DB_PATH})",
    )
    parser.add_argument(
        "--stable-wait",
        type=float,
        default=DEFAULT_STABLE_WAIT,
        help=f"Seconds to verify file size stops changing before hashing (default: {DEFAULT_STABLE_WAIT})",
    )
    parser.add_argument(
        "--max-retries",
        type=int,
        default=DEFAULT_MAX_RETRIES,
        help=f"Max exponential-backoff retries on transient errors (default: {DEFAULT_MAX_RETRIES})",
    )
    parser.add_argument(
        "--retry-delay",
        type=float,
        default=DEFAULT_RETRY_DELAY,
        help=f"Base delay in seconds for exponential backoff (default: {DEFAULT_RETRY_DELAY})",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_REQUEST_TIMEOUT,
        help=f"HTTP request timeout in seconds (default: {DEFAULT_REQUEST_TIMEOUT})",
    )
    parser.add_argument(
        "--verbose",
        "-v",
        action="store_true",
        help="Enable verbose debug logging",
    )
    parser.add_argument(
        "--check-update",
        action="store_true",
        help="Check GitHub Releases for a newer SnapSphere Card Watcher build and exit",
    )
    return parser


def configure_logging(verbose: bool = False) -> logging.Logger:
    """Configure clean console logging for card_watcher."""
    logger = logging.getLogger("snapsphere.watcher")
    logger.setLevel(logging.DEBUG if verbose else logging.INFO)
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(
            logging.Formatter("[%(asctime)s] %(levelname)-7s %(message)s", "%H:%M:%S")
        )
        logger.addHandler(handler)
    else:
        for handler in logger.handlers:
            handler.setLevel(logging.DEBUG if verbose else logging.INFO)
    logger.propagate = False
    return logger


WATCHER_VERSION = "0.4.0"
GITHUB_RELEASES_API = "https://api.github.com/repos/virahitvin8/SnapSphere/releases/latest"


def check_watcher_update(timeout: float = 10.0) -> int:
    """Check GitHub Releases for a newer SnapSphere release without third-party dependencies."""
    req = urllib.request.Request(
        GITHUB_RELEASES_API,
        headers={"Accept": "application/vnd.github+json", "User-Agent": f"SnapSphere-Watcher/{WATCHER_VERSION}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        latest_tag = str(payload.get("tag_name") or "").lstrip("v")
        html_url = str(payload.get("html_url") or "")
        print(f"Current watcher version: {WATCHER_VERSION}")
        if latest_tag and latest_tag != WATCHER_VERSION:
            print(f"Update available: v{latest_tag} ({html_url})")
        else:
            print("SnapSphere Card Watcher is up to date.")
        return 0
    except Exception as exc:
        print(f"Could not check updates: {exc}")
        return 1


def parse_config(argv: Optional[list[str]] = None) -> WatcherConfig:
    """Parse CLI arguments and environment fallbacks into WatcherConfig."""
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if not args.watch_dir:
        parser.error("--watch-dir is required unless --check-update is used.")

    token = (args.token or os.environ.get(ENV_TOKEN_KEY) or "").strip()
    if not token:
        parser.error(
            f"Photographer invite token required via --token or {ENV_TOKEN_KEY} environment variable."
        )
    if args.chunk_size <= 0:
        parser.error("--chunk-size must be a positive integer.")
    if args.interval < 0:
        parser.error("--interval must be non-negative.")
    if args.stable_wait < 0:
        parser.error("--stable-wait must be non-negative.")
    if args.max_retries < 0:
        parser.error("--max-retries must be non-negative.")

    watch_dir = args.watch_dir.expanduser()
    label = args.label or f"Card Watcher ({watch_dir.name or str(watch_dir)})"
    return WatcherConfig(
        api_url=args.api_url.rstrip("/"),
        token=token,
        watch_dir=watch_dir,
        label=label,
        interval=args.interval,
        once=bool(args.once),
        chunk_size=args.chunk_size,
        state_db=args.state_db.expanduser(),
        stable_wait=args.stable_wait,
        max_retries=args.max_retries,
        retry_delay=args.retry_delay,
        request_timeout=args.timeout,
        verbose=bool(args.verbose),
    )


def main(argv: Optional[list[str]] = None) -> int:
    """CLI entry point for the SnapSphere photographer card watcher."""
    pre_args = build_arg_parser().parse_known_args(argv)[0]
    if getattr(pre_args, "check_update", False):
        return check_watcher_update()
    config = parse_config(argv)
    logger = configure_logging(config.verbose)
    logger.info(
        "SnapSphere Card Watcher starting | api=%s | watch_dir=%s | state_db=%s | chunk_size=%s | token=%s",
        config.api_url,
        config.watch_dir,
        config.state_db,
        format_bytes(config.chunk_size),
        mask_token(config.token),
    )

    watcher = CardWatcher(config, logger=logger)

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %s; shutting down cleanly...", signum)
        watcher.stop()

    prev_sigint = signal.getsignal(signal.SIGINT)
    prev_sigterm = (
        signal.getsignal(signal.SIGTERM) if hasattr(signal, "SIGTERM") else None
    )
    try:
        signal.signal(signal.SIGINT, _handle_signal)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, _handle_signal)
    except ValueError:
        # signal.signal can only be registered from main thread.
        pass

    try:
        summary = watcher.run()
        return summary.exit_code
    finally:
        watcher.close()
        try:
            signal.signal(signal.SIGINT, prev_sigint)
            if prev_sigterm is not None and hasattr(signal, "SIGTERM"):
                signal.signal(signal.SIGTERM, prev_sigterm)
        except (ValueError, TypeError):
            pass


if __name__ == "__main__":
    sys.exit(main())
