# Architecture Decision Records (ADRs)

## ADR-001: Web/PWA First (React 19 + TypeScript + Vite)
- **Context:** Guests scan a venue QR from iOS/Android cameras and expect instant access with zero app-store friction.
- **Decision:** Build a responsive PWA (`frontend/`) using React 19, TypeScript, Tailwind CSS v4, Motion, Uppy, `qrcode.react`, and `qr-code-styling`.
- **Consequences:** Single deployable frontend serves Host Studio, Photographer Upload, Archive Import, and mobile-first Guest pages over HTTPS.

## ADR-002: FastAPI + Background Threadpool CV Pipeline
- **Context:** Face detection, embedding extraction, video frame sampling, and streaming ZIP exports require native OpenCV/NumPy performance.
- **Decision:** Implement `backend/` in Python FastAPI with async SQLAlchemy and background CV execution.
- **Consequences:** Keeps all biometric processing off the client browser, ensures uniform model versioning, and avoids shipping large ML weights to guest phones.

## ADR-003: Dual-Target Persistence (Local SQLite + Production PostgreSQL/pgvector + RLS)
- **Context:** Local development must start with zero external paid services or running cloud databases, while production requires concurrent vector indexing and Row Level Security.
- **Decision:** Run zero-config SQLite + L2-normalized NumPy vector scoring locally while maintaining full parity with `backend/sql/postgres_pgvector.sql` (HNSW `vector(128)` cosine index + Supabase/Postgres RLS policies).

## ADR-004: Replaceable Private Storage Adapter (Local | Cloudflare R2 | Google Drive `drive.file`)
- **Context:** `minio/minio` was archived in April 2026; free-tier Drive accounts share 15 GB with Gmail; Google `appDataFolder` cannot share guest media.
- **Decision:** Abstract object storage behind `storage_service.py` with `LocalPrivateStorage`, S3 SigV4 (`CloudflareR2Storage`), and narrow `drive.file` OAuth (`GoogleDriveStorage`).

## ADR-005: OpenCV Zoo YuNet (MIT) + SFace (Apache-2.0) for Face Isolation
- **Context:** Pretrained InsightFace research weights restrict commercial usage; SnapSphere requires strict precision so strangers never merge into a guest's personal gallery.
- **Decision:** Pin `face_detection_yunet_2023mar.onnx` (MIT) and `face_recognition_sface_2021dec.onnx` (Apache-2.0) with quality/sharpness/landmark gates, calibrated `strict` (`0.42`) and `balanced` (`0.363`) cosine thresholds, and ephemeral in-memory selfie processing.
