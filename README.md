<p align="center">
  <img src="frontend/public/icon-192.png" alt="SnapSphere S-Aperture Logo" width="88" height="88" />
</p>

# SnapSphere — Scan · View · Download

> **Your function. Your memories. In your hands.**  
> Live event photo delivery and historical pen-drive photo archives with strict, consent-first face matching — wrapped in a Royal Purple × Champagne Gold Western editorial interface.

---

## Brand Assets

The SnapSphere identity uses the Royal Plum (`#241238`) × Champagne Gold (`#C8A45D`) × Warm Ivory (`#F8F5EF`) palette. Approved SVG & raster assets live in [`frontend/public/brand/`](frontend/public/brand/), [`frontend/public/icon.svg`](frontend/public/icon.svg), and [`packaging/assets/`](packaging/assets/), with placement rules in [`docs/BRAND_IDENTITY.md`](docs/BRAND_IDENTITY.md). Use the compact `S`-aperture mark for app icons/favicons and keep QR quiet zones clear.

---

## Interface Walkthrough (Real Captured Screens)

### Host & Photographer Studio

| Host Overview | Create Event (Live or Archive) | Banner Studio |
| :---: | :---: | :---: |
| ![Host Overview](docs/screens/01-host-overview.png) | ![Create Event](docs/screens/02-create-event.png) | ![Banner Studio](docs/screens/03-banner-studio.png) |

| QR & Sharing Board | Past-Event Pen-Drive Import | Storage, R2 & Drive Backup |
| :---: | :---: | :---: |
| ![QR & Sharing](docs/screens/04-qr-sharing.png) | ![Archive Import](docs/screens/05-archive-import.png) | ![Storage & Backup](docs/screens/06-storage-backup.png) |

### Mobile Guest Experience (`390×844` QR Scan → Face Match → Gallery)

| Guest QR Landing | Consent-First Face Scan | Personal Matched Gallery |
| :---: | :---: | :---: |
| ![Guest Landing](docs/screens/07-guest-landing.png) | ![Guest Face Scan](docs/screens/08-guest-face-scan.png) | ![Guest Gallery](docs/screens/09-guest-gallery.png) |

---

## How to Use SnapSphere

1. **Host — Create a Live Event or Past-Event Archive**
   - Sign in (or click **Enter Demo Studio** locally) and open **Create Event** (`/events/new`).
   - Enter event title, couple/celebrant names, venue, date, and pick a celebration preset (`Wedding`, `Reception`, `Haldi`, `Engagement`, `Baby Shower`, `Birthday`, `Anniversary`, `Memorial / Remembrance`, and more).
   - Grab both links immediately from the **2 Links Ready for Your Event** card on `/` (and `/qr`): **Link 1** for the photographer to upload photos, **Link 2** for the guest QR and printable banner.
   - Use the big **`+` / `-` Quick Customize** controls in **Banner Studio** (`/banner`) to resize the QR, snap it dead center or nudge X/Y position, scale names, add/remove up to 4 custom text lines, pick colors/templates, and export print-ready **PNG**, **PDF**, **QR SVG**, or **Poster SVG**.
2. **Photographer — Live SD-Card Watcher or Browser Upload**
   - Generate a revocable event invite token (`ss_inv_...`) from the host studio.
   - Upload directly via the browser uploader (resumable chunked uploads with SHA-256 deduplication) or run the zero-dependency Python watcher against a connected SD-card reader:
     ```powershell
     python watcher/card_watcher.py --token <INVITE_TOKEN> --watch-dir D:\DCIM --label "Stage Cam 1"
     ```
3. **Host — Past-Event Pen-Drive Import**
   - Plug in a USB pen drive with past wedding/function photos, open **Archive Import** (`/archive/import`), and batch-upload the folder.
   - All photos are indexed with YuNet + SFace 128-D embeddings so guests can scan the persistent archive QR anytime until the host deactivates it.
4. **Guest — Scan QR, Match Face, Download Originals**
   - Scan the venue or archive QR with any phone camera or Google Lens (no app install required).
   - Tap **Scan Face ID** to capture a live selfie (processed in memory and discarded immediately).
   - View **only** the photos and videos containing your face (strict face isolation), then download individual originals or a streaming **ZIP** bundle.

---

[![Build status](https://github.com/virahitvin8/SnapSphere/actions/workflows/ci.yml/badge.svg)](https://github.com/virahitvin8/SnapSphere/actions/workflows/ci.yml)

## Install and update

[Download SnapSphere beta packages](https://github.com/virahitvin8/SnapSphere/releases) · [Monitor builds](https://github.com/virahitvin8/SnapSphere/actions)

One app serves hosts at `/host`, photographers at `/photographer` and guests via their event QR. For the simplest installation open your organiser’s HTTPS site and use Install App or Add to Home Screen. A camera or general QR reader can open the link. Payment-only scanners may reject web links.

Opening the Windows, macOS, or Linux desktop app launches straight into SnapSphere with an animated royal plum & gold S-aperture splash screen (no server URL prompt wall). An optional **File → Connect Cloud Server…** menu item lets hosts point at a self-hosted HTTPS backend when needed. Android and iOS builds open via `connect.html` straight to the hosted HTTPS gallery (`https://virahitvin8.github.io/SnapSphere/`). On `v0.4.0-beta`, the Android APK is signed automatically via the protected `android-beta-040` GitHub Environment; desktop (Windows/macOS/Linux) and iOS preview builds remain unsigned until publisher/Apple signing secrets are added.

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
5. **Originals, Streaming ZIP & Auto Drive Subfolders:** Guests download individual full-resolution JPG/PNG/MP4 originals or a bundled ZIP archive. Hosts keep ownership with private local/R2/Supabase storage, automatic `SnapSphere/<Event Title>` visible Google Drive folder sync (`drive.file` scope), export manifests, and instant QR deactivation.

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
- Backend + Watcher pytest: `41 passed, 1 skipped` (`test_api_isolation.py`, `test_cv_isolation.py`, `test_supabase_and_storage.py`, `test_v11_archive_notices.py`, `watcher/test_watcher.py`; live Supabase suite `3 passed` with `SNAPSPHERE_RUN_LIVE_SUPABASE_TESTS=1`)
- Zero-dependency Watcher `unittest` (`python -S`): `11` tests `OK`
- Packaging contract tests (`packaging/check.cjs`): `6 passed`
- Frontend TypeScript (`tsc --noEmit`), Vite PWA build, `impeccable detect src/` (`0` anti-patterns), and headless Chrome desktop/mobile E2E (`tour.mjs`): passed
- **Not tested against live external credentials:** Cloudflare R2, Google Drive OAuth, and publisher/Apple/Android signing secrets require provisioned production keys; native iOS/Android camera apps require physical devices.

---

## Important Limitations & Scanner Notes

- **QR Scanner Compatibility:** Standard phone cameras and Google Lens open HTTPS event URLs directly. Wallet/UPI payment apps (GPay, PhonePe, Paytm) prioritize payment codes and may not open general web links — keep the short URL fallback visible beneath the QR.
- **Storage & Free Tiers:** Registered email is the host's identity, not file storage. Free Google accounts share 15 GB across Gmail/Drive/Photos, and Cloudflare R2 free allowances (10 GB-month, 1M Class A, 10M Class B ops) are finite.
- **Credentials:** Never store secrets in code or commit `.env`. See [`SECURITY.md`](SECURITY.md).
