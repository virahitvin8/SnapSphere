"""Media validation, SHA-256 verification, safe GPS-stripped EXIF, and derivative generation."""

from __future__ import annotations

import hashlib
import io
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
from PIL import ExifTags, Image, ImageOps

from app.errors import SnapSphereError

ALLOWED_EVENT_MIMES = {"image/jpeg", "image/png", "video/mp4"}
ALLOWED_SELFIE_MIMES = {"image/jpeg", "image/png", "image/webp"}

MIME_TO_EXTENSION = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "video/mp4": ".mp4",
    "image/webp": ".webp",
}

SAFE_EXIF_TAG_NAMES = {
    "DateTimeOriginal",
    "DateTimeDigitized",
    "DateTime",
    "Make",
    "Model",
    "LensModel",
    "LensMake",
    "Orientation",
    "FocalLength",
    "FocalLengthIn35mmFilm",
    "ExposureTime",
    "FNumber",
    "ISOSpeedRatings",
    "PhotographicSensitivity",
    "Flash",
    "WhiteBalance",
    "Software",
}

GPS_EXIF_TAG_ID = 34853
EXIF_DATETIME_FORMATS = (
    "%Y:%m:%d %H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%Y:%m:%d %H:%M:%S%z",
)


def detect_magic_mime(data: bytes) -> str | None:
    """Detect real MIME type strictly from file header magic bytes."""
    if len(data) < 8:
        return None
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if len(data) >= 12 and data[4:8] == b"ftyp":
        major_brand = data[8:12]
        # Valid ISO BMFF / MP4 brands
        if all(32 <= b < 127 for b in major_brand):
            return "video/mp4"
    return None


def detect_magic_mime_from_file(path: Path) -> str | None:
    """Detect MIME type from the first 64 bytes of a file."""
    with path.open("rb") as fh:
        header = fh.read(64)
    return detect_magic_mime(header)


def validate_event_media_magic(
    header_or_bytes: bytes,
    declared_mime: str | None = None,
) -> str:
    """Verify magic bytes belong to JPEG, PNG, or MP4 and match declared media category."""
    detected = detect_magic_mime(header_or_bytes)
    if detected not in ALLOWED_EVENT_MIMES:
        raise SnapSphereError(
            status_code=400,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Unsupported media format. Only JPEG, PNG, and MP4 files are accepted.",
            details={"detected_mime": detected, "declared_mime": declared_mime},
        )
    if declared_mime and declared_mime.lower() not in ALLOWED_EVENT_MIMES:
        raise SnapSphereError(
            status_code=400,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Unsupported declared MIME type. Only image/jpeg, image/png, and video/mp4 are allowed.",
            details={"declared_mime": declared_mime},
        )
    return detected


def validate_selfie_magic(selfie_bytes: bytes) -> str:
    """Verify selfie magic bytes belong to JPEG, PNG, or WebP."""
    detected = detect_magic_mime(selfie_bytes)
    if detected not in ALLOWED_SELFIE_MIMES:
        raise SnapSphereError(
            status_code=400,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Unsupported selfie image format. Please upload a JPEG, PNG, or WebP image.",
            details={"detected_mime": detected},
        )
    return detected


def compute_sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def compute_sha256_file(path: Path, chunk_size: int = 1024 * 1024) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def sanitize_filename(filename: str) -> str:
    """Strip path segments and unsafe characters while keeping original basename readable."""
    base = Path(filename.replace("\\", "/")).name
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", base).strip()
    return cleaned or "media_file"


def _to_json_safe(value: Any) -> Any:
    """Convert Pillow EXIF IFDRational/bytes values into clean JSON primitives."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8", errors="ignore").strip("\x00 ")
        except Exception:
            return None
    if hasattr(value, "numerator") and hasattr(value, "denominator"):
        try:
            return float(value)
        except Exception:
            return None
    if isinstance(value, (list, tuple)):
        return [_to_json_safe(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _to_json_safe(v) for k, v in value.items()}
    return str(value)


def _parse_exif_datetime(raw: Any) -> datetime | None:
    if not isinstance(raw, str):
        return None
    raw = raw.strip().strip("\x00")
    for fmt in EXIF_DATETIME_FORMATS:
        try:
            dt = datetime.strptime(raw, fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            else:
                dt = dt.astimezone(timezone.utc)
            return dt
        except ValueError:
            continue
    return None


def extract_safe_exif(img: Image.Image) -> tuple[datetime | None, dict[str, Any]]:
    """Extract safe non-GPS EXIF tags (IFD0 + ExifIFD) and capture timestamp; GPS is strictly stripped."""
    safe: dict[str, Any] = {}
    captured_at: datetime | None = None

    try:
        exif = img.getexif()
    except Exception:
        return None, {}

    if not exif:
        return None, {}

    def _collect_ifd(ifd_mapping: Any) -> None:
        if not ifd_mapping:
            return
        for tag_id, value in ifd_mapping.items():
            if tag_id == GPS_EXIF_TAG_ID:
                continue
            tag_name = ExifTags.TAGS.get(tag_id)
            if not tag_name or "gps" in tag_name.lower():
                continue
            if tag_name not in SAFE_EXIF_TAG_NAMES:
                continue
            cleaned = _to_json_safe(value)
            if cleaned is not None and cleaned != "":
                safe[tag_name] = cleaned

    _collect_ifd(exif)
    try:
        exif_sub_ifd = exif.get_ifd(ExifTags.IFD.Exif)
        _collect_ifd(exif_sub_ifd)
    except Exception:
        pass

    for dt_key in ("DateTimeOriginal", "DateTimeDigitized", "DateTime"):
        if dt_key in safe:
            captured_at = _parse_exif_datetime(safe[dt_key])
            if captured_at is not None:
                break

    return captured_at, safe


def _encode_resized_jpeg(rgb_img: Image.Image, max_edge: int, quality: int) -> bytes:
    """Resize RGB image keeping aspect ratio and encode clean JPEG with zero EXIF/GPS."""
    copy_img = rgb_img.copy()
    copy_img.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    copy_img.save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def generate_photo_derivatives(
    source_path: Path,
) -> tuple[bytes, bytes, int, int, datetime | None, dict[str, Any]]:
    """Extract GPS-stripped EXIF, real dimensions, thumbnail JPEG (480px), and preview JPEG (1600px)."""
    with Image.open(source_path) as img:
        captured_at, safe_exif = extract_safe_exif(img)
        transposed = ImageOps.exif_transpose(img)
        width, height = transposed.size
        if transposed.mode not in ("RGB", "L"):
            rgb = transposed.convert("RGB")
        elif transposed.mode == "L":
            rgb = transposed.convert("RGB")
        else:
            rgb = transposed

        thumb_bytes = _encode_resized_jpeg(rgb, max_edge=480, quality=82)
        preview_bytes = _encode_resized_jpeg(rgb, max_edge=1600, quality=88)

    return thumb_bytes, preview_bytes, int(width), int(height), captured_at, safe_exif


def generate_video_derivatives(
    source_path: Path,
) -> tuple[bytes, bytes, int, int, int | None]:
    """Read MP4 metadata and extract a poster frame JPEG thumbnail + preview via OpenCV."""
    cap = cv2.VideoCapture(str(source_path))
    if not cap.isOpened():
        raise SnapSphereError(
            status_code=400,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Unable to decode video stream from MP4 file.",
        )

    try:
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration_ms: int | None = None
        if fps > 0 and frame_count > 0:
            duration_ms = int((frame_count / fps) * 1000)

        target_frame = min(max(0, int(frame_count * 0.1)), 30) if frame_count > 5 else 0
        if target_frame > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)

        ok, frame = cap.read()
        if not ok or frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()

        if not ok or frame is None:
            raise SnapSphereError(
                status_code=400,
                code="UNSUPPORTED_MEDIA_TYPE",
                message="MP4 contains no readable video frames.",
            )

        if width <= 0 or height <= 0:
            height, width = frame.shape[:2]

        rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        pil_img = Image.fromarray(rgb_frame)
        thumb_bytes = _encode_resized_jpeg(pil_img, max_edge=480, quality=82)
        preview_bytes = _encode_resized_jpeg(pil_img, max_edge=1600, quality=88)
        return thumb_bytes, preview_bytes, int(width), int(height), duration_ms
    finally:
        cap.release()
