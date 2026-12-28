"""Tests for SnapSphere v1.1: archive persistence, publish/deactivate, import report, notices, and archive face search."""

from __future__ import annotations

import asyncio
import csv
import io
import sqlite3
import sys
from datetime import timedelta
from pathlib import Path

import cv2
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth import rate_limiter
from app.config import get_settings
from app.db import init_db, reset_db_globals
from app.main import create_app
from app.models import MediaAsset, utc_now
from app.services.cv_pipeline import SnapSphereCVPipeline
from app.services.worker_service import reset_cv_pipeline

WORKSPACE_DIR = BACKEND_DIR.parent.parent
_LOCAL_PUBLIC_ASSETS = BACKEND_DIR.parent / "frontend" / "public" / "assets"
ASSETS_DIR = (
    _LOCAL_PUBLIC_ASSETS
    if (_LOCAL_PUBLIC_ASSETS / "gallery-01.jpg").is_file()
    else (WORKSPACE_DIR / "SnapSphere_Prototype" / "assets")
)
MODELS_DIR = BACKEND_DIR / "models_cv"


def _crop_single_face_png(image_path: Path, pad_ratio: float = 0.8) -> bytes:
    pipeline = SnapSphereCVPipeline(MODELS_DIR)
    faces, iw, ih = pipeline.extract_faces_from_image_path(image_path)
    assert faces
    target = max(faces, key=lambda f: f.bbox[2] * f.det_score)
    x, y, bw, bh = target.bbox
    img = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
    assert img is not None
    x0 = max(0, int(round(x - bw * pad_ratio)))
    y0 = max(0, int(round(y - bh * pad_ratio)))
    x1 = min(iw, int(round(x + bw * (1.0 + pad_ratio))))
    y1 = min(ih, int(round(y + bh * (1.0 + pad_ratio))))
    ok, buf = cv2.imencode(".png", img[y0:y1, x0:x1])
    assert ok
    return buf.tobytes()


@pytest.fixture()
def api_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, Path, Path]:
    db_path = tmp_path / "test_v11.db"
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_path.as_posix()}")
    monkeypatch.setenv("STORAGE_LOCAL_DIR", str(storage_dir))
    monkeypatch.setenv("CV_MODELS_DIR", str(MODELS_DIR))
    monkeypatch.setenv("JWT_SECRET_KEY", "test-v11-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("PBKDF2_ITERATIONS", "10000")
    monkeypatch.setenv("SEED_DEMO_ON_STARTUP", "false")

    get_settings.cache_clear()
    settings = get_settings()
    reset_db_globals(settings)
    reset_cv_pipeline()
    rate_limiter.clear()

    app = create_app()
    with TestClient(app) as client:
        yield client, storage_dir, db_path

    get_settings.cache_clear()
    reset_cv_pipeline()
    rate_limiter.clear()


def _register_and_auth(client: TestClient, email: str, name: str) -> dict[str, str]:
    resp = client.post(
        "/api/auth/register",
        json={"email": email, "password": "StrongPass123!", "full_name": name},
    )
    assert resp.status_code == 201, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def _create_event(client: TestClient, headers: dict[str, str], **overrides) -> dict:
    payload = {
        "title": "Karan & Priya",
        "function_type": "Wedding reception",
        "host_name": "The Mehta Family",
        "event_date": "2024-11-18",
        "venue": "Umaid Bhawan, Jodhpur",
        "welcome_line": "Memories preserved in style.",
        "gallery_browse_enabled": False,
        "strict_face_isolation": True,
        **overrides,
    }
    resp = client.post("/api/events", json=payload, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["event"]


def test_sqlite_v11_migration_adds_missing_columns(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Opening an existing v1.0 SQLite DB safely runs additive ALTER TABLE migrations."""
    legacy_db = tmp_path / "legacy_v10.db"
    conn = sqlite3.connect(legacy_db)
    conn.executescript(
        """
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          password_hash TEXT,
          role TEXT NOT NULL DEFAULT 'host',
          is_demo INTEGER NOT NULL DEFAULT 0,
          google_drive_connected INTEGER NOT NULL DEFAULT 0,
          google_drive_email TEXT,
          google_drive_refresh_token_enc TEXT,
          google_drive_token_expires_at TEXT,
          storage_quota_bytes INTEGER NOT NULL DEFAULT 10737418240,
          storage_used_bytes INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE events (
          id TEXT PRIMARY KEY,
          owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          slug TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          function_type TEXT NOT NULL,
          custom_function_label TEXT,
          host_name TEXT NOT NULL,
          event_date TEXT,
          venue TEXT,
          welcome_line TEXT,
          status TEXT NOT NULL DEFAULT 'qr_ready',
          banner_config_json TEXT NOT NULL,
          public_link_enabled INTEGER NOT NULL DEFAULT 1,
          face_search_enabled INTEGER NOT NULL DEFAULT 1,
          gallery_browse_enabled INTEGER NOT NULL DEFAULT 0,
          strict_face_isolation INTEGER NOT NULL DEFAULT 1,
          pin_hash TEXT,
          storage_provider TEXT NOT NULL DEFAULT 'local',
          drive_folder_id TEXT,
          drive_folder_name TEXT,
          retention_days INTEGER NOT NULL DEFAULT 30,
          expires_at TEXT,
          qr_version INTEGER NOT NULL DEFAULT 1,
          qr_rotated_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );
        INSERT INTO users (id, email, full_name, role, created_at, updated_at)
        VALUES ('u-legacy', 'legacy@example.com', 'Legacy Host', 'host', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');
        INSERT INTO events (
          id, owner_user_id, slug, title, function_type, host_name, banner_config_json, created_at, updated_at
        ) VALUES (
          'ev-legacy', 'u-legacy', 'legacyslug01', 'Legacy Gala', 'Wedding', 'Host', '{"template":"wisteria"}', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
        );
        """
    )
    conn.commit()
    conn.close()

    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{legacy_db.as_posix()}")
    get_settings.cache_clear()
    settings = get_settings()
    reset_db_globals(settings)
    asyncio.run(init_db())

    check_conn = sqlite3.connect(legacy_db)
    cols = {row[1] for row in check_conn.execute("PRAGMA table_info(events);").fetchall()}
    row = check_conn.execute(
        "SELECT event_state, publish_state, cross_event_archive_enabled, guest_page_config_json FROM events WHERE id='ev-legacy';"
    ).fetchone()
    check_conn.close()
    assert {"event_state", "publish_state", "cross_event_archive_enabled", "guest_page_config_json"}.issubset(cols)
    assert row is not None
    assert row[0] == "live"
    assert row[1] == "published"
    assert row[2] == 0
    assert "royal_purple_gold" in row[3]
    get_settings.cache_clear()


def test_archived_past_event_qr_remains_active_and_publish_deactivate_lifecycle(
    api_client: tuple[TestClient, Path, Path],
) -> None:
    client, _, db_path = api_client
    headers = _register_and_auth(client, "archivehost@example.com", "Archive Host")

    ev = _create_event(
        client,
        headers,
        title="2020 Family Reunion",
        event_date="2020-01-15",
        event_state="archived",
        publish_state="published",
    )
    assert ev["event_state"] == "archived"
    assert ev["publish_state"] == "published"
    assert ev["banner_config_json"]["template"] == "royal_purple_gold"
    assert ev["guest_page_config_json"]["background_preset"] == "royal_purple_gold"

    g1 = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    up = client.post(
        f"/api/uploads/{ev['id']}/direct",
        headers=headers,
        files={"file": ("reunion-01.jpg", g1, "image/jpeg")},
    )
    assert up.status_code == 201

    # Past event_date + archived state MUST remain accessible via QR
    landing = client.get(f"/api/guest/e/{ev['slug']}")
    assert landing.status_code == 200
    assert landing.json()["event"]["event_state"] == "archived"
    assert landing.json()["effective_notice"]["tone"] == "ready"
    assert "Archive updated" in landing.json()["effective_notice"]["text"]

    selfie = _crop_single_face_png(ASSETS_DIR / "gallery-01.jpg")
    search = client.post(
        f"/api/guest/e/{ev['slug']}/face-search",
        data={"consent_given": "true", "precision_mode": "strict"},
        files={"selfie": ("selfie.png", selfie, "image/png")},
    )
    assert search.status_code == 200
    assert len(search.json()["matches"]) == 1

    # Deactivate blocks guest QR immediately with 403 EVENT_LINK_DISABLED
    deact = client.post(f"/api/events/{ev['id']}/deactivate", headers=headers)
    assert deact.status_code == 200
    assert deact.json()["event"]["publish_state"] == "deactivated"
    assert deact.json()["event"]["public_link_enabled"] is False

    blocked = client.get(f"/api/guest/e/{ev['slug']}")
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "EVENT_LINK_DISABLED"

    # Re-publish restores guest QR access even for 2020 archived event
    pub = client.post(f"/api/events/{ev['id']}/publish", headers=headers)
    assert pub.status_code == 200
    assert pub.json()["event"]["publish_state"] == "published"
    assert pub.json()["event"]["public_link_enabled"] is True
    assert client.get(f"/api/guest/e/{ev['slug']}").status_code == 200

    # Even if expires_at were in the past on an archived event without status='expired', it remains open;
    # only explicit status='expired' returns 410 EVENT_EXPIRED
    past_iso = (utc_now() - timedelta(days=5)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    conn = sqlite3.connect(db_path)
    conn.execute("UPDATE events SET expires_at = ? WHERE id = ?", (past_iso, ev["id"]))
    conn.commit()
    conn.close()
    assert client.get(f"/api/guest/e/{ev['slug']}").status_code == 200

    patch_exp = client.patch(f"/api/events/{ev['id']}", headers=headers, json={"status": "expired"})
    assert patch_exp.status_code == 200
    expired_res = client.get(f"/api/guest/e/{ev['slug']}")
    assert expired_res.status_code == 410
    assert expired_res.json()["error"]["code"] == "EVENT_EXPIRED"


def test_import_report_json_and_csv(api_client: tuple[TestClient, Path, Path]) -> None:
    client, _, _ = api_client
    headers = _register_and_auth(client, "import@example.com", "Import Host")
    ev = _create_event(client, headers, title="USB Archive Import", event_state="archived")

    batch = client.post(
        f"/api/uploads/{ev['id']}/batch",
        headers=headers,
        json={"label": "USB Drive 1", "source_type": "folder_watcher", "total_files": 2, "total_bytes": 70000},
    ).json()["batch"]

    g1 = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    assert (
        client.post(
            f"/api/uploads/{ev['id']}/direct",
            headers=headers,
            data={"batch_id": batch["id"]},
            files={"file": ("photo_1.jpg", g1, "image/jpeg")},
        ).status_code
        == 201
    )
    # Duplicate upload increments duplicate_files
    assert (
        client.post(
            f"/api/uploads/{ev['id']}/direct",
            headers=headers,
            data={"batch_id": batch["id"]},
            files={"file": ("photo_1_dup.jpg", g1, "image/jpeg")},
        ).status_code
        == 200
    )

    rep_json = client.get(f"/api/events/{ev['id']}/import-report", headers=headers)
    assert rep_json.status_code == 200, rep_json.text
    rj = rep_json.json()
    assert rj["event_id"] == ev["id"]
    assert rj["event_state"] == "archived"
    assert rj["publish_state"] == "published"
    assert rj["total_batches"] == 1
    assert rj["accepted_media"] == 1
    assert rj["duplicates_skipped"] == 1
    assert rj["failed_files"] == 0
    assert rj["faces_indexed"] >= 2
    assert rj["storage_used_bytes"] == len(g1)

    rep_csv = client.get(f"/api/events/{ev['id']}/import-report?format=csv", headers=headers)
    assert rep_csv.status_code == 200
    assert rep_csv.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(rep_csv.text)))
    assert len(rows) == 1
    assert rows[0]["event_id"] == ev["id"]
    assert rows[0]["duplicate_files"] == "1"


def test_automated_and_manual_guest_notices_truthfulness(
    api_client: tuple[TestClient, Path, Path],
) -> None:
    client, _, db_path = api_client
    headers = _register_and_auth(client, "notices@example.com", "Notice Host")
    ev = _create_event(client, headers, title="Notice Check Gala", event_state="live")

    # 1. Empty event -> info notice, never claims ready
    empty_res = client.get(f"/api/guest/e/{ev['slug']}").json()
    assert empty_res["processing_summary"]["ready_media_count"] == 0
    assert empty_res["effective_notice"] == {
        "enabled": True,
        "text": "Event QR is active — awaiting the first photo upload batch.",
        "tone": "info",
        "source": "auto",
    }

    # 2. Upload real asset -> ready notice
    g2 = (ASSETS_DIR / "gallery-02.jpg").read_bytes()
    up = client.post(
        f"/api/uploads/{ev['id']}/direct",
        headers=headers,
        files={"file": ("g2.jpg", g2, "image/jpeg")},
    )
    assert up.status_code == 201
    ready_res = client.get(f"/api/guest/e/{ev['slug']}").json()
    assert ready_res["processing_summary"]["ready_media_count"] == 1
    assert ready_res["effective_notice"]["tone"] == "ready"
    assert ready_res["effective_notice"]["source"] == "auto"

    # 3. Simulate a pending media asset in DB -> MUST switch to processing notice (never ready!)
    conn = sqlite3.connect(db_path)
    now_iso = utc_now().strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    conn.execute(
        """
        INSERT INTO media_assets (
          id, event_id, media_type, original_filename, mime_type, file_size_bytes,
          sha256_checksum, storage_provider, original_storage_key, processing_status,
          uploaded_chunks, total_chunks, retry_count, face_count, created_at, updated_at
        ) VALUES (?, ?, 'photo', 'pending.jpg', 'image/jpeg', 1234, ?, 'local', 'pending_key', 'face_indexing', 1, 1, 0, 0, ?, ?)
        """,
        ("pending-media-1", ev["id"], "a" * 64, now_iso, now_iso),
    )
    conn.commit()
    conn.close()

    pending_res = client.get(f"/api/guest/e/{ev['slug']}").json()
    assert pending_res["processing_summary"]["pending_media_count"] == 1
    assert pending_res["effective_notice"] == {
        "enabled": True,
        "text": "More photos are being uploaded and indexed. Check back shortly.",
        "tone": "processing",
        "source": "auto",
    }

    # 4. Manual notice persists until host disables notice_enabled
    patch_manual = client.patch(
        f"/api/events/{ev['id']}",
        headers=headers,
        json={
            "guest_page_config_json": {
                "notice_enabled": True,
                "notice_mode": "manual",
                "notice_manual_text": "Stage highlights uploading tonight at 9 PM.",
            }
        },
    )
    assert patch_manual.status_code == 200
    manual_res = client.get(f"/api/guest/e/{ev['slug']}").json()
    assert manual_res["effective_notice"] == {
        "enabled": True,
        "text": "Stage highlights uploading tonight at 9 PM.",
        "tone": "info",
        "source": "manual",
    }

    # 5. Host disables notice_enabled -> disabled envelope
    patch_off = client.patch(
        f"/api/events/{ev['id']}",
        headers=headers,
        json={"guest_page_config_json": {"notice_enabled": False}},
    )
    assert patch_off.status_code == 200
    off_res = client.get(f"/api/guest/e/{ev['slug']}").json()
    assert off_res["effective_notice"] == {
        "enabled": False,
        "text": None,
        "tone": "info",
        "source": "auto",
    }


def test_cross_event_archive_face_search_isolation_and_grouping(
    api_client: tuple[TestClient, Path, Path],
) -> None:
    client, _, _ = api_client
    headers_a = _register_and_auth(client, "hosta_arch@example.com", "Host A")
    headers_b = _register_and_auth(client, "hostb_arch@example.com", "Host B")

    g1 = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    g3 = (ASSETS_DIR / "gallery-03.jpg").read_bytes()

    ev_origin = _create_event(
        client,
        headers_a,
        title="Live Reception",
        event_state="live",
        cross_event_archive_enabled=True,
    )
    ev_archive = _create_event(
        client,
        headers_a,
        title="2023 Engagement Archive",
        event_date="2023-05-01",
        event_state="archived",
        cross_event_archive_enabled=True,
    )
    ev_opt_out = _create_event(
        client,
        headers_a,
        title="Private Non-Archive Event",
        cross_event_archive_enabled=False,
    )
    ev_deactivated = _create_event(
        client,
        headers_a,
        title="Deactivated Archive Event",
        event_state="archived",
        cross_event_archive_enabled=True,
        publish_state="deactivated",
    )
    ev_pin_locked = _create_event(
        client,
        headers_a,
        title="PIN Locked Sibling",
        event_state="archived",
        cross_event_archive_enabled=True,
        pin="9999",
    )
    ev_other_host = _create_event(
        client,
        headers_b,
        title="Host B Archive",
        event_state="archived",
        cross_event_archive_enabled=True,
    )

    m_origin = client.post(
        f"/api/uploads/{ev_origin['id']}/direct", headers=headers_a, files={"file": ("g1.jpg", g1, "image/jpeg")}
    ).json()["media"]["id"]
    m_arch_match = client.post(
        f"/api/uploads/{ev_archive['id']}/direct", headers=headers_a, files={"file": ("g1.jpg", g1, "image/jpeg")}
    ).json()["media"]["id"]
    m_arch_other = client.post(
        f"/api/uploads/{ev_archive['id']}/direct", headers=headers_a, files={"file": ("g3.jpg", g3, "image/jpeg")}
    ).json()["media"]["id"]

    # Seed same photo into excluded events to prove none of them ever leak
    for excluded_ev, hdr in (
        (ev_opt_out, headers_a),
        (ev_deactivated, headers_a),
        (ev_pin_locked, headers_a),
        (ev_other_host, headers_b),
    ):
        assert (
            client.post(
                f"/api/uploads/{excluded_ev['id']}/direct",
                headers=hdr,
                files={"file": ("g1.jpg", g1, "image/jpeg")},
            ).status_code
            == 201
        )

    selfie = _crop_single_face_png(ASSETS_DIR / "gallery-01.jpg")

    # Reject if origin event has cross_event_archive_enabled=false
    disabled_res = client.post(
        f"/api/guest/e/{ev_opt_out['slug']}/archive-face-search",
        data={"consent_given": "true", "archive_opt_in": "true"},
        files={"selfie": ("selfie.png", selfie, "image/png")},
    )
    assert disabled_res.status_code == 403
    assert disabled_res.json()["error"]["code"] == "CROSS_EVENT_ARCHIVE_DISABLED"

    # Reject if archive_opt_in != true
    no_opt_in = client.post(
        f"/api/guest/e/{ev_origin['slug']}/archive-face-search",
        data={"consent_given": "true", "archive_opt_in": "false"},
        files={"selfie": ("selfie.png", selfie, "image/png")},
    )
    assert no_opt_in.status_code == 403
    assert no_opt_in.json()["error"]["code"] == "ARCHIVE_OPT_IN_REQUIRED"

    # Valid opt-in archive search returns ONLY ev_origin & ev_archive, strictly matched photos only
    ok_res = client.post(
        f"/api/guest/e/{ev_origin['slug']}/archive-face-search",
        data={"consent_given": "true", "archive_opt_in": "true", "precision_mode": "strict"},
        files={"selfie": ("selfie.png", selfie, "image/png")},
    )
    assert ok_res.status_code == 200, ok_res.text
    body = ok_res.json()
    assert body["total_matches"] == 2
    returned_event_ids = {g["event"]["id"] for g in body["groups"]}
    assert returned_event_ids == {ev_origin["id"], ev_archive["id"]}

    group_by_ev = {g["event"]["id"]: g for g in body["groups"]}
    assert [m["id"] for m in group_by_ev[ev_origin["id"]]["matches"]] == [m_origin]
    assert [m["id"] for m in group_by_ev[ev_archive["id"]]["matches"]] == [m_arch_match]

    # Verify per-event search_token isolation: archive token can download m_arch_match, NEVER m_arch_other
    arch_token = group_by_ev[ev_archive["id"]]["search_token"]
    assert (
        client.get(
            f"/api/guest/e/{ev_archive['slug']}/media/{m_arch_match}/download?search_token={arch_token}"
        ).status_code
        == 200
    )
    denied = client.get(
        f"/api/guest/e/{ev_archive['slug']}/media/{m_arch_other}/download?search_token={arch_token}"
    )
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "MEDIA_ACCESS_DENIED"


def test_royal_purple_gold_pdf_and_text_orders(api_client: tuple[TestClient, Path, Path]) -> None:
    client, _, _ = api_client
    headers = _register_and_auth(client, "royalpdf@example.com", "Royal Host")

    for order in ("names_first", "event_first", "welcome_first", "scan_first"):
        ev = _create_event(
            client,
            headers,
            title=f"Royal {order}",
            banner_config_json={"template": "royal_purple_gold", "font_style": "script"},
            guest_page_config_json={"background_preset": "royal_purple_gold", "text_order": order},
        )
        pdf = client.get(f"/api/events/{ev['id']}/banner/pdf?paper_size=A3", headers=headers)
        assert pdf.status_code == 200
        assert pdf.headers["content-type"] == "application/pdf"
        assert pdf.content[:5] == b"%PDF-"
        assert len(pdf.content) > 1500
