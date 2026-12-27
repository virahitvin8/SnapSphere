# SnapSphere Verification & Release Test Report

**Verified Timestamp:** `2026-12-28T02:11:05+05:30` (`2026-12-27T20:41:05Z`)  
**Scope:** Post-edit verification covering `frontend/vite.config.ts`, `backend/app/main.py`, and the QA WCAG placeholder contrast fix in `frontend/src/components/ui.tsx`. All gates below were re-executed after the final edit unless explicitly noted otherwise.

---

## 1. Defect Found & Fixed During QA

| File | Finding | Fix Applied | Re-Verification |
|---|---|---|---|
| `frontend/src/components/ui.tsx` (`fieldInputClassName`, `fieldTextareaClassName`) | Live DOM scan on `/events/new` reported 5 `[low-contrast]` advisories (`3.7:1` contrast, `#8b8196` on `#ffffff`) from `placeholder:text-[#594B69]/70`, below the WCAG AA `4.5:1` requirement in `AGENTS.md`. | Updated placeholder opacity to `placeholder:text-[#594B69]/85` (`#726680` on `#FFFFFF`, `5.35:1` contrast) while preserving the `DESIGN.md` `ink-muted` token `#594B69`. | Rebuilt frontend (`npm run build`), restarted isolated server on `127.0.0.1:8010`, and re-ran `npx impeccable detect http://127.0.0.1:8010/events/new`: `0` low-contrast advisories. |

---

## 2. Frontend Build & Static Audit (`SnapSphere/frontend`)

| Check | Command | Exit Code | Observed Result |
|---|---|---:|---|
| TypeScript check | `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Clean pass, zero type errors. |
| Production Vite build | `npm run build` (`tsc --noEmit && vite build`) | `0` | `vite v8.4.6` transformed `3078` modules in `2.20s`; generated `dist/index.html`, `dist/manifest.webmanifest`, `dist/registerSW.js`, `dist/sw.js`, `dist/workbox-9c191d2f.js` (PWA v2.0.0, precache `13 entries`, `1636.17 KiB`). Non-blocking Vite chunk-size note: `dist/assets/index-B4Vpldo1.js` is `1,186.45 kB` (`363.83 kB` gzip). |
| Static UI anti-pattern scan | `npx --yes impeccable detect src/` | `0` | `20` files scanned (regex mode). `0 anti-patterns found`. `54` advisory notes: `53` `design-system-font-size` notices for arbitrary Tailwind sizes (`text-[19px]`, `text-[20px]`, `text-[21px]`, `text-[24px]`, `text-[26px]`, `text-[32px]`, `text-[54px]`) off the `DESIGN.md` `typography.scale` list, plus `1` `design-system-color` notice for `#c7a86a` in `src/types/snapsphere.ts` line `173`. (`ai-color-palette` purple check disabled automatically because `DESIGN.md` declares `colors.royal-plum`). |

---

## 3. Backend & Watcher Test Suites

| Suite | Command | Exit Code | Observed Result |
|---|---|---:|---|
| Backend + Watcher Pytest (`SnapSphere/backend`) | `.\.venv\Scripts\python.exe -m pytest -v tests ..\watcher\test_watcher.py` | `0` | `34 passed, 1 warning in 26.30s`: `tests/test_api_isolation.py` (`8` passed), `tests/test_cv_isolation.py` (`10` passed), `tests/test_v11_archive_notices.py` (`6` passed), `..\watcher\test_watcher.py` (`10` passed). Warning: `StarletteDeprecationWarning` on `httpx`/`httpx2` in `fastapi/testclient.py`. |
| Watcher Stdlib Unittest (`SnapSphere/backend`) | `.\.venv\Scripts\python.exe -S -m unittest discover -s ..\watcher -p "test_*.py" -v` | `0` | `Ran 10 tests in 3.650s` — `OK` (with `-S`, proving zero third-party site-packages dependencies in `watcher/card_watcher.py`). |

Verified test coverage across `test_api_isolation.py`, `test_cv_isolation.py`, `test_v11_archive_notices.py`, and `test_watcher.py` includes:
- Cross-host event isolation (`403 FORBIDDEN`), photographer event-scoped JWTs, and immediate invite revocation (`403 INVITE_REVOKED_OR_EXPIRED`).
- Chunked upload resume, SHA-256 deduplication, and magic-byte validation (`JPEG`/`PNG`/`MP4`).
- Guest PIN gating, volatile-memory selfie admission (`0` faces -> `422 NO_FACE_DETECTED`, `>1` face -> `422 MULTIPLE_FACES_DETECTED`, blurry/tiny rejections), strict cosine threshold (`0.42`), zero cross-person leakage, zero-match non-padding (`[]`), cross-event `search_token` rejection (`403 INVALID_SEARCH_SESSION`), non-matched media/ZIP denial (`403 MEDIA_ACCESS_DENIED`), ZIP streaming (`application/zip`), and search-session deletion.
- Decoupled `event_state` vs `publish_state` (`archived` past events remaining active until deactivated), QR slug rotation invalidating prior slugs (`404`), automated/manual guest notice truthfulness, cross-event archive search grouping, printable PDF generation across all 8 templates, EXIF GPS stripping on derived thumbnails, `503 STORAGE_PROVIDER_NOT_CONFIGURED` for unconfigured Google Drive OAuth, and cascading `DELETE /api/events/{event_id}` storage/DB purge.

---

## 4. Live Full-Stack Server, DOM Impeccable Audits & Headless Browser E2E

### 4.1 Isolated Server Setup & Health Check
- **Isolation:** Started `uvicorn app.main:app --host 127.0.0.1 --port 8010` using an isolated temporary SQLite database and `STORAGE_LOCAL_DIR` under `%TEMP%\snapsphere_e2e_verify`, with `FRONTEND_ORIGIN=http://127.0.0.1:8010` and `CORS_ORIGINS=http://127.0.0.1:8010,http://localhost:8010`. (`SnapSphere/backend/data` and `SnapSphere/backend/storage` were never created or modified.)
- **Health check:** `GET http://127.0.0.1:8010/api/health` returned `200 OK`:
  ```json
  {"status":"ok","service":"snapsphere-api","database":"sqlite","cv_model_version":"yunet_2023mar+sface_2021dec","timestamp":"2026-12-27T20:40:00.456897Z"}
  ```

### 4.2 Live DOM Impeccable Audits (Chrome Headless)

**Post-final-edit scans (after `ui.tsx` placeholder fix and `npm run build`):**
- `npx --yes impeccable detect http://127.0.0.1:8010 http://127.0.0.1:8010/events/new http://127.0.0.1:8010/archive/import` (`1280x800`) -> Exit `2`, `4 anti-patterns found`, `0 advisory notes`:
  - `http://127.0.0.1:8010`: `[cream-palette]` (`rgb(248, 245, 239)` — canonical Warm Ivory `#F8F5EF` required by `AGENTS.md`, `DESIGN.md`, `docs/DESIGN_SYSTEM.md`, and `docs/API_CONTRACT.md`).
  - `http://127.0.0.1:8010/events/new`: `[first-viewport-column-overflow]` on `div.grid.grid-cols-1.gap-6.lg:grid-cols-12` (left form panel spans `205%` of `800px` viewport height next to a shorter guide column); `[cream-palette]` (`rgb(248, 245, 239)`). All 5 prior `[low-contrast]` placeholder advisories are eliminated. *(Capture note: `hover-layout-shift` checked 23 of 35 controls before its 1500ms budget.)*
  - `http://127.0.0.1:8010/archive/import`: `[cream-palette]` (`rgb(248, 245, 239)`).
- `npx --yes impeccable detect --viewport 390x844 http://127.0.0.1:8010/e/947uuvc88b9g` -> Exit `2`, `1 anti-pattern found`:
  - `[cream-palette]` (`rgb(248, 245, 239)`). Zero contrast, tiny-text, overflow, or nested-card findings on the mobile guest landing page.

**Earlier live DOM scans (run prior to the `ui.tsx` placeholder alpha tweak; `ui.tsx` edit only altered input/textarea placeholder opacity):**
- `http://127.0.0.1:8010/qr` (`1280x800`): `[cream-palette]` only (`1` finding).
- `http://127.0.0.1:8010/e/zfydr23xt4vf/scan` (`390x844`): `[nested-cards]` (precision selector cards inside capture card) and `[cream-palette]` (`2` findings).
- `http://127.0.0.1:8010/banner` (`1280x800`): `9` findings — `[ai-color-palette]` (purple template preview card gradient in `BannerStudioPage.tsx`), `[undersized-ui-text]` (`6.28px` `"WEDDING RECEPTION"`) and `3` `[tiny-text]` (`6.437px`, `9.106px`, `6.594px`) from `cqw`-scaled typography inside the `max-w-[400px]` miniature 2:3 A3 print poster preview in `BannerCanvas.tsx`, `3` `[nested-cards]`, and `[cream-palette]`. *(Preserved intentionally so the miniature 2:3 poster mockup matches A3 print proportions.)*

### 4.3 Playwright Headless Browser E2E (Desktop `1280x800` + Mobile `390x844`)
Executed via `@playwright/test` (`chromium.launch({ channel: 'chrome', headless: true })`) against the post-final-edit live server on `http://127.0.0.1:8010`:

- **Desktop (`1280x800`) Studio Flow:**
  1. Opened `http://127.0.0.1:8010/` and clicked **Enter Demo Studio** (`POST /api/auth/demo-session` `200 OK`; seeded demo event `7189842e-e0d6-4cb5-8220-4bf6d1fe8410`, slug `947uuvc88b9g`).
  2. Verified **Live & upcoming events** (`Bhargav & Divya`) and **Past events & memory archive** (`Arjun & Nisha`) rendered cleanly.
  3. Navigated to `/events/new`, created non-wedding event `Annual Tech Summit` (`Conference`, `Apex Summit Organizers`, `Convention Hall B` -> `POST /api/events` `201 Created`) and verified transition to `/banner`.
  4. On `/banner`, verified `Royal Purple & Gold` preset, clicked **Guest page & notices**, verified text-order selector (`Names first`, `Event title first`), verified guest notice switch, and saved studio design (`Studio design saved`).
  5. Navigated to `/qr`, verified live `<svg>` QR rendered, toggled **Deactivate QR** -> **Published** / **Deactivated** -> **Publish QR** (`200 OK`), and downloaded printable poster PDF (`GET /api/events/.../banner/pdf` `200 OK`, `Content-Type: application/pdf`, `7,353` bytes starting with `%PDF`).
  6. Navigated to `/archive/import` and verified Past Events & Pen-Drive Import page rendered cleanly.
  7. Waited for background demo indexing of `Bhargav & Divya` to complete: `{"total_assets":6,"ready_photos":6,"ready_videos":0,"processing_assets":0,"failed_assets":0,"faces_indexed":20,"search_sessions_count":0,"downloads_count":0,"storage_used_bytes":214557}`.
- **Mobile (`390x844`) Isolated Guest Flow (clean browser context, no host token):**
  1. Opened `http://127.0.0.1:8010/e/947uuvc88b9g`: verified `Bhargav & Divya`, automated notice strip (`Your gallery is ready — scan your face to view your photos.`), `aside` count `0`, and studio sidebar link count `0`.
  2. Clicked **Find my photos** -> `/e/947uuvc88b9g/scan`, toggled explicit biometric consent switch, uploaded clean single-face crop (`31,272`-byte PNG cropped from `SnapSphere_Prototype/assets/gallery-01.jpg`), and submitted (`POST /api/guest/e/947uuvc88b9g/face-search` `200 OK`, `match_count=1`).
  3. Verified `/e/947uuvc88b9g/gallery` displayed matched item (`thumbnails=1`, `complete=true`, `naturalWidth > 0`).
  4. Clicked **Download all as ZIP (1)** (`POST /api/guest/e/947uuvc88b9g/download-zip` `200 OK`, `Content-Type: application/zip`, `35,127` bytes starting with `PK`).
- **Stability Invariants:** `0` uncaught `pageerror` events, `0` broken `<img>` elements (`naturalWidth === 0`), `0` horizontal overflows (`scrollWidth <= innerWidth`) across all tested routes, and `0` HTTP `>= 400` responses (`HTTP_NON500_ERRORS: []`).
- **Cleanup:** Live server process stopped cleanly and temporary `%TEMP%\snapsphere_e2e_verify` directory removed (`TEMP_EXISTS=False`).

---

## 5. Secret, Hygiene & ONNX Model Checksum Audit

- **Secret prefix scan** across `SnapSphere/` (excluding `node_modules`, `.venv`, `.git`, `.pytest_cache`, `__pycache__`, `dist`) for `ghp_`, `fai_`, `sk-`, `AKIA`: `0` hits.
- **Database & env hygiene:** `0` `.db`/`.sqlite`/`.sqlite3`/`.env` files present inside `SnapSphere/`; `SnapSphere/backend` contains no `data/` or `storage/` directories; media scan confirmed only the `7` intended public stock/demo files under `frontend/public/assets/`.
- **ONNX model integrity (`SnapSphere/backend/models_cv/` vs `docs/MODEL_LICENSES.md`):**
  - `face_detection_yunet_2023mar.onnx` (MIT): `232,589` bytes, SHA-256 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` — **Match**
  - `face_recognition_sface_2021dec.onnx` (Apache-2.0): `38,696,353` bytes, SHA-256 `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` — **Match**

---

## 6. Known Remaining Verification Gaps

1. **Managed External Cloud Services (Not Provisioned Locally):** Live PostgreSQL + `pgvector` (`sql/postgres_pgvector.sql` / `match_event_faces`), live Cloudflare R2 object storage (`SigV4`), and live Google Drive OAuth (`drive.file` tokens) could not be exercised without production credentials; local verification covered SQLite + local disk storage and the `503 STORAGE_PROVIDER_NOT_CONFIGURED` contract.
2. **Physical Mobile Camera & Native Scanner Hardware:** Mobile browser testing used Playwright headless Chrome (`390x844`) with an uploaded single-face crop PNG rather than physical iOS Safari / Android Chrome `getUserMedia` camera feeds or real-world QR scanning apps (Apple Camera, Google Lens, UPI apps).
3. **Interactive Browser Video Upload:** MP4 frame sampling and timestamp matching are verified in backend pytest (`test_idempotent_video_frame_indexing_and_timestamp_matching`), while the browser E2E run verified photo indexing and ZIP download against the seeded 6-photo demo set.
4. **Remaining Design Advisories / Layout Notes:** Live `impeccable` reports `[cream-palette]` for the canonical `#F8F5EF` Warm Ivory background across pages and `[first-viewport-column-overflow]` on `/events/new`; static `impeccable detect src/` retains `54` advisory notes (`design-system-font-size` and `#c7a86a`). None were altered because `#F8F5EF` and the 2:3 print preview sizing are contract/design-system intentional.
