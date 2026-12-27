"""Streaming / temp-spooled ZIP archive builder for selected event originals."""

from __future__ import annotations

import os
import tempfile
import zipfile
from collections.abc import Iterator
from pathlib import Path

from app.services.media_service import sanitize_filename


def disambiguate_filenames(items: list[tuple[str, str]]) -> dict[str, str]:
    """Return {media_id: unique_archive_filename} preventing collisions and traversal."""
    used: dict[str, int] = {}
    resolved: dict[str, str] = {}

    for media_id, raw_name in items:
        clean = sanitize_filename(raw_name)
        stem = Path(clean).stem
        suffix = Path(clean).suffix
        candidate_key = clean.lower()

        if candidate_key not in used:
            used[candidate_key] = 1
            resolved[media_id] = clean
        else:
            count = used[candidate_key] + 1
            while True:
                alt = f"{stem} ({count}){suffix}"
                if alt.lower() not in used:
                    used[candidate_key] = count
                    used[alt.lower()] = 1
                    resolved[media_id] = alt
                    break
                count += 1

    return resolved


def build_temp_zip_from_paths(entries: list[tuple[str, Path]]) -> tuple[Path, int]:
    """Write selected original files into a temp ZIP (ZIP_STORED) and return (temp_path, total_bytes)."""
    fd, tmp_name = tempfile.mkstemp(prefix="snapsphere_zip_", suffix=".zip")
    os.close(fd)
    tmp_path = Path(tmp_name)

    with zipfile.ZipFile(tmp_path, mode="w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
        for arcname, src_path in entries:
            zf.write(src_path, arcname=arcname)

    return tmp_path, tmp_path.stat().st_size


def iter_file_and_cleanup(path: Path, chunk_size: int = 256 * 1024) -> Iterator[bytes]:
    """Stream file chunks and remove temporary ZIP file cleanly on completion."""
    try:
        with path.open("rb") as fh:
            while True:
                chunk = fh.read(chunk_size)
                if not chunk:
                    break
                yield chunk
    finally:
        try:
            path.unlink(missing_ok=True)
        except Exception:
            pass
