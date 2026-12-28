# SnapSphere Release History & GitHub Publishing Guide

## Releases

### `v0.1.1-beta` — 2026-12-28

**Summary:** Connected SnapSphere to hosted Supabase PostgreSQL 17.12 + `extensions.vector(128)` (HNSW cosine index), hardened all RLS/RPC/role-escalation policies (`0` Supabase Security Advisor lints), added free-tier private `SupabaseStorage` (`snapsphere-media` bucket) support, added `@supabase/supabase-js` frontend client, and verified live Chrome `getUserMedia` camera capture E2E.

### `v0.1.0-beta` — 2026-12-28

**Summary:** Initial end-to-end build of SnapSphere (*Scan · View · Download*) supporting live event QR photo/video delivery, Past Events / Memory Archive pen-drive imports, configurable Royal Purple × Champagne Gold guest pages & print banners, automated guest notices, zero-dependency photographer SD-card watcher, and strict consent-gated face isolation.

**Verified Gates (Run Post-Final Edit):**
- Backend & Watcher Pytest (`backend/`): `34 passed, 1 warning in 26.30s` (`test_api_isolation.py`: `8`, `test_cv_isolation.py`: `10`, `test_v11_archive_notices.py`: `6`, `watcher/test_watcher.py`: `10`)
- Watcher Stdlib Unittest (`python -S`): `10` tests `OK` (zero third-party package dependency)
- Frontend Typecheck (`frontend/`): `.\node_modules\.bin\tsc.cmd --noEmit` exit `0`
- Frontend Build (`frontend/`): `npm run build` exit `0` (`vite v8.4.6`, `3078` modules, PWA service worker generated)
- Static Anti-Slop Audit (`frontend/`): `npx --yes impeccable detect src/` exit `0` (`0 anti-patterns found`, `54` advisory notes)
- Headless Browser E2E (`1280x800` desktop + `390x844` mobile via Chrome): all assertions passed (`GET /api/health` `200`, host event/studio/QR/PDF/archive flows, isolated mobile guest selfie match, ZIP streaming download, `0` uncaught page errors, `0` broken images, `0` HTTP `>= 400` errors)

See [`docs/TEST_REPORT.md`](TEST_REPORT.md) for exact command details, DOM scan notes, and unprovisioned external cloud integration boundaries (PostgreSQL/`pgvector`, Cloudflare R2, Google Drive OAuth, physical mobile cameras).

---

## Publishing `v0.1.0-beta` to GitHub

1. **Rotate Any Exposed Tokens First:**  
   If a GitHub Personal Access Token (`ghp_...`) or third-party API key was ever pasted into chat, terminals, or notes, revoke and regenerate it before authenticating `git push`.

2. **Create an Empty Target Repository on GitHub:**  
   Create a repository (for example, `https://github.com/<your-username>/SnapSphere`) without initializing a duplicate `README` or `.gitignore`. Choose `Private` or `Public` per your release preference.

3. **Push `main` and Release Tag `v0.1.0-beta` from `SnapSphere/`:**
   ```powershell
   cd "SnapSphere"
   git remote add origin https://github.com/<your-username>/SnapSphere.git
   git push -u origin main
   git push origin v0.1.0-beta
   ```

4. **Verify Automated CI & Release Packaging:**  
   Pushing `main` triggers [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (`backend-and-watcher` + `frontend` checks). Pushing `v0.1.0-beta` triggers [`.github/workflows/release.yml`](../.github/workflows/release.yml), which re-runs all verification suites, builds `snapsphere-v0.1.0-beta.tar.gz` + SHA-256 checksums, and creates the GitHub Release automatically.
