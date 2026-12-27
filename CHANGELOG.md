# Changelog

All notable changes to SnapSphere are documented in this file.

## [0.1.0-beta] - 2026-12-28

### Added
- **Full-Stack Event & Archive Platform:** FastAPI + SQLAlchemy backend (`backend/`) and React + TypeScript + Vite PWA frontend (`frontend/`).
- **Premium Western Editorial Design System:** Royal Purple (`#241238` / `#513078`) × Champagne Gold (`#C8A45D`) × Warm Ivory (`#F8F5EF`) visual tokens, Newsreader serif headings, Allura/Great Vibes banner script, and deterministic 2:3 print poster exports (PNG, PDF via ReportLab, SVG QR).
- **Live Events & Past Events / Memory Archive:** Decoupled `event_state` (`upcoming`, `live`, `completed`, `archived`) and `publish_state` (`draft`, `published`, `deactivated`) so archived pen-drive events stay QR-accessible until explicitly deactivated by the host.
- **USB / Pen-Drive Archive Importer:** Client-side directory pre-scan (file counts, unsupported files, duplicate detection, storage estimate), chunked resumable upload, and downloadable JSON/CSV import reports.
- **Strict Face-Only Delivery (`cv_pipeline.py`):** OpenCV Zoo YuNet (MIT) + SFace (Apache-2.0) multi-face indexing across JPG/PNG images and sampled MP4 video frames, quality/alignment gating, in-memory selfie disposal, strict event-scoped matching (`0.42` cosine strict / `0.363` balanced), and optional host-enabled cross-event archive search grouped by event.
- **Guest Page Studio & Automated Notices:** Configurable page backgrounds, 4 text-order layouts (`names_first`, `event_first`, `welcome_first`, `scan_first`), welcome heading/copy, and persistent automated status notices synced to real upload/index state.
- **Photographer Tools:** Event-scoped revocable invite tokens, Uppy/chunked browser uploader, and standalone zero-dependency Python `watcher/card_watcher.py` folder watcher for mounted SD-card/DCIM workflows.
- **Storage & Privacy:** Private local storage adapter plus Cloudflare R2 (SigV4) and Google Drive (`drive.file` visible folder) OAuth adapters, streaming ZIP original downloads, backup manifest export, and instant guest search-session erasure.
