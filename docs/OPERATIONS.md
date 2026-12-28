# SnapSphere Operations, Deployment & Storage Guide

## 1. Local Development Runbook

### Backend (FastAPI + OpenCV CV Worker)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```
Health check: `http://127.0.0.1:8000/api/health`

### Frontend (React + Vite PWA)
```powershell
cd frontend
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` directly to `http://127.0.0.1:8000`.

### Optional Docker Compose / Supabase PostgreSQL + pgvector
```powershell
docker compose up --build
```
Set `DATABASE_URL` in gitignored `backend/.env` to Supabase IPv4 Session Pooler (`postgresql+asyncpg://postgres.<PROJECT_REF>:<PASSWORD>@aws-1-eu-west-1.pooler.supabase.com:5432/postgres`) and apply `supabase/migrations/` (or `backend/sql/postgres_pgvector.sql`).

---

## 2. Storage Costs & Free-Tier Limits

- **Local Private Storage (default dev):** Uses local disk under `backend/storage/`. Monitor free disk space before bulk wedding imports.
- **Supabase Storage (Free 1 GB+ tier):** Uses private bucket `snapsphere-media`. Add `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (never committed) in `backend/.env` to enable `Sync Supabase` / `storage_provider=supabase`.
- **Cloudflare R2 (optional S3 adapter):** Free allowance covers 10 GB-month standard storage, 1M Class A ops, and 10M Class B ops/month with free egress (re-check live R2 pricing at deployment time, especially post-Jan 2027 subscription terms).
- **Google Drive Backup (`drive.file` scope):** Free Google accounts provide 15 GB shared across Gmail, Drive, and Photos. Large multi-camera weddings often exceed 15 GB; keep originals in private storage or monitor quota warnings in **Storage & Backup**.

---

## 3. Production Deployment Checklist

1. Provision PostgreSQL 15+ with `pgvector` and apply `backend/sql/postgres_pgvector.sql`.
2. Provision a private S3-compatible bucket (e.g., Cloudflare R2) with CORS restricted to your production HTTPS domain.
3. Configure environment secrets (`SNAPSPHERE_JWT_SECRET`, `DATABASE_URL`, `R2_*`, optional `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) in your host secret manager — never in Git.
4. Deploy FastAPI (`uvicorn app.main:app`) behind HTTPS reverse proxy and serve `frontend/dist/`.
5. Verify `/api/health`, create a test event, upload test fixtures, run a live camera QR scan on iOS + Android, verify strict face isolation, then publish real event boards.
6. **Event Deactivation / Rollback:** Click **Deactivate QR** in QR & Sharing (or `POST /api/events/{event_id}/deactivate`) to cut guest access immediately while preserving host backups.
