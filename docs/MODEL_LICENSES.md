# SnapSphere Computer Vision Model & License Registry

**Active `model_version`:** `yunet_2023mar+sface_2021dec`  
**Preprocessing Version:** `v1_align_112`  
**Embedding Format:** 128-d IEEE-754 little-endian `float32` (512 bytes packed), L2-normalized (`||v||_2 = 1.0`)  
**Source Repository:** [`opencv/opencv_zoo`](https://github.com/opencv/opencv_zoo)

---

## 1. Approved & Pinned ONNX Models

All models reside locally under `snapsphere/backend/models_cv/` and are loaded offline via OpenCV (`cv2.FaceDetectorYN` and `cv2.FaceRecognizerSF`) with zero runtime network downloads.

| Role | Filename | Source Repo & Path | License | Size (Bytes) | SHA-256 Digest |
|---|---|---|---|---:|---|
| Face Detection + 5-Point Landmarks | `face_detection_yunet_2023mar.onnx` | `opencv/opencv_zoo` (`models/face_detection_yunet`) | **MIT License** ([`LICENSE_YUNET.txt`](../backend/models_cv/LICENSE_YUNET.txt)) | `232,589` | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` |
| Face Alignment & 128-d Embedding | `face_recognition_sface_2021dec.onnx` | `opencv/opencv_zoo` (`models/face_recognition_sface`) | **Apache License 2.0** ([`LICENSE_SFACE.txt`](../backend/models_cv/LICENSE_SFACE.txt)) | `38,696,353` | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |

---

## 2. License Summary & Attribution

### YuNet (`face_detection_yunet_2023mar.onnx`)
- **License:** MIT License
- **Copyright:** `Copyright (c) 2020 Shiqi Yu <shiqi.yu@gmail.com>`
- **Local License Text:** [`snapsphere/backend/models_cv/LICENSE_YUNET.txt`](../backend/models_cv/LICENSE_YUNET.txt)
- **Permitted Use:** Commercial and non-commercial use, modification, distribution, and private use with copyright and license notice preserved.

### SFace (`face_recognition_sface_2021dec.onnx`)
- **License:** Apache License, Version 2.0 (January 2004)
- **Local License Text:** [`snapsphere/backend/models_cv/LICENSE_SFACE.txt`](../backend/models_cv/LICENSE_SFACE.txt)
- **Permitted Use:** Commercial and non-commercial use, distribution, and patent grant subject to Apache-2.0 attribution and license retention.

---

## 3. Prohibited Model Weights Policy (Commercial Safety)

- **PROHIBITED:** Do **NOT** bundle, download, convert, or ship **non-commercial InsightFace pretrained weight packs** (e.g., `buffalo_l`, `buffalo_m`, `buffalo_s`, `antelopev2`, `w600k_r50.onnx`, or MS1M-ArcFace / WebFace non-commercial academic research checkpoints) in SnapSphere repositories, container images, desktop installers, or cloud buckets. Those pretrained weights carry non-commercial research-only restrictions incompatible with commercial event deployment.
- **REQUIRED:** SnapSphere commercial and development builds MUST use only the MIT-licensed OpenCV Zoo YuNet detector (`face_detection_yunet_2023mar.onnx`) and Apache-2.0-licensed OpenCV Zoo SFace recognizer (`face_recognition_sface_2021dec.onnx`) verified against the SHA-256 checksums above.

---

## 4. Calibrated Matching & Admission Thresholds

| Mode / Gate | Cosine Similarity | L2 Distance Upper Bound (Unit Vectors) | Min `det_score` | Min `quality_score` | Min BBox Size |
|---|---:|---:|---:|---:|---:|
| Indexing (`extract_faces_*`) | — | — | `>= 0.60` | `>= 0.30` | `>= 24 px` |
| Selfie Admission (`extract_selfie_query_embedding`) | — | — | `>= 0.70` | `>= 0.40` | `>= 48 px` (`count == 1`) |
| `strict` Match (Default) | `>= 0.42` | `<= 1.0770` (`sqrt(2*(1-0.42))`) | `>= 0.65` | `>= 0.35` | `>= 24 px` |
| `balanced` Match (Retry) | `>= 0.363` | `<= 1.1287` (`sqrt(2*(1-0.363))`) | `>= 0.60` | `>= 0.30` | `>= 24 px` |

---

## 5. Verification Command

Verify local model integrity from `snapsphere/backend`:

```powershell
.\.venv\Scripts\python.exe -c "import hashlib, pathlib; m=pathlib.Path('models_cv'); [print(p.name, p.stat().st_size, hashlib.sha256(p.read_bytes()).hexdigest()) for p in sorted(m.glob('*.onnx'))]"
```
