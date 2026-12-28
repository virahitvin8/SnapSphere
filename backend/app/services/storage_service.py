"""Private local media storage + optional Cloudflare R2 & Google Drive adapters."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode, urlsplit

import httpx
from fastapi import status

from app.config import Settings, get_settings
from app.errors import SnapSphereError
from app.services.media_service import MIME_TO_EXTENSION, compute_sha256_file

GOOGLE_DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"


class StorageProviderNotConfiguredError(SnapSphereError):
    """Raised with 503 STORAGE_PROVIDER_NOT_CONFIGURED when external storage env vars are absent."""

    def __init__(self, provider: str, required_env: list[str], message: str) -> None:
        super().__init__(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            code="STORAGE_PROVIDER_NOT_CONFIGURED",
            message=message,
            details={"provider": provider, "required_env": required_env},
        )


class LocalPrivateStorage:
    """Private filesystem storage rooted strictly inside backend/storage/."""

    def __init__(self, root_dir: Path | None = None) -> None:
        cfg = get_settings()
        self.root = (root_dir or cfg.storage_local_dir).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def resolve_key(self, key: str) -> Path:
        """Resolve storage key safely inside root directory (prevents path traversal)."""
        cleaned = key.lstrip("/\\").replace("\\", "/")
        candidate = (self.root / cleaned).resolve()
        if candidate != self.root and self.root not in candidate.parents:
            raise ValueError(f"Unsafe storage key outside storage root: {key}")
        return candidate

    def write_bytes(self, key: str, data: bytes) -> Path:
        target = self.resolve_key(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return target

    def copy_from_path(self, key: str, src_path: Path) -> Path:
        target = self.resolve_key(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_path, target)
        return target

    def read_bytes(self, key: str) -> bytes:
        target = self.resolve_key(key)
        return target.read_bytes()

    def exists(self, key: str) -> bool:
        try:
            return self.resolve_key(key).is_file()
        except ValueError:
            return False

    def delete_key(self, key: str | None) -> bool:
        if not key:
            return False
        try:
            target = self.resolve_key(key)
        except ValueError:
            return False
        if target.is_file():
            target.unlink(missing_ok=True)
            return True
        return False

    def delete_event_directory(self, event_id: str) -> None:
        event_dir = self.resolve_key(f"events/{event_id}")
        if event_dir.exists() and event_dir.is_dir():
            shutil.rmtree(event_dir, ignore_errors=True)

    # --- Chunked upload staging ---

    def _chunk_dir(self, upload_id: str) -> Path:
        safe_id = Path(upload_id).name
        return self.resolve_key(f"_chunks/{safe_id}")

    def write_chunk(self, upload_id: str, chunk_index: int, data: bytes) -> Path:
        cdir = self._chunk_dir(upload_id)
        cdir.mkdir(parents=True, exist_ok=True)
        part_path = cdir / f"{chunk_index:06d}.part"
        part_path.write_bytes(data)
        return part_path

    def list_received_chunks(self, upload_id: str) -> list[int]:
        cdir = self._chunk_dir(upload_id)
        if not cdir.exists():
            return []
        indices: list[int] = []
        for item in cdir.glob("*.part"):
            try:
                indices.append(int(item.stem))
            except ValueError:
                continue
        return sorted(indices)

    def assemble_chunks(
        self,
        upload_id: str,
        total_chunks: int,
        dest_key: str,
    ) -> tuple[int, str, Path]:
        """Concatenate chunks 0..total_chunks-1 into dest_key and return (size, sha256, dest_path)."""
        cdir = self._chunk_dir(upload_id)
        for idx in range(total_chunks):
            part = cdir / f"{idx:06d}.part"
            if not part.is_file():
                raise SnapSphereError(
                    status_code=400,
                    code="VALIDATION_ERROR",
                    message=f"Missing upload chunk index {idx}.",
                    details={"missing_chunk": idx, "upload_id": upload_id},
                )

        dest_path = self.resolve_key(dest_key)
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = dest_path.with_suffix(dest_path.suffix + ".assembling")

        hasher = hashlib.sha256()
        total_bytes = 0
        with tmp_path.open("wb") as out_fh:
            for idx in range(total_chunks):
                part = cdir / f"{idx:06d}.part"
                with part.open("rb") as in_fh:
                    while True:
                        buf = in_fh.read(1024 * 1024)
                        if not buf:
                            break
                        out_fh.write(buf)
                        hasher.update(buf)
                        total_bytes += len(buf)

        tmp_path.replace(dest_path)
        shutil.rmtree(cdir, ignore_errors=True)
        return total_bytes, hasher.hexdigest(), dest_path

    def cleanup_chunks(self, upload_id: str | None) -> None:
        if not upload_id:
            return
        shutil.rmtree(self._chunk_dir(upload_id), ignore_errors=True)


def build_media_keys(event_id: str, media_id: str, mime_type: str) -> tuple[str, str, str]:
    """Return canonical (original_key, thumbnail_key, preview_key) for an asset."""
    ext = MIME_TO_EXTENSION.get(mime_type, ".bin")
    return (
        f"events/{event_id}/originals/{media_id}{ext}",
        f"events/{event_id}/thumbnails/{media_id}.jpg",
        f"events/{event_id}/previews/{media_id}.jpg",
    )


class CloudflareR2Storage:
    """S3-compatible private bucket adapter for Cloudflare R2 using AWS SigV4 over httpx."""

    REQUIRED_ENV = [
        "R2_ACCOUNT_ID",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
        "R2_BUCKET_NAME",
    ]

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    def is_configured(self) -> bool:
        try:
            self.ensure_configured()
        except StorageProviderNotConfiguredError:
            return False
        return True

    def ensure_configured(self) -> None:
        missing = []
        mapping = {
            "r2_account_id": "R2_ACCOUNT_ID",
            "r2_access_key_id": "R2_ACCESS_KEY_ID",
            "r2_secret_access_key": "R2_SECRET_ACCESS_KEY",
            "r2_bucket_name": "R2_BUCKET_NAME",
        }
        for attr, env_name in mapping.items():
            if not (getattr(self.settings, attr) or "").strip():
                missing.append(env_name)
        if not missing and self.settings.production:
            account = self.settings.r2_account_id
            if not re.fullmatch(r"[a-zA-Z0-9-]+", account or "") or not re.fullmatch(
                rf"https://{re.escape(account)}(?:[.](?:eu|fedramp))?[.]r2[.]cloudflarestorage[.]com",
                self.endpoint_url,
            ):
                missing.append("R2_ENDPOINT_URL")
        if missing:
            raise StorageProviderNotConfiguredError(
                provider="r2",
                required_env=missing,
                message="Cloudflare R2 credentials are not configured in server environment.",
            )

    @property
    def endpoint_url(self) -> str:
        if self.settings.r2_endpoint_url:
            return self.settings.r2_endpoint_url.rstrip("/")
        return f"https://{self.settings.r2_account_id}.r2.cloudflarestorage.com"

    def _sign_headers(self, method: str, key: str, payload_hash: str, content_type: str | None = None) -> tuple[str, dict[str, str]]:
        self.ensure_configured()
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        region = self.settings.r2_region or "auto"
        service = "s3"

        endpoint = self.endpoint_url
        host = endpoint.replace("https://", "").replace("http://", "").split("/")[0]
        encoded_key = "/".join(quote(part, safe="") for part in key.lstrip("/").split("/"))
        canonical_uri = f"/{self.settings.r2_bucket_name}/{encoded_key}"
        url = f"{endpoint}{canonical_uri}"

        headers_map: dict[str, str] = {
            "host": host,
            "x-amz-content-sha256": payload_hash,
            "x-amz-date": amz_date,
        }
        if content_type:
            headers_map["content-type"] = content_type

        sorted_keys = sorted(headers_map.keys())
        canonical_headers = "".join(f"{k}:{headers_map[k]}\n" for k in sorted_keys)
        signed_headers = ";".join(sorted_keys)
        canonical_request = "\n".join(
            [
                method.upper(),
                canonical_uri,
                "",
                canonical_headers,
                signed_headers,
                payload_hash,
            ]
        )

        credential_scope = f"{date_stamp}/{region}/{service}/aws4_request"
        string_to_sign = "\n".join(
            [
                "AWS4-HMAC-SHA256",
                amz_date,
                credential_scope,
                hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
            ]
        )

        def _sign(key_bytes: bytes, msg: str) -> bytes:
            return hmac.new(key_bytes, msg.encode("utf-8"), hashlib.sha256).digest()

        secret = self.settings.r2_secret_access_key or ""
        k_date = _sign(("AWS4" + secret).encode("utf-8"), date_stamp)
        k_region = _sign(k_date, region)
        k_service = _sign(k_region, service)
        k_signing = _sign(k_service, "aws4_request")
        signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

        auth_header = (
            f"AWS4-HMAC-SHA256 Credential={self.settings.r2_access_key_id}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        out_headers = {
            "Authorization": auth_header,
            "x-amz-date": amz_date,
            "x-amz-content-sha256": payload_hash,
        }
        if content_type:
            out_headers["Content-Type"] = content_type
        return url, out_headers

    async def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        payload_hash = hashlib.sha256(data).hexdigest()
        url, headers = self._sign_headers("PUT", key, payload_hash, content_type=content_type)
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.put(url, content=data, headers=headers)
            resp.raise_for_status()

    async def get_bytes(self, key: str) -> bytes:
        empty_hash = hashlib.sha256(b"").hexdigest()
        url, headers = self._sign_headers("GET", key, empty_hash)
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.get(url, headers=headers)
            resp.raise_for_status()
            return resp.content

    async def delete_object(self, key: str) -> None:
        empty_hash = hashlib.sha256(b"").hexdigest()
        url, headers = self._sign_headers("DELETE", key, empty_hash)
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.delete(url, headers=headers)
            if resp.status_code not in (200, 204, 404):
                resp.raise_for_status()


class GoogleDriveStorage:
    """Google Drive v3 adapter using narrow drive.file visible folder scope (NEVER appDataFolder)."""

    REQUIRED_ENV = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    def ensure_configured(self) -> None:
        missing = []
        if not (self.settings.google_client_id or "").strip():
            missing.append("GOOGLE_CLIENT_ID")
        if not (self.settings.google_client_secret or "").strip():
            missing.append("GOOGLE_CLIENT_SECRET")
        if self.settings.production:
            key = self.settings.google_drive_token_enc_key or ""
            if len(key.strip()) < 32 or key == self.settings.jwt_secret_key:
                missing.append("GOOGLE_DRIVE_TOKEN_ENC_KEY")
            uri = urlsplit(self.settings.google_redirect_uri)
            if uri.scheme != "https" or not uri.hostname or uri.username or uri.fragment:
                missing.append("GOOGLE_REDIRECT_URI")
        if missing:
            raise StorageProviderNotConfiguredError(
                provider="google_drive",
                required_env=missing,
                message="Google Drive OAuth client credentials are not configured in server environment.",
            )

    def _redirect(self, redirect_uri: str | None) -> str:
        if redirect_uri is not None and redirect_uri != self.settings.google_redirect_uri:
            raise SnapSphereError(400, "VALIDATION_ERROR", "Unexpected Google redirect URI.")
        return self.settings.google_redirect_uri

    def build_auth_url(self, redirect_uri: str | None, state: str) -> str:
        self.ensure_configured()
        params = {
            "client_id": self.settings.google_client_id,
            "redirect_uri": self._redirect(redirect_uri),
            "response_type": "code",
            "scope": GOOGLE_DRIVE_FILE_SCOPE,
            "access_type": "offline",
            "prompt": "consent",
            "state": state,
        }
        return f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"

    async def exchange_code(self, code: str, redirect_uri: str | None = None) -> dict[str, Any]:
        self.ensure_configured()
        async with httpx.AsyncClient(timeout=30.0) as client:
            token_resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": self.settings.google_client_id,
                    "client_secret": self.settings.google_client_secret,
                    "redirect_uri": self._redirect(redirect_uri),
                    "grant_type": "authorization_code",
                },
            )
            if token_resp.status_code >= 400:
                raise SnapSphereError(
                    status_code=400,
                    code="VALIDATION_ERROR",
                    message="Google OAuth authorization code exchange failed.",
                    details={"status": token_resp.status_code},
                )
            token_data = token_resp.json()
            if "scope" in token_data and GOOGLE_DRIVE_FILE_SCOPE not in token_data["scope"].split():
                raise SnapSphereError(403, "FORBIDDEN", "Drive file access was not granted.")
            access_token = token_data["access_token"]

            about_resp = await client.get(
                "https://www.googleapis.com/drive/v3/about",
                params={"fields": "user(emailAddress)"},
                headers={"Authorization": f"Bearer {access_token}"},
            )
            about_resp.raise_for_status()
            email = about_resp.json().get("user", {}).get("emailAddress")

            return {
                "access_token": access_token,
                "refresh_token": token_data.get("refresh_token"),
                "expires_in": int(token_data.get("expires_in", 3600)),
                "email": email,
            }

    async def refresh_access_token(self, refresh_token: str) -> str:
        self.ensure_configured()
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": self.settings.google_client_id,
                    "client_secret": self.settings.google_client_secret,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
            resp.raise_for_status()
            return str(resp.json()["access_token"])

    async def ensure_visible_event_folder(
        self,
        access_token: str,
        folder_name: str,
        existing_folder_id: str | None = None,
    ) -> tuple[str, str]:
        """Ensure a normal visible Google Drive folder exists (never appDataFolder)."""
        headers = {"Authorization": f"Bearer {access_token}"}
        async with httpx.AsyncClient(timeout=30.0) as client:
            if existing_folder_id:
                if not re.fullmatch(r"[A-Za-z0-9_-]+", existing_folder_id):
                    raise SnapSphereError(400, "VALIDATION_ERROR", "Invalid Drive folder ID.")
                check = await client.get(
                    f"https://www.googleapis.com/drive/v3/files/{existing_folder_id}",
                    params={"fields": "id,name,trashed,mimeType"},
                    headers=headers,
                )
                if check.status_code != 404:
                    check.raise_for_status()
                if check.status_code == 200 and not check.json().get("trashed", False):
                    data = check.json()
                    if data.get("mimeType") != "application/vnd.google-apps.folder":
                        raise SnapSphereError(400, "VALIDATION_ERROR", "Expected a Drive folder.")
                    return data["id"], data.get("name", folder_name)

            root_resp = await client.get(
                "https://www.googleapis.com/drive/v3/files",
                params={
                    "q": "name = 'SnapSphere' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
                    "spaces": "drive",
                    "fields": "files(id,name)",
                    "pageSize": 1,
                },
                headers=headers,
            )
            root_resp.raise_for_status()
            existing_roots = root_resp.json().get("files") or []
            if (
                isinstance(existing_roots, list)
                and existing_roots
                and isinstance(existing_roots[0], dict)
                and existing_roots[0].get("id")
            ):
                root_id = str(existing_roots[0]["id"])
            else:
                root_create = await client.post(
                    "https://www.googleapis.com/drive/v3/files",
                    headers={**headers, "Content-Type": "application/json"},
                    json={
                        "name": "SnapSphere",
                        "mimeType": "application/vnd.google-apps.folder",
                    },
                )
                root_create.raise_for_status()
                root_id = str(root_create.json()["id"])

            create_resp = await client.post(
                "https://www.googleapis.com/drive/v3/files",
                headers={**headers, "Content-Type": "application/json"},
                json={
                    "name": folder_name,
                    "mimeType": "application/vnd.google-apps.folder",
                    "parents": [root_id],
                },
            )
            create_resp.raise_for_status()
            created = create_resp.json()
            return created["id"], created.get("name", folder_name)

    async def upload_file_to_folder(
        self,
        access_token: str,
        folder_id: str,
        filename: str,
        mime_type: str,
        file_bytes: bytes,
    ) -> str:
        """Upload original file into the visible event folder via Drive multipart upload."""
        boundary = f"snapsphere_{uuid.uuid4().hex}"
        metadata = json.dumps({"name": filename, "parents": [folder_id]}).encode("utf-8")

        body = bytearray()
        body.extend(f"--{boundary}\r\n".encode("ascii"))
        body.extend(b"Content-Type: application/json; charset=UTF-8\r\n\r\n")
        body.extend(metadata)
        body.extend(f"\r\n--{boundary}\r\n".encode("ascii"))
        body.extend(f"Content-Type: {mime_type}\r\n\r\n".encode("ascii"))
        body.extend(file_bytes)
        body.extend(f"\r\n--{boundary}--\r\n".encode("ascii"))

        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                "https://www.googleapis.com/upload/drive/v3/files",
                params={"uploadType": "multipart", "fields": "id"},
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                content=bytes(body),
            )
            resp.raise_for_status()
            return str(resp.json()["id"])


class SupabaseStorage:
    """Supabase Storage private-bucket adapter over Storage REST API (Free 1 GB+ tier)."""

    REQUIRED_ENV = ["SUPABASE_URL", "SUPABASE_SECRET_KEY"]

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()

    def is_configured(self) -> bool:
        return bool(self.settings.supabase_url and self.settings.supabase_secret_key)

    def ensure_configured(self) -> None:
        missing = []
        if not self.settings.supabase_url:
            missing.append("SUPABASE_URL")
        if not self.settings.supabase_secret_key:
            missing.append("SUPABASE_SECRET_KEY")
        if missing:
            raise StorageProviderNotConfiguredError(
                provider="supabase",
                required_env=missing,
                message=(
                    "Supabase Secret Key is not configured in server environment. "
                    "Add SUPABASE_SECRET_KEY to backend/.env from your Supabase API keys page."
                ),
            )

    @property
    def _headers(self) -> dict[str, str]:
        self.ensure_configured()
        key = self.settings.supabase_secret_key or ""
        return {
            "Authorization": f"Bearer {key}",
            "apikey": key,
        }

    def _object_url(self, key: str) -> str:
        base = (self.settings.supabase_url or "").rstrip("/")
        bucket = quote(self.settings.supabase_storage_bucket or "snapsphere-media", safe="")
        encoded_key = "/".join(quote(part, safe="") for part in key.lstrip("/").split("/"))
        return f"{base}/storage/v1/object/{bucket}/{encoded_key}"

    async def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        url = self._object_url(key)
        headers = {
            **self._headers,
            "Content-Type": content_type,
            "x-upsert": "true",
        }
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(url, content=data, headers=headers)
            resp.raise_for_status()

    async def get_bytes(self, key: str) -> bytes:
        url = self._object_url(key)
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.get(url, headers=self._headers)
            resp.raise_for_status()
            return resp.content

    async def delete_object(self, key: str) -> None:
        url = self._object_url(key)
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.delete(url, headers=self._headers)
            if resp.status_code not in (200, 204, 404):
                resp.raise_for_status()


def get_local_storage() -> LocalPrivateStorage:
    return LocalPrivateStorage(get_settings().storage_local_dir)
