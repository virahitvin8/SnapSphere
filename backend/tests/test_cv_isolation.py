"""Reproducible pytest suite verifying SnapSphere CV isolation, quality gates, and idempotency."""

from __future__ import annotations

import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.cv_pipeline import (
    BALANCED_COSINE_THRESHOLD,
    CV_MODEL_VERSION,
    STRICT_COSINE_THRESHOLD,
    DetectedFace,
    FaceAdmissionError,
    SnapSphereCVPipeline,
)

WORKSPACE_DIR = BACKEND_DIR.parent.parent
MODELS_DIR = BACKEND_DIR / "models_cv"
_LOCAL_PUBLIC_ASSETS = BACKEND_DIR.parent / "frontend" / "public" / "assets"
ASSETS_DIR = (
    _LOCAL_PUBLIC_ASSETS
    if (_LOCAL_PUBLIC_ASSETS / "gallery-01.jpg").is_file()
    else (WORKSPACE_DIR / "SnapSphere_Prototype" / "assets")
)
GALLERY_PATHS = [ASSETS_DIR / f"gallery-0{idx}.jpg" for idx in range(1, 7)]


@pytest.fixture(scope="module")
def pipeline() -> SnapSphereCVPipeline:
    return SnapSphereCVPipeline(models_dir=MODELS_DIR)


def _crop_face_bytes(
    image_path: Path,
    bbox: list[int],
    pad_ratio: float = 0.8,
    blur_ksize: int | None = None,
    downscale_to: tuple[int, int] | None = None,
) -> bytes:
    """Crop a face region from disk image into in-memory PNG bytes."""
    img = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
    assert img is not None
    ih, iw = img.shape[:2]
    x, y, bw, bh = bbox
    x0 = max(0, int(round(x - bw * pad_ratio)))
    y0 = max(0, int(round(y - bh * pad_ratio)))
    x1 = min(iw, int(round(x + bw * (1.0 + pad_ratio))))
    y1 = min(ih, int(round(y + bh * (1.0 + pad_ratio))))
    crop = img[y0:y1, x0:x1].copy()
    if blur_ksize is not None:
        crop = cv2.GaussianBlur(crop, (blur_ksize, blur_ksize), 0)
    if downscale_to is not None:
        crop = cv2.resize(crop, downscale_to, interpolation=cv2.INTER_AREA)
    ok, encoded = cv2.imencode(".png", crop)
    assert ok
    return encoded.tobytes()


def _unit_vector_at_cosine(base: np.ndarray, target_cos: float, seed: int = 42) -> np.ndarray:
    """Construct a unit 128-d float32 vector with exact cosine similarity to `base`."""
    rng = np.random.default_rng(seed)
    orth = rng.standard_normal(base.shape[0]).astype(np.float64)
    b64 = base.astype(np.float64)
    b64 /= np.linalg.norm(b64)
    orth -= np.dot(orth, b64) * b64
    orth /= np.linalg.norm(orth)
    vec = target_cos * b64 + math.sqrt(max(0.0, 1.0 - target_cos * target_cos)) * orth
    vec /= np.linalg.norm(vec)
    return vec.astype(np.float32)


def test_pipeline_constants_and_model_version() -> None:
    assert CV_MODEL_VERSION == "yunet_2023mar+sface_2021dec"
    assert STRICT_COSINE_THRESHOLD == pytest.approx(0.42)
    assert BALANCED_COSINE_THRESHOLD == pytest.approx(0.363)


def test_extract_faces_from_gallery_photos(pipeline: SnapSphereCVPipeline) -> None:
    """All prototype multi-face gallery photos extract valid L2-normalized 128-d faces."""
    for path in GALLERY_PATHS:
        assert path.is_file(), f"Missing asset: {path}"
        faces, width, height = pipeline.extract_faces_from_image_path(path)
        assert width == 480
        assert height == 360
        assert len(faces) >= 2, f"Expected multiple faces in {path.name}"
        for idx, face in enumerate(faces):
            assert isinstance(face, DetectedFace)
            assert face.face_index == idx
            assert len(face.bbox) == 4
            assert face.bbox[2] >= 24 and face.bbox[3] >= 24
            assert 0.60 <= face.det_score <= 1.0
            assert 0.25 <= face.quality_score <= 1.0
            assert face.frame_timestamp_ms == 0
            assert face.embedding.shape == (128,)
            assert face.embedding.dtype == np.float32
            assert np.linalg.norm(face.embedding) == pytest.approx(1.0, abs=1e-4)

        # Idempotent re-extraction from bytes produces identical descriptors and geometry.
        faces_again, w2, h2 = pipeline.extract_faces_from_image_bytes(path.read_bytes())
        assert (w2, h2) == (width, height)
        assert len(faces_again) == len(faces)
        for f1, f2 in zip(faces, faces_again):
            assert f1.face_index == f2.face_index
            assert f1.bbox == f2.bbox
            assert f1.det_score == pytest.approx(f2.det_score)
            assert f1.quality_score == pytest.approx(f2.quality_score)
            assert np.allclose(f1.embedding, f2.embedding, atol=1e-6)


def test_zero_cross_person_leakage_across_gallery(pipeline: SnapSphereCVPipeline) -> None:
    """Selfie crop from gallery-01 (and distinct gallery faces) matches ONLY its own photo."""
    candidates: list[tuple[str, int, bytes, float, float]] = []
    indexed_by_media: dict[str, list[DetectedFace]] = {}
    for path in GALLERY_PATHS:
        faces, _, _ = pipeline.extract_faces_from_image_path(path)
        indexed_by_media[path.name] = faces
        for face in faces:
            candidates.append(
                (
                    path.name,
                    face.frame_timestamp_ms,
                    face.embedding.tobytes(),
                    face.det_score,
                    face.quality_score,
                )
            )

    # Pick prominent center face from gallery-01 (w >= 46, high quality).
    g1_target = max(indexed_by_media["gallery-01.jpg"], key=lambda f: f.bbox[2] * f.det_score)
    selfie_g1_bytes = _crop_face_bytes(ASSETS_DIR / "gallery-01.jpg", g1_target.bbox, pad_ratio=0.8)
    query_g1 = pipeline.extract_selfie_query_embedding(selfie_g1_bytes)
    assert query_g1.det_score >= 0.70
    assert min(query_g1.bbox[2], query_g1.bbox[3]) >= 48
    assert query_g1.quality_score >= 0.40

    threshold_strict, matches_strict = pipeline.match_embeddings(
        query_g1.embedding, candidates, precision_mode="strict"
    )
    assert threshold_strict == pytest.approx(STRICT_COSINE_THRESHOLD)
    assert list(matches_strict.keys()) == ["gallery-01.jpg"]
    assert matches_strict["gallery-01.jpg"]["score"] >= 0.75
    assert matches_strict["gallery-01.jpg"]["matched_frames_ms"] == [0]

    # Verify two additional distinct faces (gallery-03[0] and gallery-06[0]) stay isolated in both modes.
    for media_name in ("gallery-03.jpg", "gallery-06.jpg"):
        target_face = indexed_by_media[media_name][0]
        crop_bytes = _crop_face_bytes(ASSETS_DIR / media_name, target_face.bbox, pad_ratio=0.8)
        query_face = pipeline.extract_selfie_query_embedding(crop_bytes)
        _, strict_isolated = pipeline.match_embeddings(
            query_face.embedding, candidates, precision_mode="strict"
        )
        assert list(strict_isolated.keys()) == [media_name]
        assert strict_isolated[media_name]["score"] >= 0.80

        threshold_bal, bal_isolated = pipeline.match_embeddings(
            query_face.embedding, candidates, precision_mode="balanced"
        )
        assert threshold_bal == pytest.approx(BALANCED_COSINE_THRESHOLD)
        assert list(bal_isolated.keys()) == [media_name]


def test_selfie_admission_zero_faces_raises_no_face_detected(pipeline: SnapSphereCVPipeline) -> None:
    blank = np.full((320, 320, 3), 240, dtype=np.uint8)
    cv2.putText(blank, "SnapSphere", (40, 160), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (60, 50, 80), 2)
    ok, encoded = cv2.imencode(".png", blank)
    assert ok

    with pytest.raises(FaceAdmissionError) as exc_info:
        pipeline.extract_selfie_query_embedding(encoded.tobytes())
    assert exc_info.value.code == "NO_FACE_DETECTED"

    # Real non-face QR image must also raise NO_FACE_DETECTED.
    qr_path = ASSETS_DIR / "qr-demo.png"
    if qr_path.is_file():
        non_face_bytes = qr_path.read_bytes()
    else:
        import io
        import qrcode

        buf = io.BytesIO()
        qrcode.make("https://snapsphere.local/e/demo").save(buf, format="PNG")
        non_face_bytes = buf.getvalue()
    with pytest.raises(FaceAdmissionError) as exc_qr:
        pipeline.extract_selfie_query_embedding(non_face_bytes)
    assert exc_qr.value.code == "NO_FACE_DETECTED"


def test_selfie_admission_multiple_faces_raises_multiple_faces_detected(
    pipeline: SnapSphereCVPipeline,
) -> None:
    # Exact 2-face composite stitched from two distinct gallery crops.
    faces_g3, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-03.jpg")
    faces_g6, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-06.jpg")
    crop_a = cv2.imdecode(
        np.frombuffer(_crop_face_bytes(ASSETS_DIR / "gallery-03.jpg", faces_g3[0].bbox, pad_ratio=0.7), np.uint8),
        cv2.IMREAD_COLOR,
    )
    crop_b = cv2.imdecode(
        np.frombuffer(_crop_face_bytes(ASSETS_DIR / "gallery-06.jpg", faces_g6[0].bbox, pad_ratio=0.7), np.uint8),
        cv2.IMREAD_COLOR,
    )
    assert crop_a is not None and crop_b is not None
    target_h = 200
    crop_a_r = cv2.resize(crop_a, (200, target_h))
    crop_b_r = cv2.resize(crop_b, (200, target_h))
    two_face_img = np.hstack([crop_a_r, crop_b_r])
    ok, enc_two = cv2.imencode(".png", two_face_img)
    assert ok

    with pytest.raises(FaceAdmissionError) as exc_two:
        pipeline.extract_selfie_query_embedding(enc_two.tobytes())
    assert exc_two.value.code == "MULTIPLE_FACES_DETECTED"

    # Multi-face original gallery photo must also raise MULTIPLE_FACES_DETECTED.
    with pytest.raises(FaceAdmissionError) as exc_multi:
        pipeline.extract_selfie_query_embedding((ASSETS_DIR / "gallery-01.jpg").read_bytes())
    assert exc_multi.value.code == "MULTIPLE_FACES_DETECTED"


def test_selfie_admission_rejects_low_quality_blurry_and_tiny_selfies(
    pipeline: SnapSphereCVPipeline,
) -> None:
    faces_g6, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-06.jpg")
    target = faces_g6[0]

    # Heavy Gaussian blur triggers LOW_QUALITY_SELFIE.
    blurry_bytes = _crop_face_bytes(ASSETS_DIR / "gallery-06.jpg", target.bbox, pad_ratio=0.8, blur_ksize=17)
    with pytest.raises(FaceAdmissionError) as exc_blur:
        pipeline.extract_selfie_query_embedding(blurry_bytes)
    assert exc_blur.value.code == "LOW_QUALITY_SELFIE"

    # Tiny face crop (< 48px) triggers LOW_QUALITY_SELFIE if detected (or NO_FACE_DETECTED if unreadable).
    faces_g1, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-01.jpg")
    small_face = min(faces_g1, key=lambda f: min(f.bbox[2], f.bbox[3]))
    tiny_bytes = _crop_face_bytes(ASSETS_DIR / "gallery-01.jpg", small_face.bbox, pad_ratio=0.5)
    with pytest.raises(FaceAdmissionError) as exc_small:
        pipeline.extract_selfie_query_embedding(tiny_bytes)
    assert exc_small.value.code in {"LOW_QUALITY_SELFIE", "NO_FACE_DETECTED"}

    # Corrupt non-image payload triggers LOW_QUALITY_SELFIE.
    with pytest.raises(FaceAdmissionError) as exc_corrupt:
        pipeline.extract_selfie_query_embedding(b"not-an-image-payload")
    assert exc_corrupt.value.code == "LOW_QUALITY_SELFIE"


def test_strict_threshold_blocks_weak_synthetic_matches(pipeline: SnapSphereCVPipeline) -> None:
    rng = np.random.default_rng(7)
    query = rng.standard_normal(128).astype(np.float32)
    query /= np.linalg.norm(query)

    strong_vec = _unit_vector_at_cosine(query, 0.58, seed=11)
    low_det_vec = _unit_vector_at_cosine(query, 0.54, seed=15)
    borderline_weak_vec = _unit_vector_at_cosine(query, 0.39, seed=22)  # >= 0.363 balanced, < 0.42 strict
    noise_vec = _unit_vector_at_cosine(query, 0.25, seed=33)
    low_quality_vec = _unit_vector_at_cosine(query, 0.85, seed=44)

    candidates = [
        ("media_strong", 0, strong_vec.tobytes(), 0.88, 0.72),
        ("media_weak_39", 0, borderline_weak_vec.tobytes(), 0.85, 0.70),
        ("media_noise_25", 0, noise_vec.tobytes(), 0.90, 0.80),
        ("media_low_det", 0, low_det_vec.tobytes(), 0.61, 0.70),  # det < 0.65 strict
        ("media_low_qual", 0, low_quality_vec.tobytes(), 0.85, 0.32),  # quality < 0.35 strict
        ("media_corrupt_blob", 0, b"short", 0.95, 0.95),
    ]

    thresh_strict, strict_res = pipeline.match_embeddings(query, candidates, precision_mode="strict")
    assert thresh_strict == pytest.approx(0.42)
    assert list(strict_res.keys()) == ["media_strong"]
    assert strict_res["media_strong"]["score"] == pytest.approx(0.58, abs=1e-4)

    # Balanced mode admits 0.39, det >= 0.60, quality >= 0.30, and sorts descending by score.
    thresh_bal, bal_res = pipeline.match_embeddings(query, candidates, precision_mode="balanced")
    assert thresh_bal == pytest.approx(0.363)
    assert list(bal_res.keys()) == ["media_low_qual", "media_strong", "media_low_det", "media_weak_39"]
    scores = [entry["score"] for entry in bal_res.values()]
    assert scores == sorted(scores, reverse=True)
    assert "media_noise_25" not in bal_res
    assert "media_corrupt_blob" not in bal_res


def test_high_res_4k_downscale_detect_and_full_res_align(pipeline: SnapSphereCVPipeline) -> None:
    """Small stage faces inside a 4K frame (3840x2160) are detected accurately without dropping small faces."""
    faces_g3, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-03.jpg")
    faces_g6, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-06.jpg")
    stage_panel = cv2.imread(str(ASSETS_DIR / "gallery-06.jpg"), cv2.IMREAD_COLOR)
    assert stage_panel is not None
    ph, pw = stage_panel.shape[:2]

    canvas_4k = np.full((2160, 3840, 3), 180, dtype=np.uint8)
    x_off, y_off = 1200, 500
    canvas_4k[y_off : y_off + ph, x_off : x_off + pw] = stage_panel
    ok, enc_4k = cv2.imencode(".jpg", canvas_4k, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok

    detected_4k, w4k, h4k = pipeline.extract_faces_from_image_bytes(enc_4k.tobytes())
    assert (w4k, h4k) == (3840, 2160)
    assert len(detected_4k) == 3
    for face in detected_4k:
        assert x_off <= face.bbox[0] <= x_off + pw
        assert y_off <= face.bbox[1] <= y_off + ph

    candidates_4k = [
        ("photo_4k", 0, f.embedding.tobytes(), f.det_score, f.quality_score)
        for f in detected_4k
    ]

    query_match = pipeline.extract_selfie_query_embedding(
        _crop_face_bytes(ASSETS_DIR / "gallery-06.jpg", faces_g6[0].bbox, pad_ratio=0.8)
    )
    _, matches = pipeline.match_embeddings(query_match.embedding, candidates_4k, precision_mode="strict")
    assert list(matches.keys()) == ["photo_4k"]
    assert matches["photo_4k"]["score"] >= 0.70

    # Distinct person must NOT match the 4K stage photo.
    query_other = pipeline.extract_selfie_query_embedding(
        _crop_face_bytes(ASSETS_DIR / "gallery-03.jpg", faces_g3[0].bbox, pad_ratio=0.8)
    )
    _, non_matches = pipeline.match_embeddings(query_other.embedding, candidates_4k, precision_mode="strict")
    assert non_matches == {}


def test_idempotent_video_frame_indexing_and_timestamp_matching(
    pipeline: SnapSphereCVPipeline,
    tmp_path: Path,
) -> None:
    """MP4 sampling produces deterministic frame timestamps and zero false-positive leakage."""
    faces_g3, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-03.jpg")
    faces_g6, _, _ = pipeline.extract_faces_from_image_path(ASSETS_DIR / "gallery-06.jpg")

    frame_face = cv2.imread(str(ASSETS_DIR / "gallery-06.jpg"), cv2.IMREAD_COLOR)
    assert frame_face is not None
    h, w = frame_face.shape[:2]
    frame_blank = np.full((h, w, 3), 235, dtype=np.uint8)

    video_path = tmp_path / "sample_event.mp4"
    writer = cv2.VideoWriter(str(video_path), cv2.VideoWriter_fourcc(*"mp4v"), 4.0, (w, h))
    assert writer.isOpened()
    # 0..1s: blank, 1..2s: gallery-06 faces, 2..3s: blank
    for _ in range(4):
        writer.write(frame_blank)
    for _ in range(4):
        writer.write(frame_face)
    for _ in range(4):
        writer.write(frame_blank)
    writer.release()

    faces_run1, vw, vh, duration_ms = pipeline.extract_faces_from_video_path(
        video_path, sample_fps=1.0, max_frames=30
    )
    faces_run2, vw2, vh2, duration_ms2 = pipeline.extract_faces_from_video_path(
        video_path, sample_fps=1.0, max_frames=30
    )

    assert (vw, vh) == (w, h)
    assert (vw2, vh2) == (w, h)
    assert duration_ms == duration_ms2
    assert duration_ms >= 2500
    assert len(faces_run1) >= 2
    assert len(faces_run1) == len(faces_run2)

    # Idempotency check across runs.
    for a, b in zip(faces_run1, faces_run2):
        assert a.frame_timestamp_ms == b.frame_timestamp_ms
        assert a.face_index == b.face_index
        assert a.bbox == b.bbox
        assert np.allclose(a.embedding, b.embedding, atol=1e-6)

    # Timestamp check: face only appears around 1000ms.
    assert {f.frame_timestamp_ms for f in faces_run1} == {1000}

    video_candidates = [
        ("video_01", f.frame_timestamp_ms, f.embedding.tobytes(), f.det_score, f.quality_score)
        for f in faces_run1
    ]

    # Querying with gallery-06[0] matches video_01 at timestamp 1000ms.
    q_match = pipeline.extract_selfie_query_embedding(
        _crop_face_bytes(ASSETS_DIR / "gallery-06.jpg", faces_g6[0].bbox, pad_ratio=0.8)
    )
    _, vid_matches = pipeline.match_embeddings(q_match.embedding, video_candidates, precision_mode="strict")
    assert list(vid_matches.keys()) == ["video_01"]
    assert vid_matches["video_01"]["matched_frames_ms"] == [1000]

    # Querying with unrelated gallery-03[0] returns 0 matches on video_01.
    q_other = pipeline.extract_selfie_query_embedding(
        _crop_face_bytes(ASSETS_DIR / "gallery-03.jpg", faces_g3[0].bbox, pad_ratio=0.8)
    )
    _, vid_non_matches = pipeline.match_embeddings(q_other.embedding, video_candidates, precision_mode="strict")
    assert vid_non_matches == {}


def test_thread_safety_with_mixed_resolution_inputs(pipeline: SnapSphereCVPipeline) -> None:
    """Concurrent inference across differing image dimensions never races on YuNet inputSize."""
    g1_bytes = (ASSETS_DIR / "gallery-01.jpg").read_bytes()
    img_g6 = cv2.imread(str(ASSETS_DIR / "gallery-06.jpg"), cv2.IMREAD_COLOR)
    assert img_g6 is not None
    # Embed gallery-06 at native resolution inside a differently sized canvas (720x540).
    canvas_720 = cv2.copyMakeBorder(img_g6, 90, 90, 120, 120, cv2.BORDER_CONSTANT, value=(230, 230, 230))
    ok, g6_padded_bytes = cv2.imencode(".jpg", canvas_720, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok

    payloads = [g1_bytes, g6_padded_bytes.tobytes()] * 6

    def _worker(raw: bytes) -> tuple[int, int, int]:
        faces, w, h = pipeline.extract_faces_from_image_bytes(raw)
        return len(faces), w, h

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(_worker, payloads))

    assert all(count >= 3 for count, _w, _h in results)
    assert all((w, h) == (480, 360) for _c, w, h in results[0::2])
    assert all((w, h) == (720, 540) for _c, w, h in results[1::2])
