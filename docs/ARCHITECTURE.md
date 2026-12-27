# SnapSphere System Architecture

## 1. High-Level Flow

```text
HOST STUDIO (React + Vite PWA)
  ├── Live & Upcoming Events ──► Banner & Guest Page Studio (Royal Purple × Champagne Gold, 4 text orders, auto notices)
  ├── Past Events / Archive  ──► USB Pen-Drive Folder Pre-Scan + Chunked Importer + Import Report
  └── QR & Sharing           ──► Public HTTPS URL (/e/<slug>) · Printable PNG / PDF / SVG · Publish / Deactivate

PHOTOGRAPHER / USB IMPORT
  ├── Browser Uppy / Folder Uploader (/upload, /archive/import)
  └── Zero-Dep Python Card Watcher (watcher/card_watcher.py --watch-dir D:\DCIM)
        │  [Event-scoped JWT + 2 MB chunked PUT + SHA-256 checksum deduplication]
        ▼
FASTAPI BACKEND & ASYNC WORKER (backend/)
  ├── Magic-Byte Validation (JPEG/PNG/MP4) + GPS-Stripped EXIF + Pillow Thumbnails
  ├── Private Storage Adapter (Local Disk | Cloudflare R2 SigV4 | Google Drive drive.file)
  └── Computer Vision Pipeline (OpenCV Zoo YuNet MIT + SFace Apache-2.0, 128-d float32)
        │  [Event-scoped face_occurrences + sampled MP4 video frames]
        ▼
GUEST EXPERIENCE (/e/<slug> · Zero App Install)
  ├── Event Landing (custom background + text order + live automated status strip + optional PIN)
  ├── Consent + Live Selfie (in-memory only -> discarded immediately -> strict cosine >= 0.42)
  └── Personal Matched Gallery (All / Photos / Videos · Originals & Streaming ZIP · Instant Session Delete)
```

## 2. Trust & Isolation Boundaries

- **Browser:** Never receives R2 keys, OAuth tokens, JWT signing secrets, `pin_hash`, or biometric face vectors.
- **Event Boundaries:** Every media asset, batch, invite, face occurrence, and search session carries `event_id`. Cross-event archive search runs ONLY when explicitly enabled by the host (`cross_event_archive_enabled`) and still requires a per-photo face match inside each host-owned published event.
- **Production Database Target:** `backend/sql/postgres_pgvector.sql` defines PostgreSQL 15+ `vector(128)` HNSW cosine indexing (`match_event_faces`, `match_host_archive_faces`) and Supabase Row-Level Security policies across all 9 tables. Local dev runs zero-config SQLite + NumPy cosine/L2 verification with identical schema contracts.
