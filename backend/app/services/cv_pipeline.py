"""SnapSphere Computer Vision Pipeline (OpenCV Zoo YuNet MIT + SFace Apache-2.0)."""

from __future__ import annotations

import math
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

CV_MODEL_VERSION = "yunet_2023mar+sface_2021dec"
STRICT_COSINE_THRESHOLD = 0.42
BALANCED_COSINE_THRESHOLD = 0.363

YUNET_MODEL_FILENAME = "face_detection_yunet_2023mar.onnx"
SFACE_MODEL_FILENAME = "face_recognition_sface_2021dec.onnx"
EMBEDDING_DIM = 128

MAX_DETECTION_EDGE = 1600
YUNET_SCORE_THRESHOLD = 0.60
YUNET_NMS_THRESHOLD = 0.30
YUNET_TOP_K = 5000

INDEX_MIN_DET_SCORE = 0.60
INDEX_MIN_BBOX_SIZE = 24
INDEX_MIN_QUALITY_SCORE = 0.30

SELFIE_MIN_DET_SCORE = 0.70
SELFIE_MIN_BBOX_SIZE = 48
SELFIE_MIN_QUALITY_SCORE = 0.40

STRICT_MIN_DET_SCORE = 0.65
STRICT_MIN_QUALITY_SCORE = 0.35
BALANCED_MIN_DET_SCORE = 0.60
BALANCED_MIN_QUALITY_SCORE = 0.30

_NORM_EPS = 1e-6


@dataclass
class DetectedFace:
    """Extracted face occurrence with L2-normalized 128-d SFace embedding."""

    face_index: int
    bbox: list[int]
    det_score: float
    quality_score: float
    frame_timestamp_ms: int
    embedding: np.ndarray


class FaceAdmissionError(Exception):
    """Raised when a selfie scan fails strict single-face or quality gating."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _l2_normalize(vec: np.ndarray, label: str) -> np.ndarray:
    """Validate finiteness and L2-normalize a 128-d float32 embedding vector."""
    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    if arr.shape != (EMBEDDING_DIM,):
        raise ValueError(f"{label} must have shape ({EMBEDDING_DIM},), got {arr.shape}.")
    if not np.all(np.isfinite(arr)):
        raise ValueError(f"{label} contains non-finite values.")
    norm = float(np.linalg.norm(arr))
    if norm <= _NORM_EPS:
        raise ValueError(f"{label} has near-zero L2 norm ({norm}).")
    return (arr / np.float32(norm)).astype(np.float32, copy=False)


def _decode_candidate_embedding(raw_embedding: bytes | bytearray | memoryview | np.ndarray) -> np.ndarray | None:
    """Decode stored little-endian float32 embedding blob and L2-normalize safely."""
    try:
        if isinstance(raw_embedding, (bytes, bytearray, memoryview)):
            buf = memoryview(raw_embedding)
            if buf.nbytes != EMBEDDING_DIM * 4:
                return None
            arr = np.frombuffer(buf, dtype="<f4").astype(np.float32, copy=False)
        else:
            arr = np.asarray(raw_embedding, dtype=np.float32).reshape(-1)
        return _l2_normalize(arr, "candidate_embedding")
    except ValueError:
        return None


def _ensure_bgr_3ch(image: np.ndarray) -> np.ndarray:
    """Normalize decoded image array to contiguous 3-channel BGR uint8."""
    if image.ndim == 2:
        return cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
    if image.ndim == 3 and image.shape[2] == 4:
        return cv2.cvtColor(image, cv2.COLOR_BGRA2BGR)
    if image.ndim == 3 and image.shape[2] == 3:
        return image
    raise ValueError(f"Unsupported image channel shape: {image.shape}")


class SnapSphereCVPipeline:
    """Thread-safe face detection, quality gating, SFace embedding, and calibrated matching."""

    def __init__(self, models_dir: Path) -> None:
        self.models_dir = Path(models_dir)
        yunet_path = self.models_dir / YUNET_MODEL_FILENAME
        sface_path = self.models_dir / SFACE_MODEL_FILENAME
        if not yunet_path.is_file():
            raise FileNotFoundError(f"YuNet ONNX model not found: {yunet_path}")
        if not sface_path.is_file():
            raise FileNotFoundError(f"SFace ONNX model not found: {sface_path}")

        self._lock = threading.Lock()
        self._detector = cv2.FaceDetectorYN.create(
            str(yunet_path),
            "",
            (320, 320),
            YUNET_SCORE_THRESHOLD,
            YUNET_NMS_THRESHOLD,
            YUNET_TOP_K,
        )
        self._recognizer = cv2.FaceRecognizerSF.create(str(sface_path), "")

    def _decode_image_bytes(self, image_bytes: bytes) -> np.ndarray:
        """Decode JPEG/PNG/WebP image bytes strictly in memory."""
        if not image_bytes:
            raise ValueError("Image byte payload is empty.")
        buffer = np.frombuffer(image_bytes, dtype=np.uint8)
        decoded = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
        if decoded is None or decoded.size == 0:
            raise ValueError("Unable to decode image bytes.")
        return _ensure_bgr_3ch(decoded)

    def _detect_raw_faces(self, img_bgr: np.ndarray) -> np.ndarray | None:
        """Detect faces using YuNet, scaling huge photos to max 1600px edge then mapping back."""
        orig_h, orig_w = img_bgr.shape[:2]
        if orig_w <= 0 or orig_h <= 0:
            return None

        max_edge = max(orig_w, orig_h)
        if max_edge > MAX_DETECTION_EDGE:
            scale = float(MAX_DETECTION_EDGE) / float(max_edge)
            det_w = max(1, int(round(orig_w * scale)))
            det_h = max(1, int(round(orig_h * scale)))
            det_img = cv2.resize(img_bgr, (det_w, det_h), interpolation=cv2.INTER_AREA)
        else:
            scale = 1.0
            det_w = orig_w
            det_h = orig_h
            det_img = img_bgr

        with self._lock:
            self._detector.setInputSize((det_w, det_h))
            _, raw_faces = self._detector.detect(det_img)

        if raw_faces is None or len(raw_faces) == 0:
            return None

        faces = np.asarray(raw_faces, dtype=np.float32).copy()
        if scale != 1.0:
            faces[:, :14] /= np.float32(scale)
        return faces

    def _compute_quality_and_alignment(
        self,
        img_bgr: np.ndarray,
        face_row: np.ndarray,
    ) -> tuple[float, list[int], bool]:
        """Compute deterministic [0, 1] quality score from sharpness, size, and landmark symmetry."""
        orig_h, orig_w = img_bgr.shape[:2]
        raw_x, raw_y, raw_bw, raw_bh = [float(v) for v in face_row[:4]]
        rx, ry, lx, ly, nx, ny, _mrx, mry, _mlx, mly = [float(v) for v in face_row[4:14]]

        x0 = max(0, int(round(raw_x)))
        y0 = max(0, int(round(raw_y)))
        x1 = min(orig_w, int(round(raw_x + raw_bw)))
        y1 = min(orig_h, int(round(raw_y + raw_bh)))
        bw = max(0, x1 - x0)
        bh = max(0, y1 - y0)
        bbox = [x0, y0, bw, bh]

        if bw <= 0 or bh <= 0 or raw_bw <= 0.0 or raw_bh <= 0.0:
            return 0.0, bbox, False

        crop = img_bgr[y0:y1, x0:x1]
        if crop.size == 0:
            return 0.0, bbox, False

        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        ch, cw = gray.shape[:2]
        if min(cw, ch) > 112:
            down_scale = 112.0 / float(min(cw, ch))
            gray = cv2.resize(
                gray,
                (max(1, int(round(cw * down_scale))), max(1, int(round(ch * down_scale)))),
                interpolation=cv2.INTER_AREA,
            )

        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        sharp_score = float(np.clip((lap_var - 12.0) / 110.0, 0.0, 1.0))

        min_dim = float(min(bw, bh))
        size_score = float(np.clip((min_dim - 16.0) / 80.0, 0.0, 1.0))

        eye_dist = float(math.hypot(lx - rx, ly - ry))
        eye_span = eye_dist / max(raw_bw, 1.0)
        eye_tilt = abs(ly - ry) / max(eye_dist, 1e-6)
        eye_mid_y = 0.5 * (ry + ly)
        mouth_mid_y = 0.5 * (mry + mly)

        alignment_ok = (
            eye_dist >= 4.0
            and eye_span >= 0.12
            and mouth_mid_y > eye_mid_y
            and eye_tilt <= 0.75
        )
        if eye_dist < 4.0:
            return 0.0, bbox, False

        dist_right_nose = float(math.hypot(nx - rx, ny - ry))
        dist_left_nose = float(math.hypot(nx - lx, ny - ly))
        eye_nose_ratio = min(dist_right_nose, dist_left_nose) / max(dist_right_nose, dist_left_nose, 1e-6)

        tilt_score = float(np.clip(1.0 - max(0.0, eye_tilt - 0.08) / 0.45, 0.0, 1.0))
        upright_factor = 1.0 if (mouth_mid_y > ny > eye_mid_y or mouth_mid_y > eye_mid_y) else 0.2
        span_score = 1.0 if 0.20 <= eye_span <= 0.65 else float(np.clip(eye_span / 0.20, 0.0, 1.0))

        sym_score = float(
            np.clip((0.55 * eye_nose_ratio + 0.25 * tilt_score + 0.20 * span_score) * upright_factor, 0.0, 1.0)
        )
        visible_fraction = float(np.clip((bw * bh) / max(raw_bw * raw_bh, 1.0), 0.0, 1.0))

        if sharp_score <= 0.0 or size_score <= 0.0 or sym_score <= 0.0:
            return 0.0, bbox, alignment_ok

        quality = (sharp_score ** 0.70) * (size_score ** 0.15) * (sym_score ** 0.15) * visible_fraction
        return float(np.clip(round(quality, 6), 0.0, 1.0)), bbox, alignment_ok

    def _extract_normalized_embedding(self, img_bgr: np.ndarray, face_row: np.ndarray) -> np.ndarray:
        """Align face via 5-point landmarks and extract L2-normalized 128-d float32 SFace vector."""
        with self._lock:
            aligned = self._recognizer.alignCrop(img_bgr, face_row)
            raw_feat = self._recognizer.feature(aligned)
        return _l2_normalize(raw_feat, "face_embedding")

    def _extract_faces_from_bgr(self, img_bgr: np.ndarray, frame_timestamp_ms: int = 0) -> list[DetectedFace]:
        """Run multi-stage detection, quality gating, alignment, and embedding on a BGR frame."""
        raw_faces = self._detect_raw_faces(img_bgr)
        if raw_faces is None:
            return []

        accepted: list[tuple[tuple[float, int, int, int, int], DetectedFace]] = []
        for row in raw_faces:
            det_score = float(np.clip(float(row[14]), 0.0, 1.0))
            if det_score < INDEX_MIN_DET_SCORE:
                continue

            quality_score, bbox, alignment_ok = self._compute_quality_and_alignment(img_bgr, row)
            if not alignment_ok:
                continue
            if min(bbox[2], bbox[3]) < INDEX_MIN_BBOX_SIZE:
                continue
            if quality_score < INDEX_MIN_QUALITY_SCORE:
                continue

            embedding = self._extract_normalized_embedding(img_bgr, row)
            sort_key = (-det_score, bbox[0], bbox[1], bbox[2], bbox[3])
            accepted.append(
                (
                    sort_key,
                    DetectedFace(
                        face_index=0,
                        bbox=bbox,
                        det_score=det_score,
                        quality_score=quality_score,
                        frame_timestamp_ms=int(frame_timestamp_ms),
                        embedding=embedding,
                    ),
                )
            )

        accepted.sort(key=lambda item: item[0])
        results: list[DetectedFace] = []
        for idx, (_sort_key, face_obj) in enumerate(accepted):
            face_obj.face_index = idx
            results.append(face_obj)
        return results

    def extract_faces_from_image_bytes(self, image_bytes: bytes) -> tuple[list[DetectedFace], int, int]:
        """Extract gated faces and normalized SFace embeddings from in-memory image bytes."""
        img_bgr = self._decode_image_bytes(image_bytes)
        height, width = img_bgr.shape[:2]
        faces = self._extract_faces_from_bgr(img_bgr, frame_timestamp_ms=0)
        return faces, int(width), int(height)

    def extract_faces_from_image_path(self, image_path: Path) -> tuple[list[DetectedFace], int, int]:
        """Extract gated faces and normalized SFace embeddings from an image file path."""
        path = Path(image_path)
        if not path.is_file():
            raise FileNotFoundError(f"Image file not found: {path}")
        return self.extract_faces_from_image_bytes(path.read_bytes())

    def extract_faces_from_video_path(
        self,
        video_path: Path,
        sample_fps: float = 1.0,
        max_frames: int = 120,
    ) -> tuple[list[DetectedFace], int, int, int]:
        """Idempotently sample MP4 frames and extract gated faces with millisecond timestamps."""
        path = Path(video_path)
        if not path.is_file():
            raise FileNotFoundError(f"Video file not found: {path}")
        if sample_fps <= 0.0:
            raise ValueError(f"sample_fps must be positive, got {sample_fps}")
        if max_frames <= 0:
            raise ValueError(f"max_frames must be positive, got {max_frames}")

        cap = cv2.VideoCapture(str(path))
        if not cap.isOpened():
            cap.release()
            raise ValueError(f"Unable to open video file: {path}")

        try:
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            native_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            frame_count_prop = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            if native_fps <= 0.0 or not math.isfinite(native_fps):
                native_fps = 30.0

            sample_interval_ms = 1000.0 / float(sample_fps)
            next_target_ms = 0.0
            last_sampled_ms = -1
            sampled_frames = 0
            frame_idx = 0
            all_faces: list[DetectedFace] = []

            while True:
                if sampled_frames >= max_frames and frame_count_prop > 0:
                    break
                grabbed = cap.grab()
                if not grabbed:
                    break

                frame_ts_ms = int(round((frame_idx * 1000.0) / native_fps))
                if sampled_frames < max_frames and frame_ts_ms + 0.5 >= next_target_ms:
                    ok, frame = cap.retrieve()
                    if ok and frame is not None and frame.size > 0:
                        if width <= 0 or height <= 0:
                            height, width = frame.shape[:2]
                        unique_ts_ms = frame_ts_ms if frame_ts_ms > last_sampled_ms else last_sampled_ms + 1
                        last_sampled_ms = unique_ts_ms
                        frame_bgr = _ensure_bgr_3ch(frame)
                        all_faces.extend(self._extract_faces_from_bgr(frame_bgr, frame_timestamp_ms=unique_ts_ms))
                        sampled_frames += 1
                        next_target_ms = sampled_frames * sample_interval_ms

                frame_idx += 1

            total_frames = max(frame_count_prop, frame_idx)
            duration_ms = int(round((total_frames * 1000.0) / native_fps)) if total_frames > 0 else 0
            return all_faces, int(width), int(height), max(0, duration_ms)
        finally:
            cap.release()

    def extract_selfie_query_embedding(self, selfie_bytes: bytes) -> DetectedFace:
        """Decode selfie bytes in memory and enforce strict single-face + quality admission."""
        try:
            img_bgr = self._decode_image_bytes(selfie_bytes)
        except ValueError as exc:
            raise FaceAdmissionError(
                "LOW_QUALITY_SELFIE",
                "Could not decode selfie image. Please upload a clear JPEG, PNG, or WebP photo.",
            ) from exc

        raw_faces = self._detect_raw_faces(img_bgr)
        if raw_faces is None or len(raw_faces) == 0:
            raise FaceAdmissionError(
                "NO_FACE_DETECTED",
                "No face detected in your selfie. Please center your face in good lighting.",
            )
        if len(raw_faces) > 1:
            raise FaceAdmissionError(
                "MULTIPLE_FACES_DETECTED",
                "Multiple faces detected. Please scan with only one person in the selfie frame.",
            )

        face_row = raw_faces[0]
        det_score = float(np.clip(float(face_row[14]), 0.0, 1.0))
        quality_score, bbox, alignment_ok = self._compute_quality_and_alignment(img_bgr, face_row)

        if det_score < SELFIE_MIN_DET_SCORE:
            raise FaceAdmissionError(
                "LOW_QUALITY_SELFIE",
                "Selfie face confidence is too low. Please face the camera in brighter lighting.",
            )
        if min(bbox[2], bbox[3]) < SELFIE_MIN_BBOX_SIZE:
            raise FaceAdmissionError(
                "LOW_QUALITY_SELFIE",
                "Your face is too small or far away in the selfie. Move closer and retake.",
            )
        if not alignment_ok or quality_score < SELFIE_MIN_QUALITY_SCORE:
            raise FaceAdmissionError(
                "LOW_QUALITY_SELFIE",
                "Selfie is too blurry or angled. Hold steady facing the camera and try again.",
            )

        embedding = self._extract_normalized_embedding(img_bgr, face_row)
        return DetectedFace(
            face_index=0,
            bbox=bbox,
            det_score=det_score,
            quality_score=quality_score,
            frame_timestamp_ms=0,
            embedding=embedding,
        )

    def match_embeddings(
        self,
        query_embedding: np.ndarray,
        candidates: list[tuple[str, int, bytes, float, float]],
        precision_mode: str = "strict",
    ) -> tuple[float, dict[str, dict]]:
        """Match query embedding against indexed candidates using calibrated cosine + L2 dual gate."""
        mode = precision_mode.strip().lower()
        if mode == "strict":
            cos_threshold = STRICT_COSINE_THRESHOLD
            min_det_score = STRICT_MIN_DET_SCORE
            min_quality_score = STRICT_MIN_QUALITY_SCORE
        elif mode == "balanced":
            cos_threshold = BALANCED_COSINE_THRESHOLD
            min_det_score = BALANCED_MIN_DET_SCORE
            min_quality_score = BALANCED_MIN_QUALITY_SCORE
        else:
            raise ValueError(f"Unsupported precision_mode {precision_mode!r}; expected 'strict' or 'balanced'.")

        max_l2_distance = float(math.sqrt(max(0.0, 2.0 * (1.0 - cos_threshold)))) + 1e-5
        query_vec = _l2_normalize(query_embedding, "query_embedding")

        if not candidates:
            return cos_threshold, {}

        aggregated: dict[str, dict[str, Any]] = {}
        for media_id, frame_timestamp_ms, embedding_blob, det_score, quality_score in candidates:
            if float(det_score) < min_det_score or float(quality_score) < min_quality_score:
                continue

            cand_vec = _decode_candidate_embedding(embedding_blob)
            if cand_vec is None:
                continue

            cos_sim = float(np.clip(float(np.dot(query_vec, cand_vec)), -1.0, 1.0))
            if cos_sim < cos_threshold:
                continue

            l2_dist = float(np.linalg.norm(query_vec - cand_vec))
            expected_l2 = math.sqrt(max(0.0, 2.0 * (1.0 - cos_sim)))
            if l2_dist > max_l2_distance or abs(l2_dist - expected_l2) > 1e-4:
                continue

            ts_int = int(frame_timestamp_ms)
            entry = aggregated.get(media_id)
            if entry is None:
                aggregated[media_id] = {
                    "score": cos_sim,
                    "frames_set": {ts_int},
                }
            else:
                if cos_sim > entry["score"]:
                    entry["score"] = cos_sim
                entry["frames_set"].add(ts_int)

        sorted_items = sorted(
            aggregated.items(),
            key=lambda kv: (-kv[1]["score"], kv[0]),
        )
        matched: dict[str, dict] = {
            media_id: {
                "score": float(info["score"]),
                "matched_frames_ms": sorted(info["frames_set"]),
            }
            for media_id, info in sorted_items
        }
        return cos_threshold, matched
