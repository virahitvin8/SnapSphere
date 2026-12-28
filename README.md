# SnapSphere — Scan · View · Download

> **Your function. Your memories. In your hands.**  
> Live event photo delivery and historical pen-drive photo archives with strict, consent-first face matching — wrapped in a Royal Purple × Champagne Gold Western editorial interface.

---

## Brand Assets

The SnapSphere identity uses the Royal Plum × Champagne Gold palette. Approved SVG assets are in [`frontend/public/brand/`](frontend/public/brand/) and placement rules are documented in [`docs/BRAND_IDENTITY.md`](docs/BRAND_IDENTITY.md). Use the icon for compact placements and keep QR quiet zones clear.

---

[![Build status](https://github.com/virahitvin8/SnapSphere/actions/workflows/ci.yml/badge.svg)](https://github.com/virahitvin8/SnapSphere/actions/workflows/ci.yml)

## Install and update

[Download SnapSphere beta packages](https://github.com/virahitvin8/SnapSphere/releases) · [Monitor builds](https://github.com/virahitvin8/SnapSphere/actions)

One app serves hosts at `/host`, photographers at `/photographer` and guests via their event QR. For the simplest installation open your organiser’s HTTPS site and use Install App or Add to Home Screen. A camera or general QR reader can open the link. Payment-only scanners may reject web links.

Windows EXE, macOS DMG, Linux AppImage, Android debug APK and unsigned iOS IPA are developer previews. Connect only to a trusted SnapSphere HTTPS server. Desktop builds have no publisher signature. The IPA requires Apple signing before installation. Android debug keys can change between builds. Keep the same signing identity for native upgrades.

Hosted web changes arrive on the next online page load. The installed web app checks for updates on launch, resume, reconnect and every 15 minutes while visible. Active uploads continue without a forced reload. Native shell changes require a new signed build.

### Run a single-site server

Build the root Dockerfile with `docker build -t snapsphere .`. Use a private runtime env file based on `backend/.env.example`. Set a unique random JWT secret, the public HTTPS origin for FRONTEND_ORIGIN and CORS_ORIGINS, and the database and storage settings. Keep credentials outside the build context. For a local smoke test use:

```sh
docker run --rm --env-file backend/.env -p 127.0.0.1:8000:8000 -v snapsphere-data:/srv/backend/data -v snapsphere-media:/srv/backend/storage snapsphere
```

For public use, configure TLS at a reverse proxy, verify /api/health and a guest link, then replace the image at the same origin for each update. Keep the volumes. The Web zip can also be extracted to frontend/dist beside the backend before starting FastAPI. A static site alone cannot run uploads or face search.

## What SnapSphere Does

1. **Any Function, Live or Archived:** Create live projects for weddings, receptions, engagements, birthdays, baby showers, corporate summits, and festivals — or import past events directly from a USB pen drive into **Past Events / Memory Archive**.
2. **Banner & Guest Page Studio:** Customize Royal Purple × Champagne Gold (or 7 additional editorial & floral) themes, pick poster/page text order (`names_first`, `event_first`, `welcome_first`, `scan_first`), configure persistent welcome messages and automated guest status notices, and export print-ready **PNG**, **PDF**, and **SVG QR** boards with an unobstructed QR quiet zone.
3. **Photographer & USB Card Workflows:** Issue event-scoped, revocable invite tokens (`ss_inv_...`). Upload via browser folder picker (Uppy / chunked resumable transfers with SHA-256 deduplication) or run the zero-dependency Python SD-card folder watcher (`watcher/card_watcher.py`).
4. **Strict Face-Only Guest Delivery:** Guests scan the venue QR on any phone camera or Google Lens (no app install), opt in to a live camera selfie (processed in memory and discarded immediately), and see **only** photos and video clips where their own face clears the calibrated OpenCV Zoo YuNet + SFace threshold — never merging relatives-only, same-stage strangers, or unrelated event photos.
5. **Originals, Streaming ZIP & Backups:** Guests download individual full-resolution JPG/PNG/MP4 originals or a bundled ZIP archive. Hosts keep ownership with private local/R2 storage, optional Google Drive (`drive.file` scope) visible event folder sync, export manifests, and instant QR deactivation.

---

## Repository Structure

```text
SnapSphere/
├── AGENTS.md                       # Project invariants and safety rules
├── README.md
├── LICENSE                         # MIT (plus docs/MODEL_LICENSES.md for ONNX weights)
├── CONTRIBUTING.md
├── SECURITY.md
├── CHANGELOG.md
├── docker-compose.yml              # Optional PostgreSQL + pgvector stack
├── .env.example
├── .github/                        # CI/Release workflows & issue/PR templates
├── backend/                        # FastAPI API, CV pipeline, storage adapters, pytest suite
│   ├── app/
│   ├── models_cv/                  # Offline YuNet (MIT) + SFace (Apache-2.0) ONNX weights
│   ├── sql/postgres_pgvector.sql   # Production PostgreSQL + pgvector + RLS schema
│   └── tests/
├── frontend/                       # React 19 + TypeScript + Vite PWA
│   ├── DESIGN.md                   # Royal Purple × Champagne Gold anti-slop design tokens
│   └── src/
├── watcher/                        # Zero-dependency Python DCIM / SD-card folder watcher
└── docs/                           # API contract, architecture, threat model, guides, licenses
```

---

## Quick Start (Local Development)

### 1. Backend API & Face Indexing Worker

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Verify API health: `http://127.0.0.1:8000/api/health`

### 2. Frontend PWA

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Click **Enter Demo Studio** to explore seeded live (`Bhargav & Divya`) and past archive (`Arjun & Nisha`) projects immediately.

### 3. Photographer SD-Card Folder Watcher (Optional)

```powershell
python watcher/card_watcher.py --token <INVITE_TOKEN> --watch-dir D:\DCIM --label "Stage Cam 1"
```

*(Hardware note: removing an SD card alone cannot upload files; keep the card reader connected to a laptop with internet while the watcher or browser uploader is open.)*

---

## Guides & Documentation

- **Live Event & Pen-Drive Archive User Guide:** [`docs/USER_GUIDE_LIVE_AND_ARCHIVE.md`](docs/USER_GUIDE_LIVE_AND_ARCHIVE.md)
- **Canonical API & Schema Contract:** [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md)
- **System Architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **Threat Model & Biometric Privacy:** [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md)
- **Operations, Free-Tier Quotas & Deployment:** [`docs/OPERATIONS.md`](docs/OPERATIONS.md)
- **Computer Vision Licenses (YuNet MIT / SFace Apache-2.0):** [`docs/MODEL_LICENSES.md`](docs/MODEL_LICENSES.md)
- **Repository Evaluation Matrix:** [`docs/repo-evaluation-matrix.md`](docs/repo-evaluation-matrix.md)
- **Verification & Test Report:** [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md)
- **Release History & GitHub Publishing Guide:** [`docs/release-history.md`](docs/release-history.md)

---

## Verification Status

Latest local verification summary (see [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md)):
- Backend + Watcher pytest: `34 passed` (`test_api_isolation.py`, `test_cv_isolation.py`, `test_v11_archive_notices.py`, `watcher/test_watcher.py`)
- Zero-dependency Watcher `unittest` (`python -S`): `10` tests `OK`
- Frontend TypeScript (`tsc --noEmit`), Vite PWA build, `impeccable detect src/`, and headless Chrome desktop/mobile E2E: passed
- **Not tested against live external credentials:** PostgreSQL + `pgvector`, Cloudflare R2, and Google Drive OAuth require provisioned production keys; native iOS/Android camera apps require physical devices.

---

## Important Limitations & Scanner Notes

- **QR Scanner Compatibility:** Standard phone cameras and Google Lens open HTTPS event URLs directly. Wallet/UPI payment apps (GPay, PhonePe, Paytm) prioritize payment codes and may not open general web links — keep the short URL fallback visible beneath the QR.
- **Storage & Free Tiers:** Registered email is the host's identity, not file storage. Free Google accounts share 15 GB across Gmail/Drive/Photos, and Cloudflare R2 free allowances (10 GB-month, 1M Class A, 10M Class B ops) are finite.
- **Credentials:** Never store secrets in code or commit `.env`. See [`SECURITY.md`](SECURITY.md).
