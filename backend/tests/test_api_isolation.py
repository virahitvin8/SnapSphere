"""Comprehensive FastAPI backend API, RBAC, upload, and strict face-isolation tests."""

from __future__ import annotations

import hashlib
import io
import sys
import zipfile
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import ExifTags, Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth import rate_limiter
from app.config import get_settings
from app.db import reset_db_globals
from app.main import create_app
from app.services.cv_pipeline import CV_MODEL_VERSION, SnapSphereCVPipeline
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
    """Extract the largest detected face from a multi-face photo as in-memory PNG bytes."""
    pipeline = SnapSphereCVPipeline(MODELS_DIR)
    faces, iw, ih = pipeline.extract_faces_from_image_path(image_path)
    assert faces, f"No faces detected in {image_path}"
    target = max(faces, key=lambda f: f.bbox[2] * f.det_score)
    x, y, bw, bh = target.bbox
    img = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
    assert img is not None
    x0 = max(0, int(round(x - bw * pad_ratio)))
    y0 = max(0, int(round(y - bh * pad_ratio)))
    x1 = min(iw, int(round(x + bw * (1.0 + pad_ratio))))
    y1 = min(ih, int(round(y + bh * (1.0 + pad_ratio))))
    crop = img[y0:y1, x0:x1]
    ok, buf = cv2.imencode(".png", crop)
    assert ok
    return buf.tobytes()


@pytest.fixture()
def api_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, Path]:
    """Provide an isolated FastAPI TestClient backed by a fresh temp SQLite DB & storage dir."""
    db_path = tmp_path / "test_snapsphere.db"
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_path.as_posix()}")
    monkeypatch.setenv("STORAGE_LOCAL_DIR", str(storage_dir))
    monkeypatch.setenv("CV_MODELS_DIR", str(MODELS_DIR))
    monkeypatch.setenv("JWT_SECRET_KEY", "test-only-jwt-secret-key-at-least-32-chars")
    monkeypatch.setenv("PBKDF2_ITERATIONS", "10000")
    monkeypatch.setenv("SEED_DEMO_ON_STARTUP", "false")
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("R2_ACCOUNT_ID", raising=False)

    get_settings.cache_clear()
    settings = get_settings()
    reset_db_globals(settings)
    reset_cv_pipeline()
    rate_limiter.clear()

    app = create_app()
    with TestClient(app) as client:
        yield client, storage_dir

    get_settings.cache_clear()
    reset_cv_pipeline()
    rate_limiter.clear()


def _register_and_auth(client: TestClient, email: str, name: str, password: str = "StrongPass123!") -> tuple[dict[str, str], dict]:
    resp = client.post(
        "/api/auth/register",
        json={"email": email, "password": password, "full_name": name},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data


def _create_event(client: TestClient, headers: dict[str, str], **overrides) -> dict:
    payload = {
        "title": "Aarav & Meera Reception",
        "function_type": "Wedding reception",
        "host_name": "The Kapoor Family",
        "event_date": "2027-03-10",
        "venue": "Taj Palace, Jaipur",
        "welcome_line": "Welcome to our evening celebration.",
        "gallery_browse_enabled": False,
        "strict_face_isolation": True,
        **overrides,
    }
    resp = client.post("/api/events", json=payload, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["event"]


def test_health_and_demo_session_idempotent(api_client: tuple[TestClient, Path]) -> None:
    client, _ = api_client

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert health.json()["database"] == "sqlite"
    assert health.json()["cv_model_version"] == CV_MODEL_VERSION

    demo1 = client.post("/api/auth/demo-session")
    assert demo1.status_code == 200, demo1.text
    d1 = demo1.json()
    assert d1["user"]["is_demo"] is True
    assert d1["demo_event_id"]
    assert d1["demo_event_slug"]

    demo_headers = {"Authorization": f"Bearer {d1['access_token']}"}
    proc = client.get(f"/api/events/{d1['demo_event_id']}/processing", headers=demo_headers)
    assert proc.status_code == 200
    assert proc.json()["counts"]["total"] == 6
    assert proc.json()["counts"]["ready"] == 6
    assert proc.json()["counts"]["faces_detected_total"] >= 12

    # Second demo-session call reuses existing seeded live & archive events without duplicating
    demo2 = client.post("/api/auth/demo-session")
    assert demo2.status_code == 200
    assert demo2.json()["demo_event_id"] == d1["demo_event_id"]

    ev_list = client.get("/api/events", headers=demo_headers)
    assert ev_list.status_code == 200
    assert ev_list.json()["total"] == 2
    states = {ev["event_state"] for ev in ev_list.json()["events"]}
    assert states == {"live", "archived"}


def test_register_login_and_cross_host_isolation(api_client: tuple[TestClient, Path]) -> None:
    client, _ = api_client

    headers_a, reg_a = _register_and_auth(client, "hosta@example.com", "Host A")
    headers_b, _ = _register_and_auth(client, "hostb@example.com", "Host B")

    # Duplicate email conflict
    dup = client.post(
        "/api/auth/register",
        json={"email": "hosta@example.com", "password": "StrongPass123!", "full_name": "Dup"},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "CONFLICT"

    # Wrong password rejected
    bad_login = client.post(
        "/api/auth/login",
        json={"email": "hosta@example.com", "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401
    assert bad_login.json()["error"]["code"] == "UNAUTHORIZED"

    # Valid login works
    ok_login = client.post(
        "/api/auth/login",
        json={"email": "hosta@example.com", "password": "StrongPass123!"},
    )
    assert ok_login.status_code == 200
    assert ok_login.json()["user"]["id"] == reg_a["user"]["id"]

    event_a = _create_event(client, headers_a, title="Host A Gala", function_type="Corporate event")
    assert "<svg" in event_a["qr_svg"]

    # Host B cannot list, read, edit, rotate, export, or delete Host A's event
    list_b = client.get("/api/events", headers=headers_b)
    assert list_b.status_code == 200
    assert list_b.json()["total"] == 0

    for method, path in [
        ("GET", f"/api/events/{event_a['id']}"),
        ("PATCH", f"/api/events/{event_a['id']}"),
        ("DELETE", f"/api/events/{event_a['id']}"),
        ("POST", f"/api/events/{event_a['id']}/rotate-qr"),
        ("GET", f"/api/events/{event_a['id']}/activity"),
        ("GET", f"/api/events/{event_a['id']}/banner/pdf"),
        ("GET", f"/api/events/{event_a['id']}/invites"),
        ("GET", f"/api/events/{event_a['id']}/backup/manifest"),
    ]:
        kwargs = {"json": {"title": "Hijacked"}} if method == "PATCH" else {}
        res = client.request(method, path, headers=headers_b, **kwargs)
        assert res.status_code == 403, f"Expected 403 on {method} {path}, got {res.status_code}"
        assert res.json()["error"]["code"] == "FORBIDDEN"


def test_photographer_invite_scoped_upload_and_immediate_revocation(api_client: tuple[TestClient, Path]) -> None:
    client, _ = api_client
    headers_a, _ = _register_and_auth(client, "studio@example.com", "Studio Host")

    event_1 = _create_event(client, headers_a, title="Birthday Bash", function_type="Birthday")
    event_2 = _create_event(client, headers_a, title="Second Event", function_type="Conference")

    # Host creates photographer invite scoped ONLY to event_1
    inv_resp = client.post(
        f"/api/events/{event_1['id']}/invites",
        json={"photographer_name": "Kiran Rao", "photographer_email": "kiran@lens.example", "expires_in_hours": 48},
        headers=headers_a,
    )
    assert inv_resp.status_code == 201, inv_resp.text
    inv_data = inv_resp.json()
    invite_id = inv_data["invite"]["id"]
    invite_token = inv_data["invite_token"]
    assert invite_token.startswith("ss_inv_")

    # Photographer verifies invite token -> gets scoped JWT
    verify_resp = client.post("/api/photographer/verify-token", json={"invite_token": invite_token})
    assert verify_resp.status_code == 200, verify_resp.text
    photo_jwt = verify_resp.json()["access_token"]
    photo_headers = {"Authorization": f"Bearer {photo_jwt}"}

    me_resp = client.get("/api/auth/me", headers=photo_headers)
    assert me_resp.status_code == 200
    assert me_resp.json()["role"] == "photographer"
    assert me_resp.json()["scoped_event_id"] == event_1["id"]

    # Photographer can access event_1 & upload to event_1
    assert client.get(f"/api/events/{event_1['id']}", headers=photo_headers).status_code == 200
    g1_bytes = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    up_resp = client.post(
        f"/api/uploads/{event_1['id']}/direct",
        headers=photo_headers,
        files={"file": ("camera_001.jpg", g1_bytes, "image/jpeg")},
    )
    assert up_resp.status_code == 201, up_resp.text
    assert up_resp.json()["duplicate"] is False

    # Photographer is blocked from event_2, host-only PATCH, invite creation, and storage overview
    assert client.get(f"/api/events/{event_2['id']}", headers=photo_headers).status_code == 403
    assert (
        client.post(
            f"/api/uploads/{event_2['id']}/direct",
            headers=photo_headers,
            files={"file": ("x.jpg", g1_bytes, "image/jpeg")},
        ).status_code
        == 403
    )
    assert client.patch(f"/api/events/{event_1['id']}", json={"title": "Edited"}, headers=photo_headers).status_code == 403
    assert client.get("/api/storage/overview", headers=photo_headers).status_code == 403

    # Host revokes invite -> existing photographer JWT is immediately rejected
    rev_resp = client.delete(f"/api/events/{event_1['id']}/invites/{invite_id}", headers=headers_a)
    assert rev_resp.status_code == 200
    assert rev_resp.json()["status"] == "revoked"

    blocked_get = client.get(f"/api/events/{event_1['id']}", headers=photo_headers)
    assert blocked_get.status_code == 403
    assert blocked_get.json()["error"]["code"] == "INVITE_REVOKED_OR_EXPIRED"

    blocked_upload = client.post(
        f"/api/uploads/{event_1['id']}/direct",
        headers=photo_headers,
        files={"file": ("camera_002.jpg", (ASSETS_DIR / "gallery-02.jpg").read_bytes(), "image/jpeg")},
    )
    assert blocked_upload.status_code == 403
    assert blocked_upload.json()["error"]["code"] == "INVITE_REVOKED_OR_EXPIRED"

    # Re-verifying revoked token also rejected
    reverify = client.post("/api/photographer/verify-token", json={"invite_token": invite_token})
    assert reverify.status_code == 403
    assert reverify.json()["error"]["code"] == "INVITE_REVOKED_OR_EXPIRED"


def test_chunked_upload_resume_sha256_dedup_and_magic_bytes(api_client: tuple[TestClient, Path]) -> None:
    client, _ = api_client
    headers, _ = _register_and_auth(client, "chunks@example.com", "Chunk Host")
    event = _create_event(client, headers)

    batch_resp = client.post(
        f"/api/uploads/{event['id']}/batch",
        headers=headers,
        json={"label": "Card A", "source_type": "web_uppy", "total_files": 1, "total_bytes": 1000},
    )
    assert batch_resp.status_code == 201
    batch_id = batch_resp.json()["batch"]["id"]

    raw_bytes = (ASSETS_DIR / "gallery-02.jpg").read_bytes()
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    mid = len(raw_bytes) // 2
    chunk0, chunk1 = raw_bytes[:mid], raw_bytes[mid:]

    # Init 2-chunk upload
    init_resp = client.post(
        f"/api/uploads/{event['id']}/init",
        headers=headers,
        json={
            "batch_id": batch_id,
            "original_filename": "DSC_2001.JPG",
            "mime_type": "image/jpeg",
            "file_size_bytes": len(raw_bytes),
            "sha256_checksum": sha256,
            "total_chunks": 2,
        },
    )
    assert init_resp.status_code == 201
    upload_id = init_resp.json()["upload_id"]
    media_id = init_resp.json()["media_id"]

    # Upload chunk 0 (raw binary)
    c0_resp = client.put(
        f"/api/uploads/{event['id']}/chunk/{upload_id}?chunk_index=0",
        headers={**headers, "Content-Type": "application/octet-stream"},
        content=chunk0,
    )
    assert c0_resp.status_code == 200
    assert c0_resp.json()["uploaded_chunks"] == 1

    # Resume check via init returns received_chunks=[0]
    resume_resp = client.post(
        f"/api/uploads/{event['id']}/init",
        headers=headers,
        json={
            "batch_id": batch_id,
            "original_filename": "DSC_2001.JPG",
            "mime_type": "image/jpeg",
            "file_size_bytes": len(raw_bytes),
            "sha256_checksum": sha256,
            "total_chunks": 2,
        },
    )
    assert resume_resp.status_code == 201
    assert resume_resp.json()["resumed"] is True
    assert resume_resp.json()["received_chunks"] == [0]

    # Upload chunk 1 (multipart)
    c1_resp = client.put(
        f"/api/uploads/{event['id']}/chunk/{upload_id}?chunk_index=1",
        headers=headers,
        files={"chunk": ("chunk1", chunk1, "application/octet-stream")},
    )
    assert c1_resp.status_code == 200
    assert c1_resp.json()["uploaded_chunks"] == 2

    # Wrong checksum on complete is rejected
    bad_complete = client.post(
        f"/api/uploads/{event['id']}/complete/{upload_id}",
        headers=headers,
        json={"sha256_checksum": "0" * 64},
    )
    assert bad_complete.status_code == 400
    assert bad_complete.json()["error"]["code"] == "CHECKSUM_MISMATCH"

    # Re-upload chunks? Wait: bad_complete on explicit mismatch shouldn't block clean test; verify with fresh file for valid complete
    # Actually let's test valid complete first on a clean upload, and test bad_complete on a separate upload!
    # Wait: bad_complete already assembled & deleted original_storage_key above, so let's do valid complete on gallery-04.jpg!
    raw_g4 = (ASSETS_DIR / "gallery-04.jpg").read_bytes()
    sha_g4 = hashlib.sha256(raw_g4).hexdigest()
    init4 = client.post(
        f"/api/uploads/{event['id']}/init",
        headers=headers,
        json={
            "batch_id": batch_id,
            "original_filename": "DSC_2004.JPG",
            "mime_type": "image/jpeg",
            "file_size_bytes": len(raw_g4),
            "sha256_checksum": sha_g4,
            "total_chunks": 2,
        },
    ).json()
    uid4 = init4["upload_id"]
    mid4 = len(raw_g4) // 2
    assert client.put(
        f"/api/uploads/{event['id']}/chunk/{uid4}?chunk_index=0",
        headers={**headers, "Content-Type": "application/octet-stream"},
        content=raw_g4[:mid4],
    ).status_code == 200
    assert client.put(
        f"/api/uploads/{event['id']}/chunk/{uid4}?chunk_index=1",
        headers={**headers, "Content-Type": "application/octet-stream"},
        content=raw_g4[mid4:],
    ).status_code == 200

    comp4 = client.post(
        f"/api/uploads/{event['id']}/complete/{uid4}",
        headers=headers,
        json={"sha256_checksum": sha_g4},
    )
    assert comp4.status_code == 200, comp4.text
    assert comp4.json()["media"]["sha256_checksum"] == sha_g4

    retry = client.post(
        f"/api/uploads/{event['id']}/complete/{uid4}",
        headers=headers, json={"sha256_checksum": sha_g4},
    )
    assert retry.status_code == 200
    assert retry.json()["media"]["id"] == comp4.json()["media"]["id"]
    late = client.put(
        f"/api/uploads/{event['id']}/chunk/{uid4}?chunk_index=0",
        headers=headers, content=chunk0,
    )
    assert late.status_code == 409

    # Processing endpoint shows ready + faces
    proc = client.get(f"/api/events/{event['id']}/processing", headers=headers)
    assert proc.status_code == 200
    assert proc.json()["counts"]["ready"] == 1
    assert proc.json()["counts"]["faces_detected_total"] >= 2

    # SHA-256 duplicate init returns 200 duplicate=True without upload
    dup_init = client.post(
        f"/api/uploads/{event['id']}/init",
        headers=headers,
        json={
            "batch_id": batch_id,
            "original_filename": "DSC_2004_COPY.JPG",
            "mime_type": "image/jpeg",
            "file_size_bytes": len(raw_g4),
            "sha256_checksum": sha_g4,
            "total_chunks": 2,
        },
    )
    assert dup_init.status_code == 200
    assert dup_init.json()["duplicate"] is True
    assert dup_init.json()["upload_required"] is False

    # A valid digest must not allow a larger file than the quota check covered.
    base = f"/api/uploads/{event['id']}"
    oversized = client.post(f"{base}/init", headers=headers, json={
        "batch_id": batch_id, "original_filename": "size.jpg",
        "mime_type": "image/jpeg", "file_size_bytes": len(raw_bytes) - 1,
        "sha256_checksum": sha256, "total_chunks": 2,
    })
    assert oversized.status_code == 201
    uid = oversized.json()["upload_id"]
    for index, part in enumerate((chunk0, chunk1)):
        sent = client.put(f"{base}/chunk/{uid}?chunk_index={index}", headers=headers, content=part)
        assert sent.status_code == 200
    mismatch = client.post(f"{base}/complete/{uid}", headers=headers, json={"sha256_checksum": sha256})
    assert mismatch.status_code == 400
    assert mismatch.json()["error"]["code"] == "SIZE_MISMATCH"

    # Fake JPEG magic bytes rejected
    fake_upload = client.post(
        f"/api/uploads/{event['id']}/direct",
        headers=headers,
        files={"file": ("malware.jpg", b"NOT_A_REAL_JPEG_BYTES_123456", "image/jpeg")},
    )
    assert fake_upload.status_code == 400
    assert fake_upload.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"


def test_qr_slug_rotation_invalidates_old_slug(api_client: tuple[TestClient, Path]) -> None:
    client, _ = api_client
    headers, _ = _register_and_auth(client, "qr@example.com", "QR Host")
    event = _create_event(client, headers)
    old_slug = event["slug"]

    assert client.get(f"/api/guest/e/{old_slug}").status_code == 200

    rot = client.post(f"/api/events/{event['id']}/rotate-qr", headers=headers)
    assert rot.status_code == 200
    new_slug = rot.json()["slug"]
    assert new_slug != old_slug
    assert rot.json()["qr_version"] == 2
    assert "<svg" in rot.json()["qr_svg"]

    old_res = client.get(f"/api/guest/e/{old_slug}")
    assert old_res.status_code == 404
    assert old_res.json()["error"]["code"] == "EVENT_NOT_FOUND"

    new_res = client.get(f"/api/guest/e/{new_slug}")
    assert new_res.status_code == 200


def test_guest_pin_gate_and_strict_face_isolation(api_client: tuple[TestClient, Path]) -> None:
    client, storage_dir = api_client
    headers, _ = _register_and_auth(client, "privacy@example.com", "Privacy Host")

    event_a = _create_event(
        client,
        headers,
        title="PIN Protected Reception",
        pin="4821",
        gallery_browse_enabled=False,
        strict_face_isolation=True,
    )
    event_b = _create_event(client, headers, title="Other Event B", gallery_browse_enabled=True)

    g1_bytes = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    g3_bytes = (ASSETS_DIR / "gallery-03.jpg").read_bytes()
    g6_bytes = (ASSETS_DIR / "gallery-06.jpg").read_bytes()

    up1 = client.post(f"/api/uploads/{event_a['id']}/direct", headers=headers, files={"file": ("gallery-01.jpg", g1_bytes, "image/jpeg")})
    up2 = client.post(f"/api/uploads/{event_a['id']}/direct", headers=headers, files={"file": ("gallery-03.jpg", g3_bytes, "image/jpeg")})
    up_b = client.post(f"/api/uploads/{event_b['id']}/direct", headers=headers, files={"file": ("gallery-06.jpg", g6_bytes, "image/jpeg")})
    assert up1.status_code == 201 and up2.status_code == 201 and up_b.status_code == 201

    media_1 = up1.json()["media"]["id"]
    media_2 = up2.json()["media"]["id"]
    media_b = up_b.json()["media"]["id"]
    slug_a = event_a["slug"]
    slug_b = event_b["slug"]

    # PIN gate checks
    landing = client.get(f"/api/guest/e/{slug_a}")
    assert landing.status_code == 200
    assert landing.json()["event"]["pin_required"] is True
    assert landing.json()["event"]["pin_verified"] is False
    assert landing.json()["processing_summary"]["ready_media_count"] == 0

    assert client.get(f"/api/guest/e/{slug_a}/gallery").status_code == 401
    bad_pin = client.post(f"/api/guest/e/{slug_a}/verify-pin", json={"pin": "0000"})
    assert bad_pin.status_code == 403
    assert bad_pin.json()["error"]["code"] == "PIN_INVALID"

    ok_pin = client.post(f"/api/guest/e/{slug_a}/verify-pin", json={"pin": "4821"})
    assert ok_pin.status_code == 200
    pin_token = ok_pin.json()["pin_token"]
    pin_headers = {"X-Pin-Token": pin_token}

    # Missing search_token MUST return 403 SEARCH_TOKEN_REQUIRED across gallery, thumb, download, zip
    g_no_tok = client.get(f"/api/guest/e/{slug_a}/gallery", headers=pin_headers)
    assert g_no_tok.status_code == 403
    assert g_no_tok.json()["error"]["code"] == "SEARCH_TOKEN_REQUIRED"

    assert client.get(f"/api/guest/e/{slug_a}/media/{media_1}/thumbnail", headers=pin_headers).status_code == 403
    assert client.get(f"/api/guest/e/{slug_a}/media/{media_1}/download", headers=pin_headers).status_code == 403
    assert (
        client.post(f"/api/guest/e/{slug_a}/download-zip", headers=pin_headers, json={"media_ids": [media_1]}).status_code
        == 403
    )

    # Consent enforcement & 0-face admission check
    selfie_bytes = _crop_single_face_png(ASSETS_DIR / "gallery-01.jpg", pad_ratio=0.8)
    no_consent = client.post(
        f"/api/guest/e/{slug_a}/face-search",
        headers=pin_headers,
        data={"consent_given": "false", "precision_mode": "strict"},
        files={"selfie": ("selfie.png", selfie_bytes, "image/png")},
    )
    assert no_consent.status_code == 400
    assert no_consent.json()["error"]["code"] == "CONSENT_REQUIRED"

    blank_png = np.full((240, 240, 3), 230, dtype=np.uint8)
    _, blank_enc = cv2.imencode(".png", blank_png)
    zero_face = client.post(
        f"/api/guest/e/{slug_a}/face-search",
        headers=pin_headers,
        data={"consent_given": "true", "precision_mode": "strict"},
        files={"selfie": ("blank.png", blank_enc.tobytes(), "image/png")},
    )
    assert zero_face.status_code == 422
    assert zero_face.json()["error"]["code"] == "NO_FACE_DETECTED"

    # Real face search matches ONLY gallery-01 (media_1), NOT gallery-03 (media_2)
    search_resp = client.post(
        f"/api/guest/e/{slug_a}/face-search",
        headers=pin_headers,
        data={"consent_given": "true", "precision_mode": "strict"},
        files={"selfie": ("selfie.png", selfie_bytes, "image/png")},
    )
    assert search_resp.status_code == 200, search_resp.text
    s_data = search_resp.json()
    search_token = s_data["search_token"]
    assert s_data["session"]["match_count"] == 1
    assert [m["id"] for m in s_data["matches"]] == [media_1]
    assert "original_storage_key" not in s_data["matches"][0]
    assert "sha256_checksum" not in s_data["matches"][0]

    # Verify raw selfie bytes are NEVER stored anywhere inside private storage
    selfie_sha = hashlib.sha256(selfie_bytes).hexdigest()
    for stored_file in storage_dir.rglob("*"):
        if stored_file.is_file():
            assert hashlib.sha256(stored_file.read_bytes()).hexdigest() != selfie_sha

    guest_headers = {**pin_headers, "X-Search-Token": search_token}

    # Gallery returns only matched item
    gal = client.get(f"/api/guest/e/{slug_a}/gallery", headers=guest_headers)
    assert gal.status_code == 200
    assert [item["id"] for item in gal.json()["items"]] == [media_1]

    # Matched thumbnail & original download work
    thumb = client.get(f"/api/guest/e/{slug_a}/media/{media_1}/thumbnail", headers=guest_headers)
    assert thumb.status_code == 200
    assert thumb.content[:3] == b"\xff\xd8\xff"

    dl_ok = client.get(f"/api/guest/e/{slug_a}/media/{media_1}/download", headers=guest_headers)
    assert dl_ok.status_code == 200
    assert dl_ok.content == g1_bytes

    # Non-matched media_2 in same event & media_b in another event MUST be rejected with 403 MEDIA_ACCESS_DENIED
    for forbidden_id in (media_2, media_b):
        t_den = client.get(f"/api/guest/e/{slug_a}/media/{forbidden_id}/thumbnail", headers=guest_headers)
        assert t_den.status_code == 403
        assert t_den.json()["error"]["code"] == "MEDIA_ACCESS_DENIED"

        d_den = client.get(f"/api/guest/e/{slug_a}/media/{forbidden_id}/download", headers=guest_headers)
        assert d_den.status_code == 403
        assert d_den.json()["error"]["code"] == "MEDIA_ACCESS_DENIED"

    # Mixed ZIP request containing non-matched media_2 rejects entire request
    zip_den = client.post(
        f"/api/guest/e/{slug_a}/download-zip",
        headers=guest_headers,
        json={"search_token": search_token, "media_ids": [media_1, media_2]},
    )
    assert zip_den.status_code == 403
    assert zip_den.json()["error"]["code"] == "MEDIA_ACCESS_DENIED"

    # Valid ZIP returns ONLY matched original
    zip_ok = client.post(
        f"/api/guest/e/{slug_a}/download-zip",
        headers=guest_headers,
        json={"search_token": search_token, "media_ids": [media_1]},
    )
    assert zip_ok.status_code == 200
    assert zip_ok.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(zip_ok.content), "r") as zf:
        assert zf.namelist() == ["gallery-01.jpg"]
        assert zf.read("gallery-01.jpg") == g1_bytes

    # Cross-event search token rejected
    cross_ev = client.get(f"/api/guest/e/{slug_b}/gallery", headers={"X-Search-Token": search_token})
    assert cross_ev.status_code == 403
    assert cross_ev.json()["error"]["code"] == "INVALID_SEARCH_SESSION"

    # Delete search session invalidates token immediately
    del_sess = client.delete(f"/api/guest/e/{slug_a}/search-session/{search_token}", headers=pin_headers)
    assert del_sess.status_code == 200
    assert del_sess.json()["deleted"] is True

    after_del = client.get(f"/api/guest/e/{slug_a}/gallery", headers=guest_headers)
    assert after_del.status_code == 403
    assert after_del.json()["error"]["code"] == "INVALID_SEARCH_SESSION"

    after_del_dl = client.get(f"/api/guest/e/{slug_a}/media/{media_1}/download", headers=guest_headers)
    assert after_del_dl.status_code == 403
    assert after_del_dl.json()["error"]["code"] == "INVALID_SEARCH_SESSION"


def test_banner_pdf_all_templates_manifest_and_storage_503(api_client: tuple[TestClient, Path]) -> None:
    client, storage_dir = api_client
    headers, _ = _register_and_auth(client, "banner@example.com", "Banner Host")

    for tmpl in ("wisteria", "olive", "midnight", "rose", "ivory", "modern", "temple"):
        ev = _create_event(
            client,
            headers,
            title=f"Event {tmpl}",
            banner_config_json={"template": tmpl, "font_style": "script", "show_short_url": True},
        )
        pdf_resp = client.get(f"/api/events/{ev['id']}/banner/pdf?paper_size=A3", headers=headers)
        assert pdf_resp.status_code == 200, pdf_resp.text
        assert pdf_resp.headers["content-type"] == "application/pdf"
        assert pdf_resp.content[:5] == b"%PDF-"
        assert len(pdf_resp.content) > 1500

    # Upload one photo with GPS + DateTimeOriginal EXIF to verify GPS stripping
    img = Image.new("RGB", (320, 240), color=(180, 140, 160))
    exif = Image.Exif()
    exif[ExifTags.Base.DateTimeOriginal] = "2027:02:14 18:30:00"
    exif[ExifTags.Base.Make] = "SnapCam"
    exif[ExifTags.Base.GPSInfo] = {1: "N", 2: (17.0, 23.0, 0.0), 3: "E", 4: (78.0, 28.0, 0.0)}
    exif_buf = io.BytesIO()
    img.save(exif_buf, format="JPEG", exif=exif)
    jpeg_with_gps = exif_buf.getvalue()

    target_ev = client.get("/api/events", headers=headers).json()["events"][0]
    up = client.post(
        f"/api/uploads/{target_ev['id']}/direct",
        headers=headers,
        files={"file": ("gps_photo.jpg", jpeg_with_gps, "image/jpeg")},
    )
    assert up.status_code == 201
    media_id = up.json()["media"]["id"]

    # After background processing, captured_at is populated and GPS is stripped from derived assets
    proc = client.get(f"/api/events/{target_ev['id']}/processing", headers=headers)
    assert proc.status_code == 200
    asset = proc.json()["assets"][0]
    assert asset["processing_status"] == "ready"
    assert asset["captured_at"] == "2027-02-14T18:30:00.000000Z"

    thumb_path = storage_dir / "events" / target_ev["id"] / "thumbnails" / f"{media_id}.jpg"
    assert thumb_path.is_file()
    with Image.open(thumb_path) as thumb_img:
        assert len(thumb_img.getexif()) == 0

    # Storage overview & manifest export
    overview = client.get("/api/storage/overview", headers=headers)
    assert overview.status_code == 200
    assert overview.json()["storage_used_bytes"] == len(jpeg_with_gps)

    manifest = client.get(f"/api/events/{target_ev['id']}/backup/manifest", headers=headers)
    assert manifest.status_code == 200
    assert manifest.json()["total_assets"] == 1
    assert manifest.json()["assets"][0]["original_filename"] == "gps_photo.jpg"

    # Unconfigured Google Drive returns 503 STORAGE_PROVIDER_NOT_CONFIGURED with required_env
    drive_auth = client.post("/api/storage/google-drive/auth-url", headers=headers)
    assert drive_auth.status_code == 503
    assert drive_auth.json()["error"]["code"] == "STORAGE_PROVIDER_NOT_CONFIGURED"
    assert "GOOGLE_CLIENT_ID" in drive_auth.json()["error"]["details"]["required_env"]

    drive_sync = client.post(
        f"/api/events/{target_ev['id']}/backup/sync",
        headers=headers,
        json={"target_provider": "google_drive"},
    )
    assert drive_sync.status_code == 503
    assert drive_sync.json()["error"]["code"] == "STORAGE_PROVIDER_NOT_CONFIGURED"


def test_zero_match_never_pads_and_event_delete_purges_all(api_client: tuple[TestClient, Path]) -> None:
    client, storage_dir = api_client
    headers, _ = _register_and_auth(client, "purge@example.com", "Purge Host")
    event = _create_event(client, headers, title="Purgeable Event", gallery_browse_enabled=False)

    # Index gallery-01 only, then search with a face from gallery-06 -> MUST return 0 matches (no padding)
    g1_bytes = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    up = client.post(
        f"/api/uploads/{event['id']}/direct",
        headers=headers,
        files={"file": ("gallery-01.jpg", g1_bytes, "image/jpeg")},
    )
    assert up.status_code == 201
    media_1 = up.json()["media"]["id"]

    other_selfie = _crop_single_face_png(ASSETS_DIR / "gallery-06.jpg", pad_ratio=0.8)
    res = client.post(
        f"/api/guest/e/{event['slug']}/face-search",
        data={"consent_given": "true", "precision_mode": "strict"},
        files={"selfie": ("other.png", other_selfie, "image/png")},
    )
    assert res.status_code == 200
    assert res.json()["session"]["match_count"] == 0
    assert res.json()["matches"] == []

    # Even with that valid search_token, accessing non-matching media_1 MUST return 403 MEDIA_ACCESS_DENIED
    st = res.json()["search_token"]
    assert client.get(f"/api/guest/e/{event['slug']}/media/{media_1}/download?search_token={st}").status_code == 403

    # Delete event -> purges media, faces, search sessions, and local storage files
    event_storage_dir = storage_dir / "events" / event["id"]
    assert event_storage_dir.exists()

    del_resp = client.delete(f"/api/events/{event['id']}", headers=headers)
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert del_resp.json()["purged_media_count"] == 1
    assert del_resp.json()["purged_faces_count"] >= 2
    assert del_resp.json()["purged_search_sessions_count"] == 1
    assert not event_storage_dir.exists()

    assert client.get(f"/api/events/{event['id']}", headers=headers).status_code == 404
    assert client.get(f"/api/guest/e/{event['slug']}").status_code == 404


def test_production_storage_guards(api_client, monkeypatch):
    from app.config import Settings
    from app.services.storage_service import CloudflareR2Storage, GoogleDriveStorage, StorageProviderNotConfiguredError

    client, _ = api_client
    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        Settings(app_env="production", jwt_secret_key="short")
    cfg = get_settings()
    monkeypatch.setattr(cfg, "app_env", "production")
    assert client.post("/api/auth/demo-session").status_code == 404
    cfg.google_client_id = cfg.google_client_secret = "fixture"
    with pytest.raises(StorageProviderNotConfiguredError) as err:
        GoogleDriveStorage(cfg).ensure_configured()
    assert "GOOGLE_DRIVE_TOKEN_ENC_KEY" in err.value.details["required_env"]
    cfg.r2_account_id = cfg.r2_bucket_name = cfg.r2_access_key_id = cfg.r2_secret_access_key = "fixture"
    cfg.r2_endpoint_url = "http://invalid.example"
    assert not CloudflareR2Storage(cfg).is_configured()


def test_r2_drive_backup_and_retries(api_client, monkeypatch):
    from urllib.parse import parse_qs, urlsplit

    import httpx

    client, root = api_client
    cfg = get_settings()
    cfg.google_client_id = cfg.google_client_secret = "fixture"
    headers, _ = _register_and_auth(client, "storage@example.org", "Storage Host")
    event = _create_event(client, headers)
    eid = event["id"]
    sync = f"/api/events/{eid}/backup/sync"
    auth = "/api/storage/google-drive/auth-url"
    callback = "/api/storage/google-drive/callback"
    assert client.post(auth, headers=headers, json={"redirect_uri": "https://invalid.example"}).status_code == 400
    oauth = client.post(auth, headers=headers).json()
    assert parse_qs(urlsplit(oauth["auth_url"]).query)["scope"] == oauth["scopes"]
    payload = {"state": oauth["state"], "code": "fixture"}
    objects = {}
    uploads = []
    folder = "one"
    grant = {"access_token": "fixture"}

    def respond(req):
        path = req.url.path
        if req.url.host == "fixture.r2.cloudflarestorage.com":
            assert req.headers["authorization"].startswith("AWS4-HMAC-SHA256 ")
            if req.method == "PUT":
                objects[path] = req.content
                return httpx.Response(200)
            return httpx.Response(200, content=objects[path])
        if path == "/token":
            return httpx.Response(200, json=grant)
        if path.endswith("/about"):
            return httpx.Response(200, json={"user": {"emailAddress": "drive@example.org"}})
        if path.startswith("/upload/"):
            uploads.append(req.content)
            return httpx.Response(200, json={"id": "photo"})
        if path.endswith("/one") and folder != "one":
            return httpx.Response(404)
        return httpx.Response(200, json={"id": folder, "mimeType": "application/vnd.google-apps.folder"})

    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
    assert client.post(callback, headers=headers, json=payload).status_code == 400
    grant["refresh_token"] = "offline-fixture"
    connected = client.post(callback, headers=headers, json=payload)
    assert connected.status_code == 200 and "offline-fixture" not in connected.text
    data = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    assert client.post(f"/api/uploads/{eid}/direct", headers=headers,
                       files={"file": ("photo.jpg", data, "image/jpeg")}).status_code == 201
    cfg.r2_account_id = cfg.r2_bucket_name = cfg.r2_access_key_id = cfg.r2_secret_access_key = "fixture"
    cfg.r2_endpoint_url = None
    assert client.post(sync, headers=headers, json={"target_provider": "r2"}).json()["synced_count"] == 1
    assert len(objects) == 3
    next((root / "events" / eid / "originals").glob("*.jpg")).unlink()
    assert client.post(sync, headers=headers).json()["synced_count"] == 1
    assert data in uploads[0]
    assert client.post(sync, headers=headers).json()["skipped_count"] == 1
    folder = "two"
    assert client.post(sync, headers=headers).json()["synced_count"] == 1
    assert len(uploads) == 2
    overview = client.get("/api/storage/overview", headers=headers).json()
    assert overview["events"][0]["storage_provider"] == "r2"


def test_default_banner_config_clamping_and_persistence(api_client: tuple[TestClient, Path]) -> None:
    from app.schemas import default_banner_config

    defaults = default_banner_config()
    assert defaults["qr_scale"] == 1.0
    assert defaults["qr_offset_x"] == 0
    assert defaults["qr_offset_y"] == 0
    assert defaults["title_scale"] == 1.0
    assert defaults["custom_lines"] == []

    clamped_low = default_banner_config(
        partial={
            "qr_scale": 0.1,
            "qr_offset_x": -999,
            "qr_offset_y": -121,
            "title_scale": 0.2,
            "custom_lines": [
                "  First line  ",
                "",
                "   ",
                123,
                "x" * 95,
                "Third",
                "Fourth",
                "Fifth dropped",
            ],
        }
    )
    assert clamped_low["qr_scale"] == 0.6
    assert clamped_low["qr_offset_x"] == -120
    assert clamped_low["qr_offset_y"] == -120
    assert clamped_low["title_scale"] == 0.7
    assert clamped_low["custom_lines"] == ["First line", "x" * 80, "Third", "Fourth"]

    clamped_high = default_banner_config(
        partial={
            "qr_scale": 2.4,
            "qr_offset_x": 500,
            "qr_offset_y": 140.6,
            "title_scale": 3.0,
            "custom_lines": "not-a-list",
        }
    )
    assert clamped_high["qr_scale"] == 1.5
    assert clamped_high["qr_offset_x"] == 120
    assert clamped_high["qr_offset_y"] == 120
    assert clamped_high["title_scale"] == 1.4
    assert clamped_high["custom_lines"] == []

    invalid = default_banner_config(
        partial={
            "qr_scale": "bad",
            "qr_offset_x": True,
            "qr_offset_y": float("nan"),
            "title_scale": float("inf"),
            "custom_lines": {"a": "b"},
        }
    )
    assert invalid["qr_scale"] == 1.0
    assert invalid["qr_offset_x"] == 0
    assert invalid["qr_offset_y"] == 0
    assert invalid["title_scale"] == 1.0
    assert invalid["custom_lines"] == []

    client, _ = api_client
    headers, _ = _register_and_auth(client, "bannercfg@example.com", "Banner Config Host")
    created = _create_event(
        client,
        headers,
        title="Custom Banner Event",
        banner_config_json={
            "template": "royal_purple_gold",
            "qr_scale": 1.25,
            "qr_offset_x": -24,
            "qr_offset_y": 32,
            "title_scale": 1.15,
            "custom_lines": ["  Welcome guests ", "Hall B"],
        },
    )
    cfg = created["banner_config_json"]
    assert cfg["qr_scale"] == 1.25
    assert cfg["qr_offset_x"] == -24
    assert cfg["qr_offset_y"] == 32
    assert cfg["title_scale"] == 1.15
    assert cfg["custom_lines"] == ["Welcome guests", "Hall B"]

    patched = client.patch(
        f"/api/events/{created['id']}",
        headers=headers,
        json={
            "banner_config_json": {
                **cfg,
                "qr_scale": 9.9,
                "qr_offset_x": -500,
                "qr_offset_y": "oops",
                "title_scale": 0.1,
                "custom_lines": ["Line 1", "Line 2", "Line 3", "Line 4", "Line 5"],
            }
        },
    )
    assert patched.status_code == 200, patched.text
    pcfg = patched.json()["event"]["banner_config_json"]
    assert pcfg["qr_scale"] == 1.5
    assert pcfg["qr_offset_x"] == -120
    assert pcfg["qr_offset_y"] == 0
    assert pcfg["title_scale"] == 0.7
    assert pcfg["custom_lines"] == ["Line 1", "Line 2", "Line 3", "Line 4"]


def test_drive_root_snapsphere_folder_and_subfolder_wiring(
    api_client: tuple[TestClient, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json

    import httpx

    from app.errors import SnapSphereError
    from app.services.storage_service import GoogleDriveStorage

    client, _ = api_client
    cfg = get_settings()
    cfg.google_client_id = cfg.google_client_secret = "fixture"
    headers, _ = _register_and_auth(client, "driveroot@example.org", "Drive Root Host")
    event = _create_event(client, headers, title="Ananya & Vikram Wedding")
    eid = event["id"]

    recorded_requests: list[tuple[str, str, dict, dict | None]] = []
    root_folders: list[dict] = []
    next_id = {"n": 1}

    def respond(req: httpx.Request) -> httpx.Response:
        path = req.url.path
        params = dict(req.url.params)
        body = json.loads(req.content.decode("utf-8")) if req.content and req.headers.get("content-type", "").startswith("application/json") else None
        recorded_requests.append((req.method, path, params, body))

        if path == "/token":
            return httpx.Response(200, json={"access_token": "tok", "refresh_token": "ref", "expires_in": 3600})
        if path.endswith("/about"):
            return httpx.Response(200, json={"user": {"emailAddress": "host@example.org"}})
        if path == "/drive/v3/files" and req.method == "GET":
            assert params.get("q") == "name = 'SnapSphere' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
            assert params.get("spaces") == "drive"
            return httpx.Response(200, json={"files": list(root_folders)})
        if path == "/drive/v3/files" and req.method == "POST":
            assert body is not None
            fid = f"folder_{next_id['n']}"
            next_id["n"] += 1
            if body.get("name") == "SnapSphere" and "parents" not in body:
                entry = {"id": fid, "name": "SnapSphere", "mimeType": "application/vnd.google-apps.folder"}
                root_folders.append(entry)
                return httpx.Response(200, json=entry)
            return httpx.Response(
                200,
                json={"id": fid, "name": body["name"], "mimeType": body["mimeType"], "parents": body.get("parents")},
            )
        if path == "/drive/v3/files/existing_ok" and req.method == "GET":
            return httpx.Response(
                200,
                json={"id": "existing_ok", "name": "Ananya & Vikram Wedding", "trashed": False, "mimeType": "application/vnd.google-apps.folder"},
            )
        if path == "/drive/v3/files/not_a_folder" and req.method == "GET":
            return httpx.Response(
                200,
                json={"id": "not_a_folder", "name": "file.jpg", "trashed": False, "mimeType": "image/jpeg"},
            )
        if path == "/drive/v3/files/trashed_folder" and req.method == "GET":
            return httpx.Response(
                200,
                json={"id": "trashed_folder", "name": "Old", "trashed": True, "mimeType": "application/vnd.google-apps.folder"},
            )
        return httpx.Response(404)

    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))

    # Connect Drive OAuth and sync first event (root SnapSphere does not exist yet)
    oauth = client.post("/api/storage/google-drive/auth-url", headers=headers).json()
    cb = client.post("/api/storage/google-drive/callback", headers=headers, json={"state": oauth["state"], "code": "fixture"})
    assert cb.status_code == 200

    sync_resp = client.post(f"/api/events/{eid}/backup/sync", headers=headers, json={"target_provider": "google_drive"})
    assert sync_resp.status_code == 200, sync_resp.text
    sync_data = sync_resp.json()
    assert sync_data["drive_folder_id"] == "folder_2"
    assert sync_data["drive_folder_name"] == "Ananya & Vikram Wedding"

    post_calls = [body for method, path, _, body in recorded_requests if method == "POST" and path == "/drive/v3/files"]
    assert post_calls == [
        {"name": "SnapSphere", "mimeType": "application/vnd.google-apps.folder"},
        {"name": "Ananya & Vikram Wedding", "mimeType": "application/vnd.google-apps.folder", "parents": ["folder_1"]},
    ]

    # Second event reuses existing SnapSphere root folder instead of creating a duplicate
    event2 = _create_event(client, headers, title="Meera Reception")
    recorded_requests.clear()
    sync_resp2 = client.post(f"/api/events/{event2['id']}/backup/sync", headers=headers, json={"target_provider": "google_drive"})
    assert sync_resp2.status_code == 200, sync_resp2.text
    assert sync_resp2.json()["drive_folder_name"] == "Meera Reception"
    post_calls2 = [body for method, path, _, body in recorded_requests if method == "POST" and path == "/drive/v3/files"]
    assert post_calls2 == [
        {"name": "Meera Reception", "mimeType": "application/vnd.google-apps.folder", "parents": ["folder_1"]},
    ]

    # Direct verification of existing_folder_id checks (reuse, trashed fallback, non-folder error, invalid ID error)
    import asyncio

    drive = GoogleDriveStorage()
    reused = asyncio.run(drive.ensure_visible_event_folder("tok", "Ignored", existing_folder_id="existing_ok"))
    assert reused == ("existing_ok", "Ananya & Vikram Wedding")

    recorded_requests.clear()
    recreated = asyncio.run(drive.ensure_visible_event_folder("tok", "Recovered", existing_folder_id="trashed_folder"))
    assert recreated[1] == "Recovered"
    post_calls3 = [body for method, path, _, body in recorded_requests if method == "POST" and path == "/drive/v3/files"]
    assert post_calls3 == [
        {"name": "Recovered", "mimeType": "application/vnd.google-apps.folder", "parents": ["folder_1"]},
    ]

    with pytest.raises(SnapSphereError):
        asyncio.run(drive.ensure_visible_event_folder("tok", "Bad", existing_folder_id="not_a_folder"))

    with pytest.raises(SnapSphereError):
        asyncio.run(drive.ensure_visible_event_folder("tok", "Bad", existing_folder_id="bad/id!"))

