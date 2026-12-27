# SnapSphere — Canonical API & Architecture Contract (v1.1.0)

**Status:** Frozen Canonical Contract (Agent 1 — Product Architect / Integration Lead)  
**Tagline:** *Scan · View · Download* — Your function. Your memories. In your hands.  
**Visual Identity Default:** Royal Purple + Champagne Gold (`royal_purple_gold`: `#241238` / `#513078` / `#C8A45D` / `#F8F5EF`)  
**Consumers:** Backend API & Worker (FastAPI), CV Pipeline (YuNet + SFace), Desktop Watcher, Frontend Web/PWA (React + TypeScript)

---

## 1. Architectural Invariants & Non-Negotiable Rules

1. **Strict Event & Face Isolation (Highest Priority):**
   - Every media asset, face occurrence, upload batch, invite, download, and search session is bound to exactly one `event_id`.
   - When a guest queries `POST /api/guest/e/{slug}/face-search`, raw selfie bytes are processed **strictly in volatile memory** and discarded immediately after embedding extraction. Raw selfie bytes are **never** written to disk, object storage, logs, or database columns.
   - A scoped `search_token` is issued and persisted in `search_sessions` (via its SHA-256 `search_token_hash`), bound strictly to `(event_id, matched_media_ids_json)`.
   - **Enforcement rule across `/gallery`, `/media/{media_id}/thumbnail`, `/media/{media_id}/download`, and `/download-zip`:**
     - Whenever a `search_token` is provided, **ONLY** `media_id` values present in that session's `matched_media_ids_json` for that `event_id` with `processing_status = 'ready'` may be returned or downloaded.
     - Whenever `gallery_browse_enabled = false` (the default when `strict_face_isolation = true`), a valid `search_token` is **mandatory**; requests without a `search_token` MUST return `403 SEARCH_TOKEN_REQUIRED`.
     - If zero faces match above the calibrated threshold, return `0` matches (`matched_count: 0`, `matches: []`). **Never** pad results with relatives, visually similar attendees, or the full event gallery.
2. **Any Function Type:**
   - Events support any celebration or gathering without hard-coded wedding assumptions.
   - Canonical presets: `Wedding reception`, `Wedding`, `Engagement`, `Mehendi`, `Sangeet`, `Birthday`, `Anniversary`, `Baby shower`, `Corporate event`, `Conference`, `Festival`, `Other`. Custom labels are supported via `custom_function_label` (or extensible `function_type` strings).
3. **Zero Secrets in Frontend or QR:**
   - QR codes encode **only** the public HTTPS event route `https://<origin>/e/<slug>`. Never encode emails, guest names, storage keys, PINs, or biometric data.
   - Storage credentials (R2 keys), Google OAuth refresh tokens, JWT signing keys, and `pin_hash` / `invite_token_hash` / `search_token_hash` MUST NEVER appear in any API response or browser payload.
4. **Original Quality Preservation:**
   - Original `image/jpeg`, `image/png`, and `video/mp4` files are stored byte-for-byte unchanged.
   - Public thumbnails and previews are separate derived assets with GPS/sensitive EXIF stripped.
5. **Model & License Pinning:**
   - Active face detection model: **OpenCV Zoo YuNet** (`face_detection_yunet_2023mar.onnx`, MIT License).
   - Active face recognition model: **OpenCV Zoo SFace** (`face_recognition_sface_2021dec.onnx`, Apache-2.0 License, **128-d float32** L2-normalized embedding).
   - Canonical `model_version`: `"yunet_2023mar+sface_2021dec"`.
   - Do **not** ship non-commercial research weights (e.g., InsightFace pretrained packs) in commercial builds.

---

## 2. Roles & Permission Matrix

| Capability | `host` | `photographer` | `guest` | `admin` |
|---|---|---|---|---|
| Register / Login / Demo Session | Yes | No (uses invite token) | No (uses slug + optional PIN) | Yes |
| Create Event | Yes | No | No | Yes |
| View / Edit / Delete Owned Event | Yes (own `event_id` only) | Read-only summary for assigned `event_id` | Public landing metadata only | Yes (audited) |
| Publish / Deactivate Event | Yes (own event) | No | No | Yes (audited) |
| Rotate Event QR (`slug`) | Yes (own event) | No | No | Yes (audited) |
| Export Printable Banner PDF / Import Report | Yes (own event) | Import report for assigned `event_id` | No | Yes |
| Create / List / Revoke Photographer Invites | Yes (own event) | No | No | Yes |
| Verify Photographer Invite Token | No | Yes -> returns event-scoped JWT | No | No |
| Upload Media (`batch`, `init`, `chunk`, `complete`, `direct`) | Yes (own event) | Yes (assigned `event_id` only, active & non-revoked) | No | Yes |
| View Processing Status / Retry Failed Jobs | Yes (own event) | Yes (assigned `event_id` only) | No | Yes |
| View Event Activity Logs | Yes (own event) | No | No | Yes (all) |
| Manage Storage & Google Drive OAuth / Backup | Yes (own account/events) | No | No | Yes (overview/audit) |
| Guest Landing / Verify PIN / Face Search / Gallery / Download | Preview if public | No | Yes (strictly `slug`-scoped & face-isolated) | No |

### Authentication Headers & Token Formats

1. **Host / Admin JWT (`Authorization: Bearer <jwt>`):**
   - Claims: `{ sub: user_id, role: "host" | "admin", email: string, exp: number, iat: number, jti: string }`.
2. **Photographer Scoped JWT (`Authorization: Bearer <jwt>`):**
   - Issued by `POST /api/photographer/verify-token`.
   - Claims: `{ sub: member_id, role: "photographer", event_id: string, member_id: string, exp: number, iat: number, jti: string }`.
   - Middleware MUST re-verify on every request that `event_members` row (`id = member_id`, `event_id = claims.event_id`) has `status = 'active'`, `revoked_at IS NULL`, and `expires_at > NOW()`. Revoking an invite immediately blocks further uploads.
3. **Guest PIN Token (`X-Pin-Token: <pin_token>` or `?pin_token=<pin_token>`):**
   - Issued by `POST /api/guest/e/{slug}/verify-pin` when `events.pin_hash IS NOT NULL`.
   - Signed HMAC/JWT token bound to `{ event_id, pin_version_hash, role: "guest_pin", exp }`.
4. **Guest Face-Search Token (`X-Search-Token: <search_token>` or `?search_token=<search_token>`):**
   - Issued by `POST /api/guest/e/{slug}/face-search`.
   - Random URL-safe token (`ss_st_<32_urlsafe_chars>`). Only its SHA-256 hex digest (`search_token_hash`) is persisted in `search_sessions`.
   - Accepted in either header (`X-Search-Token`) or query string (`?search_token=`) so browser `<img>` tags (`thumbnail`) and `<a download>` links (`download`) work natively without exposing raw storage paths.

---

## 3. Canonical State Machines & Enums

### 3.1 Decoupled Event Lifecycle (`event_state`, `publish_state`, and `status`)
- **`event_state`:** `'upcoming' | 'live' | 'completed' | 'archived'` (default `'live'` or `'upcoming'`; historic USB/pen-drive imports use `'archived'`).
- **`publish_state`:** `'draft' | 'published' | 'deactivated'` (default `'published'`).
- **`status` (pipeline readiness / legacy lifecycle):** `'draft' | 'qr_ready' | 'awaiting_upload' | 'uploading' | 'processing' | 'ready' | 'archived' | 'expired'`.
- **Non-negotiable guest access invariant:**
  - `event_date` passing or `event_state === 'archived'` **NEVER** disables guest QR access. Past/archived events remain searchable and downloadable through their QR as long as they remain published.
  - **ONLY** `publish_state === 'deactivated'`, `public_link_enabled === false`, `status === 'expired'`, `deleted_at IS NOT NULL`, or `expires_at <= NOW()` blocks guest access (`403 EVENT_LINK_DISABLED` for deactivated/disabled links, `410 EVENT_EXPIRED` for expired events).
  - When `ready_media_count === 0` or uploads are still indexing on a published event, `GET /api/guest/e/{slug}` returns `200 OK` with `processing_summary` and `effective_notice` reflecting real pipeline state.
- **Cross-Event Memory Archive (`cross_event_archive_enabled`):**
  - Default `false`. When `true` on a host's published event, guests may optionally opt into `POST /api/guest/e/{slug}/archive-face-search` across that **same host's** other events where `cross_event_archive_enabled = true`, `publish_state = 'published'`, `public_link_enabled = true`, `face_search_enabled = true`, and no unverified sibling PIN lock applies. Results are grouped by event, each receiving its own event-scoped `search_token`, still strictly requiring a detected face match in every returned photo/video.

### 3.2 Media Processing State Machine (`media_assets.processing_status`)
`created` -> `uploading` -> `uploaded` -> `verified` -> `deduplicated` -> `preview_generated` -> `face_indexing` -> `ready`  
Error transitions from any active stage: -> `retry_wait` -> `failed`

- **Guest indexing rule:** Only rows with `processing_status = 'ready'` are visible in guest search, gallery, thumbnails, and downloads.

### 3.3 Function Types, Banner Templates & Guest Page Studio
- `function_type` presets:
  `"Wedding reception"` | `"Wedding"` | `"Engagement"` | `"Mehendi"` | `"Sangeet"` | `"Birthday"` | `"Anniversary"` | `"Baby shower"` | `"Corporate event"` | `"Conference"` | `"Festival"` | `"Other"` (custom strings up to 80 chars also accepted).
- `banner_config_json.template` (default `"royal_purple_gold"`):
  `"royal_purple_gold"` | `"wisteria"` | `"olive"` | `"midnight"` | `"rose"` | `"ivory"` | `"modern"` | `"temple"`
- `banner_config_json.font_style`:
  `"script"` | `"editorial"` | `"modern"` | `"classic"`
- `banner_config_json.paper_size` (optional, default `"A3"`):
  `"A3"` | `"A2"` | `"A1"` | `"tabletop"` | `"portrait_2x3"`
- `guest_page_config_json`:
  - `background_preset`: `"royal_purple_gold"` | `"ivory_editorial"` | `"midnight_velvet"` | `"rose_atelier"` | `"olive_botanical"` | `"wisteria_bloom"` | `"temple_arch"` | `"modern_frame"`
  - `custom_background_url`: optional URL/asset path (`string | null`)
  - `text_order`: `"names_first"` | `"event_first"` | `"welcome_first"` | `"scan_first"`
  - `welcome_heading`: string
  - `welcome_body`: string
  - `cta_label`: string (default `"Find my photos"`)
  - `notice_enabled`: boolean (default `true`; remains active on published guest page until host disables or edits it)
  - `notice_mode`: `"auto"` | `"manual"`
  - `notice_manual_text`: string
- **`EffectiveGuestNoticeDTO` Derivation Rules (`effective_notice`):**
  - If `notice_enabled = false`: `{ enabled: false, text: null, tone: "info", source: notice_mode }`.
  - If `notice_mode = "manual"`: returns `{ enabled: Boolean(text.trim()), text: text.trim() || null, tone: "info", source: "manual" }`.
  - If `notice_mode = "auto"`:
    - When `pending_media_count > 0` (any batch/asset still uploading, verifying, generating preview, face indexing, or waiting retry): `{ enabled: true, text: "...", tone: "processing", source: "auto" }`. **NEVER** report ready while `pending_media_count > 0`!
    - When `ready_media_count > 0 && pending_media_count === 0`: `{ enabled: true, text: "Your gallery is ready — find your photos below.", tone: "ready", source: "auto" }`.
    - When `ready_media_count === 0 && pending_media_count === 0`: `{ enabled: true, text: "Photos are being prepared — check back shortly.", tone: "info", source: "auto" }`.

---

## 4. Canonical Error & Pagination Conventions

### 4.1 Error Envelope
All `4xx` / `5xx` JSON responses MUST conform to:
```json
{
  "error": {
    "code": "SEARCH_TOKEN_REQUIRED",
    "message": "Face search is required to access photos for this event.",
    "details": {}
  }
}
```

### 4.2 Canonical Error Codes
| HTTP | `error.code` | When used |
|---:|---|---|
| 400 | `VALIDATION_ERROR` | Invalid request fields, malformed UUID/JSON, invalid 4-digit PIN format |
| 400 | `CONSENT_REQUIRED` | Guest attempted `face-search` without `consent_given: true` |
| 400 | `UNSUPPORTED_MEDIA_TYPE` | File MIME/magic bytes not in `image/jpeg`, `image/png`, `video/mp4` |
| 400 | `CHECKSUM_MISMATCH` | Chunked upload SHA-256 verification failed on `complete` |
| 401 | `UNAUTHORIZED` | Missing/expired/invalid host, admin, or photographer bearer token |
| 401 | `PIN_REQUIRED` | Event is PIN-protected and `X-Pin-Token` / `pin_token` is missing or expired |
| 403 | `FORBIDDEN` | Authenticated actor lacks permission for target role or `event_id` |
| 403 | `PIN_INVALID` | Incorrect 4-digit PIN or invalid `pin_token` |
| 403 | `EVENT_LINK_DISABLED` | `public_link_enabled = false` or `publish_state = 'deactivated'` |
| 403 | `FACE_SEARCH_DISABLED` | `face_search_enabled = false` |
| 403 | `CROSS_EVENT_ARCHIVE_DISABLED` | `cross_event_archive_enabled = false` on target event |
| 403 | `ARCHIVE_OPT_IN_REQUIRED` | Guest requested archive search without `archive_opt_in: true` |
| 403 | `SEARCH_TOKEN_REQUIRED` | `gallery_browse_enabled = false` and no valid `search_token` supplied |
| 403 | `INVALID_SEARCH_SESSION` | `search_token` missing, expired, deleted, or belongs to another event |
| 403 | `MEDIA_ACCESS_DENIED` | Requested `media_id` is not in `search_session.matched_media_ids_json` or belongs to another event |
| 403 | `INVITE_REVOKED_OR_EXPIRED` | Photographer token was revoked or past `expires_at` |
| 404 | `EVENT_NOT_FOUND` | Unknown or deleted `event_id` / `slug` |
| 404 | `MEDIA_NOT_FOUND` | `media_id` not found in `event_id` or not `ready` |
| 404 | `RESOURCE_NOT_FOUND` | Invite, batch, or upload session not found |
| 409 | `CONFLICT` | Duplicate email on register or invalid state transition |
| 410 | `EVENT_EXPIRED` | Event status is `archived` or `expired` |
| 413 | `PAYLOAD_TOO_LARGE` | File exceeds max limit or host storage quota exceeded (`QUOTA_EXCEEDED` in details) |
| 422 | `NO_FACE_DETECTED` | Guest selfie contains 0 detectable faces |
| 422 | `MULTIPLE_FACES_DETECTED` | Guest selfie contains >1 face |
| 422 | `LOW_QUALITY_SELFIE` | Guest selfie fails blur/lighting/size quality threshold |
| 429 | `RATE_LIMITED` | Too many requests (PIN attempts, face searches, uploads) |
| 503 | `STORAGE_PROVIDER_NOT_CONFIGURED` | Google OAuth or R2 env credentials missing in local dev |

---

## 5. Face Matching & Threshold Calibration Specification

- **Detector:** OpenCV `FaceDetectorYN` (`face_detection_yunet_2023mar.onnx`), input score threshold `0.60`, NMS `0.30`.
- **Embedder:** OpenCV `FaceRecognizerSF` (`face_recognition_sface_2021dec.onnx`), aligned crop `112x112`, L2-normalized **128-d `float32`** vector.
- **Similarity Metric:** Cosine similarity (`dot(q, d)` for L2-normalized vectors, range `[-1.0, 1.0]`; in pgvector `1.0 - (embedding <=> query_embedding)`).
- **Calibrated Thresholds (configurable via env, persisted per `search_sessions`):**
  - `strict` (default): `cosine_similarity >= 0.42`, candidate `det_score >= 0.65`, candidate `quality_score >= 0.35`.
  - `balanced`: `cosine_similarity >= 0.363` (OpenCV SFace reference cosine baseline), candidate `det_score >= 0.60`, candidate `quality_score >= 0.30`.
  - **Selfie Admission Gate:** single face only (`count === 1`), `query_det_score >= 0.70`, `query_quality_score >= 0.45`, min bbox dimension `>= 64px`.
- **Video Frame Sampling:** FFmpeg / OpenCV samples at `1 FPS` (configurable `CV_VIDEO_SAMPLE_FPS`, max `180` frames per clip by default) + scene keyframes. Every face occurrence stores `frame_timestamp_ms >= 0`. A video matches ONLY when a sampled frame clears the exact threshold; the response surfaces `matched_frames_ms` so the guest UI can jump to those timestamps.

---

## 6. Database Schemas

Production PostgreSQL + pgvector + Supabase RLS DDL lives in:
`snapsphere/backend/sql/postgres_pgvector.sql`

Local development SQLite (3.40+, `aiosqlite` + SQLAlchemy) uses the identical logical model with these exact type mappings:
- `UUID` -> `TEXT` (lowercase hyphenated UUIDv4 string)
- `TIMESTAMPTZ` -> `TEXT` (ISO-8601 UTC string `YYYY-MM-DDTHH:MM:SS.ffffffZ`)
- `DATE` -> `TEXT` (`YYYY-MM-DD`)
- `BOOLEAN` -> `INTEGER` (`0` / `1`)
- `JSONB` -> `TEXT` (serialized JSON string; column suffix `_json` preserved identically across API/DB where used)
- `vector(128)` -> `embedding_blob BLOB NOT NULL` (512 bytes packed little-endian IEEE-754 `float32[128]`) + `embedding_dim INTEGER NOT NULL DEFAULT 128`

### Canonical SQLite Local Dev DDL (Reference for Backend Agent)

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'host' CHECK (role IN ('host', 'photographer', 'admin')),
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  google_drive_connected INTEGER NOT NULL DEFAULT 0 CHECK (google_drive_connected IN (0, 1)),
  google_drive_email TEXT,
  google_drive_refresh_token_enc TEXT,
  google_drive_token_expires_at TEXT,
  storage_quota_bytes INTEGER NOT NULL DEFAULT 10737418240,
  storage_used_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  function_type TEXT NOT NULL,
  custom_function_label TEXT,
  host_name TEXT NOT NULL,
  event_date TEXT,
  venue TEXT,
  welcome_line TEXT,
  status TEXT NOT NULL DEFAULT 'qr_ready' CHECK (
    status IN ('draft', 'qr_ready', 'awaiting_upload', 'uploading', 'processing', 'ready', 'archived', 'expired')
  ),
  event_state TEXT NOT NULL DEFAULT 'live' CHECK (
    event_state IN ('upcoming', 'live', 'completed', 'archived')
  ),
  publish_state TEXT NOT NULL DEFAULT 'published' CHECK (
    publish_state IN ('draft', 'published', 'deactivated')
  ),
  cross_event_archive_enabled INTEGER NOT NULL DEFAULT 0 CHECK (cross_event_archive_enabled IN (0, 1)),
  banner_config_json TEXT NOT NULL,
  guest_page_config_json TEXT NOT NULL DEFAULT '{"background_preset":"royal_purple_gold","custom_background_url":null,"text_order":"names_first","welcome_heading":"Find your moments","welcome_body":"Take a quick selfie with explicit consent to see every photo and video you appear in.","cta_label":"Find my photos","notice_enabled":true,"notice_mode":"auto","notice_manual_text":""}',
  public_link_enabled INTEGER NOT NULL DEFAULT 1 CHECK (public_link_enabled IN (0, 1)),
  face_search_enabled INTEGER NOT NULL DEFAULT 1 CHECK (face_search_enabled IN (0, 1)),
  gallery_browse_enabled INTEGER NOT NULL DEFAULT 0 CHECK (gallery_browse_enabled IN (0, 1)),
  strict_face_isolation INTEGER NOT NULL DEFAULT 1 CHECK (strict_face_isolation IN (0, 1)),
  pin_hash TEXT,
  storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'r2', 'google_drive')),
  drive_folder_id TEXT,
  drive_folder_name TEXT,
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 3650),
  expires_at TEXT,
  qr_version INTEGER NOT NULL DEFAULT 1,
  qr_rotated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_events_owner ON events(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_events_slug ON events(slug);
CREATE INDEX IF NOT EXISTS idx_events_archive_published ON events(owner_user_id, publish_state, cross_event_archive_enabled);

CREATE TABLE IF NOT EXISTS event_members (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('host', 'photographer')),
  photographer_name TEXT,
  photographer_email TEXT,
  invite_token_hash TEXT UNIQUE,
  invite_token_hint TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked', 'expired')),
  invited_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT,
  accepted_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_event_members_event ON event_members(event_id);
CREATE INDEX IF NOT EXISTS idx_event_members_token_hash ON event_members(invite_token_hash);

CREATE TABLE IF NOT EXISTS upload_batches (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  event_member_id TEXT REFERENCES event_members(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'web_uppy' CHECK (source_type IN ('web_uppy', 'folder_watcher', 'direct_api')),
  source_path_hint TEXT,
  status TEXT NOT NULL DEFAULT 'created' CHECK (
    status IN ('created', 'uploading', 'processing', 'completed', 'partial_failure', 'failed', 'paused')
  ),
  total_files INTEGER NOT NULL DEFAULT 0,
  uploaded_files INTEGER NOT NULL DEFAULT 0,
  verified_files INTEGER NOT NULL DEFAULT 0,
  indexed_files INTEGER NOT NULL DEFAULT 0,
  duplicate_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_upload_batches_event ON upload_batches(event_id);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  batch_id TEXT REFERENCES upload_batches(id) ON DELETE SET NULL,
  uploaded_by_member_id TEXT REFERENCES event_members(id) ON DELETE SET NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  sha256_checksum TEXT NOT NULL,
  storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'r2', 'google_drive')),
  original_storage_key TEXT NOT NULL,
  thumbnail_storage_key TEXT,
  preview_storage_key TEXT,
  drive_file_id TEXT,
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  captured_at TEXT,
  exif_json TEXT,
  upload_id TEXT,
  uploaded_chunks INTEGER NOT NULL DEFAULT 0,
  total_chunks INTEGER NOT NULL DEFAULT 0,
  processing_status TEXT NOT NULL DEFAULT 'created' CHECK (
    processing_status IN (
      'created', 'uploading', 'uploaded', 'verified', 'deduplicated',
      'preview_generated', 'face_indexing', 'ready', 'retry_wait', 'failed'
    )
  ),
  processing_error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  face_count INTEGER NOT NULL DEFAULT 0,
  indexed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, event_id),
  UNIQUE (event_id, sha256_checksum)
);

CREATE INDEX IF NOT EXISTS idx_media_assets_event_status ON media_assets(event_id, processing_status);
CREATE INDEX IF NOT EXISTS idx_media_assets_batch ON media_assets(batch_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_upload_id ON media_assets(upload_id);

CREATE TABLE IF NOT EXISTS face_occurrences (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  face_index INTEGER NOT NULL DEFAULT 0,
  embedding_blob BLOB NOT NULL,
  embedding_dim INTEGER NOT NULL DEFAULT 128,
  bbox_json TEXT NOT NULL,
  det_score REAL NOT NULL CHECK (det_score >= 0.0 AND det_score <= 1.0),
  quality_score REAL NOT NULL CHECK (quality_score >= 0.0 AND quality_score <= 1.0),
  frame_timestamp_ms INTEGER NOT NULL DEFAULT 0 CHECK (frame_timestamp_ms >= 0),
  model_version TEXT NOT NULL DEFAULT 'yunet_2023mar+sface_2021dec',
  preprocessing_version TEXT NOT NULL DEFAULT 'v1_align_112',
  created_at TEXT NOT NULL,
  FOREIGN KEY (media_id, event_id) REFERENCES media_assets(id, event_id) ON DELETE CASCADE,
  UNIQUE (event_id, media_id, frame_timestamp_ms, face_index, model_version)
);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_event_media ON face_occurrences(event_id, media_id);

CREATE TABLE IF NOT EXISTS search_sessions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  search_token_hash TEXT NOT NULL UNIQUE,
  consent_given INTEGER NOT NULL CHECK (consent_given = 1),
  consent_timestamp TEXT NOT NULL,
  consent_version TEXT NOT NULL DEFAULT 'v1',
  precision_mode TEXT NOT NULL DEFAULT 'strict' CHECK (precision_mode IN ('strict', 'balanced')),
  similarity_threshold_used REAL NOT NULL,
  query_det_score REAL,
  query_quality_score REAL,
  model_version TEXT NOT NULL DEFAULT 'yunet_2023mar+sface_2021dec',
  matched_media_ids_json TEXT NOT NULL DEFAULT '[]',
  scores_json TEXT NOT NULL DEFAULT '{}',
  match_count INTEGER NOT NULL DEFAULT 0,
  client_ip_hash TEXT,
  expires_at TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_search_sessions_event ON search_sessions(event_id);
CREATE INDEX IF NOT EXISTS idx_search_sessions_expires ON search_sessions(expires_at);

CREATE TABLE IF NOT EXISTS downloads (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  search_session_id TEXT REFERENCES search_sessions(id) ON DELETE SET NULL,
  download_type TEXT NOT NULL CHECK (download_type IN ('single_original', 'zip_bundle')),
  media_ids_json TEXT NOT NULL,
  asset_count INTEGER NOT NULL,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'streaming', 'completed', 'expired', 'failed')),
  bundle_storage_key TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_downloads_event ON downloads(event_id);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('host', 'photographer', 'guest', 'admin', 'system')),
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_event_created ON activity_logs(event_id, created_at DESC);
```

---

## 7. Shared Object Schemas (`snake_case`)

### `UserDTO`
```json
{
  "id": "uuid",
  "email": "host@example.com",
  "full_name": "Studio Host",
  "role": "host",
  "is_demo": false,
  "google_drive_connected": false,
  "google_drive_email": null,
  "storage_quota_bytes": 10737418240,
  "storage_used_bytes": 124891200,
  "created_at": "2026-12-27T19:00:00Z"
}
```

### `BannerConfig` (`banner_config_json`)
```json
{
  "template": "royal_purple_gold",
  "palette": {
    "background": "#241238",
    "primary": "#513078",
    "accent": "#C8A45D",
    "text": "#F8F5EF",
    "border": "#C8A45D"
  },
  "instruction": "Scan here, get your photos",
  "tagline": "Capture · Cherish · Relive",
  "event_label": "Wedding Reception",
  "font_style": "script",
  "show_short_url": true,
  "kicker": "A celebration of love",
  "footer_subline": "Your moments, gathered in one place",
  "paper_size": "A3"
}
```

### `GuestPageConfig` (`guest_page_config_json`)
```json
{
  "background_preset": "royal_purple_gold",
  "custom_background_url": null,
  "text_order": "names_first",
  "welcome_heading": "Find your moments",
  "welcome_body": "Take a quick selfie with explicit consent to see every photo and video you appear in.",
  "cta_label": "Find my photos",
  "notice_enabled": true,
  "notice_mode": "auto",
  "notice_manual_text": ""
}
```

### `EventSummaryDTO` / `EventDetailDTO`
```json
{
  "id": "uuid",
  "owner_user_id": "uuid",
  "slug": "a8f2c91b4e7d",
  "title": "Bhargav & Divya",
  "function_type": "Wedding reception",
  "custom_function_label": null,
  "host_name": "The Host Family",
  "event_date": "2027-02-14",
  "venue": "Grand Pavilion, Hyderabad",
  "welcome_line": "A day to remember, moments to keep.",
  "status": "ready",
  "event_state": "live",
  "publish_state": "published",
  "cross_event_archive_enabled": false,
  "banner_config_json": {},
  "guest_page_config_json": {},
  "public_link_enabled": true,
  "face_search_enabled": true,
  "gallery_browse_enabled": false,
  "strict_face_isolation": true,
  "pin_required": false,
  "storage_provider": "local",
  "drive_folder_id": null,
  "drive_folder_name": null,
  "retention_days": 30,
  "expires_at": "2027-03-16T19:00:00Z",
  "qr_version": 1,
  "qr_rotated_at": null,
  "guest_url": "http://localhost:5173/e/a8f2c91b4e7d",
  "stats": {
    "total_assets": 24,
    "ready_photos": 22,
    "ready_videos": 2,
    "processing_assets": 0,
    "failed_assets": 0,
    "faces_indexed": 74,
    "search_sessions_count": 12,
    "downloads_count": 8,
    "storage_used_bytes": 124891200
  },
  "created_at": "2026-12-27T19:00:00Z",
  "updated_at": "2026-12-27T19:15:00Z"
}
```
> **Note:** `EventDetailDTO` adds `qr_svg: string` (standalone SVG QR with H-level error correction and quiet zone). `pin_hash` is NEVER exposed.

### `MediaAssetDTO` (Host / Photographer View)
```json
{
  "id": "uuid",
  "event_id": "uuid",
  "batch_id": "uuid",
  "media_type": "photo",
  "original_filename": "DSC_4821.JPG",
  "mime_type": "image/jpeg",
  "file_size_bytes": 8421050,
  "sha256_checksum": "e3b0c44298fc...",
  "storage_provider": "local",
  "drive_file_id": null,
  "width": 4000,
  "height": 2667,
  "duration_ms": null,
  "captured_at": "2027-02-14T18:42:10Z",
  "processing_status": "ready",
  "processing_error": null,
  "retry_count": 0,
  "face_count": 3,
  "indexed_at": "2027-02-14T19:05:00Z",
  "created_at": "2027-02-14T19:04:00Z",
  "updated_at": "2027-02-14T19:05:00Z"
}
```

### `GuestMediaItemDTO` (Guest View — Sanitized)
```json
{
  "id": "uuid",
  "event_id": "uuid",
  "media_type": "photo",
  "original_filename": "DSC_4821.JPG",
  "mime_type": "image/jpeg",
  "file_size_bytes": 8421050,
  "width": 4000,
  "height": 2667,
  "duration_ms": null,
  "captured_at": "2027-02-14T18:42:10Z",
  "similarity_score": 0.614,
  "matched_frames_ms": [],
  "thumbnail_url": "/api/guest/e/a8f2c91b4e7d/media/<media_id>/thumbnail?search_token=...",
  "download_url": "/api/guest/e/a8f2c91b4e7d/media/<media_id>/download?search_token=..."
}
```
> **Sanitization rule:** `GuestMediaItemDTO` NEVER includes `original_storage_key`, `drive_file_id`, `sha256_checksum`, `exif_json` GPS fields, `face_occurrences` embeddings, or uploader user info.

---

## 8. Endpoint Contracts

### 8.1 Health & Auth

#### `GET /api/health`
- **Auth:** Public
- **200 OK:**
```json
{
  "status": "ok",
  "service": "snapsphere-api",
  "database": "sqlite",
  "cv_model_version": "yunet_2023mar+sface_2021dec",
  "timestamp": "2026-12-27T19:30:00Z"
}
```

#### `POST /api/auth/register`
- **Auth:** Public
- **Request:**
```json
{
  "email": "host@example.com",
  "password": "StrongPassword123!",
  "full_name": "Ananya Sharma"
}
```
- **201 Created:**
```json
{
  "access_token": "eyJ...",
  "token_type": "bearer",
  "expires_in": 86400,
  "user": { "...": "UserDTO" }
}
```
- **Errors:** `400 VALIDATION_ERROR`, `409 CONFLICT` (email already registered).

#### `POST /api/auth/login`
- **Auth:** Public
- **Request:** `{ "email": "host@example.com", "password": "StrongPassword123!" }`
- **200 OK:** `{ "access_token": "eyJ...", "token_type": "bearer", "expires_in": 86400, "user": { "...": "UserDTO" } }`
- **Errors:** `401 UNAUTHORIZED` (invalid email or password).

#### `POST /api/auth/demo-session`
- **Auth:** Public (creates/retrieves non-privileged demo host session with seeded fictional event data; never exposes real credentials).
- **Request (optional):** `{ "preset": "bhargav-divya" }`
- **200 OK:** `{ "access_token": "eyJ...", "token_type": "bearer", "expires_in": 86400, "user": { "...": "UserDTO" }, "demo_event_id": "uuid", "demo_event_slug": "..." }`

#### `GET /api/auth/me`
- **Auth:** `host`, `admin`, or `photographer` Bearer JWT
- **200 OK:**
```json
{
  "user": { "...": "UserDTO | null (for token-only photographer)" },
  "role": "host",
  "scoped_event_id": null,
  "member_id": null
}
```

---

### 8.2 Events

#### `GET /api/events`
- **Auth:** `host` (returns owned events only), `photographer` (returns single assigned event only), `admin` (all).
- **Query Params:** `?status=ready&event_state=live&publish_state=published&limit=20&offset=0`
- **200 OK:**
```json
{
  "events": [ { "...": "EventSummaryDTO" } ],
  "total": 3,
  "limit": 20,
  "offset": 0
}
```

#### `POST /api/events`
- **Auth:** `host`, `admin`
- **Request:**
```json
{
  "title": "Bhargav & Divya",
  "function_type": "Wedding reception",
  "custom_function_label": null,
  "host_name": "The Host Family",
  "event_date": "2027-02-14",
  "venue": "Grand Pavilion, Hyderabad",
  "welcome_line": "A day to remember, moments to keep.",
  "event_state": "live",
  "publish_state": "published",
  "cross_event_archive_enabled": false,
  "banner_config_json": {
    "template": "royal_purple_gold",
    "palette": { "background": "#241238", "primary": "#513078", "accent": "#C8A45D", "text": "#F8F5EF", "border": "#C8A45D" },
    "instruction": "Scan here, get your photos",
    "tagline": "Capture · Cherish · Relive",
    "event_label": "Wedding Reception",
    "font_style": "script",
    "show_short_url": true
  },
  "guest_page_config_json": {
    "background_preset": "royal_purple_gold",
    "custom_background_url": null,
    "text_order": "names_first",
    "welcome_heading": "Find your moments",
    "welcome_body": "Take a quick selfie with explicit consent to see every photo and video you appear in.",
    "cta_label": "Find my photos",
    "notice_enabled": true,
    "notice_mode": "auto",
    "notice_manual_text": ""
  },
  "public_link_enabled": true,
  "face_search_enabled": true,
  "gallery_browse_enabled": false,
  "strict_face_isolation": true,
  "pin": "4821",
  "storage_provider": "local",
  "retention_days": 30
}
```
> `pin` is optional (`^\d{4}$` if provided, hashed server-side to `pin_hash`). `strict_face_isolation` defaults to `true`. `gallery_browse_enabled` defaults to `false`. `event_state` defaults to `'live'`, `publish_state` defaults to `'published'`, `cross_event_archive_enabled` defaults to `false`.
- **201 Created:** `{ "event": { "...": "EventDetailDTO" } }`

#### `GET /api/events/{event_id}`
- **Auth:** `host` (owner), `photographer` (assigned active member), `admin`
- **200 OK:** `{ "event": { "...": "EventDetailDTO" } }`
- **Errors:** `403 FORBIDDEN`, `404 EVENT_NOT_FOUND`

#### `PATCH /api/events/{event_id}`
- **Auth:** `host` (owner), `admin`
- **Request:** Partial update of `title`, `function_type`, `custom_function_label`, `host_name`, `event_date`, `venue`, `welcome_line`, `status`, `event_state`, `publish_state`, `cross_event_archive_enabled`, `banner_config_json`, `guest_page_config_json`, `public_link_enabled`, `face_search_enabled`, `gallery_browse_enabled`, `strict_face_isolation`, `pin` (4 digits to set/update, `""` to clear), `storage_provider`, `drive_folder_id`, `retention_days`.
- **200 OK:** `{ "event": { "...": "EventDetailDTO" } }`

#### `POST /api/events/{event_id}/publish`
- **Auth:** `host` (owner), `admin`
- **Behavior:** Sets `publish_state = 'published'` and `public_link_enabled = true` (transitions `status` from `'draft'` to `'ready'` if ready media exists, else `'qr_ready'`). Passing `event_date` or `event_state = 'archived'` remains valid and published. Logs `event.published`.
- **200 OK:** `{ "event": { "...": "EventDetailDTO" } }`

#### `POST /api/events/{event_id}/deactivate`
- **Auth:** `host` (owner), `admin`
- **Behavior:** Sets `publish_state = 'deactivated'` and `public_link_enabled = false`. Guest QR routes immediately return `403 EVENT_LINK_DISABLED`. Logs `event.deactivated`.
- **200 OK:** `{ "event": { "...": "EventDetailDTO" } }`

#### `GET /api/events/{event_id}/import-report`
- **Auth:** `host` (owner), `photographer` (assigned active member), `admin`
- **Query Params:** `?format=json|csv` (default `json`)
- **200 OK (`format=json`):**
```json
{
  "event_id": "uuid",
  "title": "Bhargav & Divya",
  "event_state": "archived",
  "publish_state": "published",
  "qr_url": "http://localhost:5173/e/a8f2c91b4e7d",
  "total_batches": 2,
  "total_files_attempted": 150,
  "accepted_media": 142,
  "duplicates_skipped": 6,
  "failed_files": 2,
  "faces_indexed": 418,
  "storage_used_bytes": 982341120,
  "batches": [ { "...": "UploadBatchDTO" } ]
}
```
- **200 OK (`format=csv`):** `Content-Type: text/csv; charset=utf-8` with `Content-Disposition: attachment; filename="snapsphere-import-report-{slug}.csv"`.

#### `DELETE /api/events/{event_id}`
- **Auth:** `host` (owner), `admin`
- **Behavior:** Purges all `face_occurrences`, `search_sessions`, `media_assets` (and underlying local/R2 objects), `upload_batches`, `event_members`, and deletes/closes the event; logs `event.deleted` in `activity_logs`.
- **200 OK:**
```json
{
  "deleted": true,
  "event_id": "uuid",
  "purged_media_count": 24,
  "purged_faces_count": 74,
  "purged_search_sessions_count": 12
}
```

#### `POST /api/events/{event_id}/rotate-qr`
- **Auth:** `host` (owner), `admin`
- **Behavior:** Generates a new cryptographically random URL-safe `slug`, increments `qr_version`, sets `qr_rotated_at = NOW()`. Previous `slug` immediately returns `404 EVENT_NOT_FOUND`.
- **200 OK:**
```json
{
  "event_id": "uuid",
  "slug": "k9m4p2x7v1q8",
  "qr_version": 2,
  "qr_rotated_at": "2026-12-27T19:45:00Z",
  "guest_url": "http://localhost:5173/e/k9m4p2x7v1q8",
  "qr_svg": "<svg ...>...</svg>"
}
```

#### `GET /api/events/{event_id}/activity`
- **Auth:** `host` (owner), `admin`
- **Query Params:** `?limit=50&offset=0`
- **200 OK:**
```json
{
  "event_id": "uuid",
  "activities": [
    {
      "id": "uuid",
      "event_id": "uuid",
      "actor_role": "host",
      "action": "event.qr_rotated",
      "resource_type": "event",
      "resource_id": "uuid",
      "metadata_json": { "qr_version": 2 },
      "created_at": "2026-12-27T19:45:00Z"
    }
  ],
  "total": 1
}
```

#### `GET /api/events/{event_id}/banner/pdf`
- **Auth:** `host` (owner), `admin`
- **Query Params:** `?paper_size=A3` (`A3|A2|A1|tabletop|portrait_2x3`, optional override of `banner_config_json.paper_size`)
- **200 OK:**
  - `Content-Type: application/pdf`
  - `Content-Disposition: attachment; filename="snapsphere-banner-{slug}.pdf"`
  - Binary printable PDF rendering the selected `template` (`royal_purple_gold|wisteria|olive|midnight|rose|ivory|modern|temple`), `palette`, `instruction`, `tagline`, `event_label`, `font_style`, `show_short_url`, and high-contrast QR code with clean quiet zone.

---

### 8.3 Photographer Invites (Event-Scoped & Revocable)

#### `POST /api/events/{event_id}/invites`
- **Auth:** `host` (owner), `admin`
- **Request:**
```json
{
  "photographer_name": "Kiran Rao",
  "photographer_email": "kiran@studio.example",
  "expires_in_hours": 72
}
```
- **201 Created:**
```json
{
  "invite": {
    "id": "uuid",
    "event_id": "uuid",
    "role": "photographer",
    "photographer_name": "Kiran Rao",
    "photographer_email": "kiran@studio.example",
    "invite_token_hint": "9f2a",
    "status": "pending",
    "expires_at": "2026-12-30T19:30:00Z",
    "accepted_at": null,
    "last_used_at": null,
    "revoked_at": null,
    "created_at": "2026-12-27T19:30:00Z"
  },
  "invite_token": "ss_inv_...",
  "invite_url": "http://localhost:5173/photographer?token=ss_inv_..."
}
```
> **Important:** `invite_token` is returned ONLY in this `201` creation payload.

#### `GET /api/events/{event_id}/invites`
- **Auth:** `host` (owner), `admin`
- **200 OK:** `{ "invites": [ { "...": "EventMemberDTO" } ] }`

#### `DELETE /api/events/{event_id}/invites/{invite_id}`
- **Auth:** `host` (owner), `admin`
- **200 OK:** `{ "revoked": true, "invite_id": "uuid", "status": "revoked", "revoked_at": "2026-12-27T19:50:00Z" }`

#### `POST /api/photographer/verify-token`
- **Auth:** Public (token-based)
- **Request:** `{ "invite_token": "ss_inv_..." }`
- **200 OK:**
```json
{
  "access_token": "eyJ...",
  "token_type": "bearer",
  "expires_in": 43200,
  "role": "photographer",
  "event": { "...": "EventSummaryDTO" },
  "member": { "...": "EventMemberDTO" }
}
```
- **Errors:** `403 INVITE_REVOKED_OR_EXPIRED`, `404 RESOURCE_NOT_FOUND`.

---

### 8.4 Uploads & Media Processing

> **Scope rule:** All `/api/uploads/{event_id}/*` and `/api/events/{event_id}/processing*` endpoints accept `host` (owner of `event_id`), active `photographer` (whose scoped JWT `event_id === {event_id}` and `event_members.status === 'active'`), or `admin`. Any cross-event attempt returns `403 FORBIDDEN`.

#### `POST /api/uploads/{event_id}/batch`
- **Request:**
```json
{
  "label": "Stage camera 1 - evening",
  "source_type": "web_uppy",
  "source_path_hint": "DCIM/100CANON",
  "total_files": 42,
  "total_bytes": 384000000
}
```
- **201 Created:** `{ "batch": { "...": "UploadBatchDTO" } }`

#### `POST /api/uploads/{event_id}/init`
- **Request:**
```json
{
  "batch_id": "uuid",
  "original_filename": "DSC_4821.JPG",
  "mime_type": "image/jpeg",
  "file_size_bytes": 8421050,
  "sha256_checksum": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "total_chunks": 2,
  "chunk_size_bytes": 5242880
}
```
- **200 OK (Deduplicated — already indexed/uploaded in this event):**
```json
{
  "upload_required": false,
  "duplicate": true,
  "resumed": false,
  "upload_id": null,
  "media_id": "uuid",
  "received_chunks": [],
  "media": { "...": "MediaAssetDTO" }
}
```
- **201 Created (New or Resumed incomplete upload):**
```json
{
  "upload_required": true,
  "duplicate": false,
  "resumed": false,
  "upload_id": "upl_9a7c2...",
  "media_id": "uuid",
  "received_chunks": [],
  "media": { "...": "MediaAssetDTO" }
}
```
- **Errors:** `400 UNSUPPORTED_MEDIA_TYPE`, `413 PAYLOAD_TOO_LARGE` (file size or host quota exceeded).

#### `PUT /api/uploads/{event_id}/chunk/{upload_id}`
- **Query Params:** `?chunk_index=0` (0-indexed integer)
- **Body:** Either raw binary (`Content-Type: application/octet-stream`) OR `multipart/form-data` with field `chunk`.
- **200 OK:**
```json
{
  "upload_id": "upl_9a7c2...",
  "media_id": "uuid",
  "chunk_index": 0,
  "uploaded_chunks": 1,
  "total_chunks": 2,
  "bytes_received": 5242880
}
```

#### `POST /api/uploads/{event_id}/complete/{upload_id}`
- **Request (optional):** `{ "sha256_checksum": "e3b0c44..." }`
- **Behavior:** Concatenates chunks, verifies byte size & SHA-256 checksum & file magic bytes (`JPEG`, `PNG`, `MP4`), stores original file unchanged, updates status to `verified`, and enqueues background derivative + YuNet/SFace face-indexing job.
- **200 OK:** `{ "media": { "...": "MediaAssetDTO" } }`
- **Errors:** `400 CHECKSUM_MISMATCH`, `400 UNSUPPORTED_MEDIA_TYPE`.

#### `POST /api/uploads/{event_id}/direct`
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `file` (required binary: `.jpg`, `.jpeg`, `.png`, `.mp4`)
  - `batch_id` (optional UUID; auto-creates batch if omitted)
  - `label` (optional string if auto-creating batch)
  - `source_type` (optional `'web_uppy' | 'folder_watcher' | 'direct_api'`)
  - `sha256_checksum` (optional client-computed hex; verified server-side)
- **201 Created / 200 OK (if duplicate):**
```json
{
  "duplicate": false,
  "batch_id": "uuid",
  "media": { "...": "MediaAssetDTO" }
}
```

#### `GET /api/events/{event_id}/processing`
- **Query Params:** `?batch_id=<uuid>&status=<processing_status>&limit=50&offset=0`
- **200 OK:**
```json
{
  "event_id": "uuid",
  "counts": {
    "total": 42,
    "created": 0,
    "uploading": 1,
    "uploaded": 2,
    "verified": 1,
    "deduplicated": 0,
    "preview_generated": 2,
    "face_indexing": 3,
    "ready": 32,
    "retry_wait": 0,
    "failed": 1,
    "duplicates_skipped": 4,
    "faces_detected_total": 108
  },
  "batches": [ { "...": "UploadBatchDTO" } ],
  "assets": [ { "...": "MediaAssetDTO" } ]
}
```

#### `POST /api/events/{event_id}/processing/retry`
- **Request (optional):** `{ "media_ids": ["uuid"], "batch_id": "uuid" }` (omitting both retries all `failed` / `retry_wait` assets for `event_id`).
- **200 OK:** `{ "event_id": "uuid", "requeued_count": 1, "requeued_media_ids": ["uuid"] }`

---

### 8.5 Guest Experience (Strictly Event-Scoped & Face-Isolated)

#### `GET /api/guest/e/{slug}`
- **Auth:** Public (event slug in path; optional `X-Pin-Token` if already verified).
- **200 OK:**
```json
{
  "event": {
    "id": "uuid",
    "slug": "a8f2c91b4e7d",
    "title": "Bhargav & Divya",
    "function_type": "Wedding reception",
    "custom_function_label": null,
    "host_name": "The Host Family",
    "event_date": "2027-02-14",
    "venue": "Grand Pavilion, Hyderabad",
    "welcome_line": "A day to remember, moments to keep.",
    "status": "ready",
    "event_state": "live",
    "publish_state": "published",
    "cross_event_archive_enabled": false,
    "banner_config_json": { "...": "BannerConfig" },
    "guest_page_config_json": { "...": "GuestPageConfig" },
    "face_search_enabled": true,
    "gallery_browse_enabled": false,
    "strict_face_isolation": true,
    "pin_required": false,
    "pin_verified": true
  },
  "processing_summary": {
    "ready_media_count": 24,
    "pending_media_count": 0,
    "photos_are_ready": true
  },
  "effective_notice": {
    "enabled": true,
    "text": "Your gallery is ready — find your photos below.",
    "tone": "ready",
    "source": "auto"
  }
}
```
> **PIN Gate:** When `pin_required = true` and `pin_verified = false`, `processing_summary` may hide media totals or return `pin_verified: false` until PIN is verified; all media/search endpoints require `X-Pin-Token`.
> **Event Date / Archive Invariant:** `event_date` passing or `event_state = 'archived'` NEVER returns `410` or blocks access; only `publish_state = 'deactivated'`, `public_link_enabled = false`, `status = 'expired'`, or `expires_at <= NOW()` blocks guest access.
- **Errors:** `403 EVENT_LINK_DISABLED`, `404 EVENT_NOT_FOUND`, `410 EVENT_EXPIRED`.

#### `POST /api/guest/e/{slug}/verify-pin`
- **Auth:** Public (`X-Pin-Token` returned for subsequent guest calls; rate-limited).
- **Request:** `{ "pin": "4821" }`
- **200 OK:**
```json
{
  "verified": true,
  "pin_token": "ss_pin_...",
  "expires_in": 43200
}
```
- **Errors:** `400 VALIDATION_ERROR` (not 4 digits), `403 PIN_INVALID`, `429 RATE_LIMITED`.

#### `POST /api/guest/e/{slug}/face-search`
- **Auth:** Public (requires `X-Pin-Token` if `pin_required = true`).
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `selfie` (required image binary `image/jpeg`, `image/png`, `image/webp`; max 10 MB; **never persisted**)
  - `consent_given` (required boolean `"true"`)
  - `precision_mode` (optional `"strict"` | `"balanced"`, default `"strict"`)
- **Behavior:**
  1. Validates event (`public_link_enabled`, `face_search_enabled`, active status, optional PIN).
  2. Validates `consent_given === true`.
  3. Reads `selfie` bytes in memory -> detects faces via YuNet -> enforces exactly 1 face (`0` -> `422 NO_FACE_DETECTED`, `>1` -> `422 MULTIPLE_FACES_DETECTED`) and selfie quality (`422 LOW_QUALITY_SELFIE`).
  4. Extracts 128-d L2-normalized SFace descriptor `q`, then immediately discards raw `selfie` bytes.
  5. Queries `face_occurrences` **strictly filtered by `event_id`** (`ma.processing_status = 'ready'`, `fo.model_version = active_model_version`, `cosine_similarity >= threshold`).
  6. Creates `search_sessions` row storing `matched_media_ids_json`, `scores_json`, `precision_mode`, `expires_at` (`NOW() + 24h`, capped at `event.expires_at`).
  7. Returns `search_token` and ONLY matched items (`[]` if 0 confident matches — never full gallery).
- **200 OK:**
```json
{
  "search_token": "ss_st_...",
  "session": {
    "id": "uuid",
    "event_id": "uuid",
    "precision_mode": "strict",
    "similarity_threshold_used": 0.42,
    "match_count": 2,
    "expires_at": "2026-12-28T19:30:00Z",
    "created_at": "2026-12-27T19:30:00Z"
  },
  "matches": [ { "...": "GuestMediaItemDTO" } ],
  "message": "Found 2 matching moments."
}
```

#### `POST /api/guest/e/{slug}/archive-face-search`
- **Auth:** Public (requires `X-Pin-Token` if origin event has `pin_required = true`).
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `selfie` (required image binary `image/jpeg`, `image/png`, `image/webp`; max 10 MB; **processed in memory and discarded immediately**)
  - `consent_given` (`"true"` required -> else `400 CONSENT_REQUIRED`)
  - `archive_opt_in` (`"true"` required -> else `403 ARCHIVE_OPT_IN_REQUIRED`)
  - `precision_mode` (optional `"strict"` | `"balanced"`, default `"strict"`)
- **Behavior:**
  1. Validates origin event has `cross_event_archive_enabled = true` (`403 CROSS_EVENT_ARCHIVE_DISABLED` otherwise), `face_search_enabled = true`, `publish_state <> 'deactivated'`, `public_link_enabled = true`, `status <> 'expired'`.
  2. Extracts single-face 128-d SFace descriptor in memory and immediately discards raw selfie bytes.
  3. Queries ONLY other events owned by the **same** `owner_user_id` where `cross_event_archive_enabled = true`, `publish_state = 'published'`, `public_link_enabled = true`, `face_search_enabled = true`, `status <> 'expired'`, `deleted_at IS NULL`, `(id = origin_event.id OR pin_hash IS NULL)`.
  4. Still strictly requires a detected face match above threshold in every returned asset; never mixes unrelated photos from any event.
  5. Creates an isolated `search_sessions` entry per matched event and returns results grouped by event with per-event `search_token`s.
- **200 OK:**
```json
{
  "groups": [
    {
      "event": { "...": "GuestEventInfoDTO" },
      "search_token": "ss_st_...",
      "matches": [ { "...": "GuestMediaItemDTO" } ]
    }
  ],
  "total_matches": 5,
  "message": "Found 5 matching moments across 2 published archive events."
}
```

#### `GET /api/guest/e/{slug}/gallery`
- **Auth:** Public + `X-Pin-Token` (if `pin_required`) + `X-Search-Token` / `?search_token=` (MANDATORY unless `gallery_browse_enabled = true` AND `browse = true` with no `search_token`).
- **Query Params:** `?search_token=...&media_type=all|photo|video&browse=false`
- **Strict Isolation Rule:**
  - If `search_token` is provided -> validate `(event_id, search_token)` and return **ONLY** media where `id IN matched_media_ids_json`.
  - If `search_token` is NOT provided and `gallery_browse_enabled = false` -> return `403 SEARCH_TOKEN_REQUIRED`.
  - If `search_token` is NOT provided and `gallery_browse_enabled = true` and `browse=true` -> return published (`ready`) media for `event_id` only (`similarity_score: null`).
- **200 OK:**
```json
{
  "event_id": "uuid",
  "mode": "face_matched",
  "total": 2,
  "photos_count": 1,
  "videos_count": 1,
  "items": [ { "...": "GuestMediaItemDTO" } ]
}
```

#### `GET /api/guest/e/{slug}/media/{media_id}/thumbnail`
- **Auth:** `X-Search-Token` / `?search_token=...` (plus `X-Pin-Token` / `?pin_token=...` if PIN enabled).
- **Strict Enforcement:**
  - If `gallery_browse_enabled = false` OR `search_token` is supplied: `media_id` MUST belong to `event_id`, have `processing_status = 'ready'`, AND be present in `session.matched_media_ids_json` (`403 MEDIA_ACCESS_DENIED` otherwise).
  - Never accepts `media_id` from another event (`404` / `403`).
- **200 OK:** Streams derived thumbnail/poster JPEG (`Cache-Control: private, max-age=300`).

#### `GET /api/guest/e/{slug}/media/{media_id}/download`
- **Auth:** `X-Search-Token` / `?search_token=...` (plus `X-Pin-Token` / `?pin_token=...` if PIN enabled).
- **Strict Enforcement:** Exact same `(event_id, search_token, matched_media_ids_json)` enforcement as `thumbnail`.
- **Behavior:** Streams unmodified original file (`image/jpeg`, `image/png`, or `video/mp4`) with `Content-Disposition: attachment; filename="<original_filename>"` and logs a `downloads` row (`download_type = 'single_original'`).

#### `POST /api/guest/e/{slug}/download-zip`
- **Auth:** `X-Search-Token` (or body `search_token`) + `X-Pin-Token` if PIN enabled.
- **Request:**
```json
{
  "search_token": "ss_st_...",
  "media_ids": ["uuid-1", "uuid-2"]
}
```
> If `media_ids` is omitted or empty when `search_token` is supplied, packages ALL `matched_media_ids_json` for that session (never non-matched assets). If `media_ids` contains ANY ID not in `matched_media_ids_json` (or from another event), reject the entire request with `403 MEDIA_ACCESS_DENIED`.
- **200 OK:**
  - `Content-Type: application/zip`
  - `Content-Disposition: attachment; filename="snapsphere-{slug}-photos.zip"`
  - Streams uncompressed/deflated ZIP of original files preserving original filenames (disambiguating collisions cleanly) and logs `downloads` (`download_type = 'zip_bundle'`).

#### `DELETE /api/guest/e/{slug}/search-session/{search_token}`
- **Auth:** `slug` + matching `search_token` (or `X-Pin-Token` if PIN enabled).
- **Behavior:** Marks `search_sessions.deleted_at = NOW()`, clears `matched_media_ids_json = '[]'`, `scores_json = '{}'`, logs `guest.session_deleted`. Subsequent requests with that `search_token` return `403 INVALID_SEARCH_SESSION`.
- **200 OK:** `{ "deleted": true, "event_id": "uuid", "deleted_at": "2026-12-27T20:00:00Z" }`

---

### 8.6 Storage & Backup

#### `GET /api/storage/overview`
- **Auth:** `host`, `admin`
- **200 OK:**
```json
{
  "storage_used_bytes": 124891200,
  "storage_quota_bytes": 10737418240,
  "usage_percent": 1.16,
  "quota_warning": false,
  "default_provider": "local",
  "google_drive_connected": false,
  "google_drive_email": null,
  "events": [
    {
      "event_id": "uuid",
      "title": "Bhargav & Divya",
      "storage_provider": "local",
      "drive_folder_id": null,
      "media_count": 24,
      "storage_used_bytes": 124891200,
      "last_backup_at": null
    }
  ]
}
```

#### `POST /api/storage/google-drive/auth-url`
- **Auth:** `host`
- **Request (optional):** `{ "redirect_uri": "http://localhost:5173/storage/drive-callback" }`
- **200 OK:**
```json
{
  "configured": true,
  "auth_url": "https://accounts.google.com/o/oauth2/v2/auth?...",
  "scopes": ["https://www.googleapis.com/auth/drive.file"],
  "state": "opaque_csrf_state"
}
```
> Uses narrow `https://www.googleapis.com/auth/drive.file` scope (visible event folders, NEVER `appDataFolder`). If `GOOGLE_CLIENT_ID` is not set in local dev, returns `503 STORAGE_PROVIDER_NOT_CONFIGURED` or `{ "configured": false, "auth_url": null, ... }` as configured; contract mandates `configured` field if 200 or `503 STORAGE_PROVIDER_NOT_CONFIGURED` with explicit remediation message. Let's standardize: return `503 STORAGE_PROVIDER_NOT_CONFIGURED` with `{ "error": { "code": "STORAGE_PROVIDER_NOT_CONFIGURED", "message": "Google Drive OAuth client credentials are not configured in server environment.", "details": { "required_env": ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] } } }`.

#### `POST /api/storage/google-drive/callback`
- **Auth:** `host`
- **Request:** `{ "code": "4/0A...", "state": "opaque_csrf_state", "redirect_uri": "..." }`
- **200 OK:**
```json
{
  "connected": true,
  "google_drive_email": "host@gmail.com",
  "scopes": ["https://www.googleapis.com/auth/drive.file"]
}
```

#### `POST /api/events/{event_id}/backup/sync`
- **Auth:** `host` (owner), `admin`
- **Request (optional):** `{ "target_provider": "google_drive" | "local", "drive_folder_name": "SnapSphere - Bhargav & Divya" }`
- **200 OK:**
```json
{
  "event_id": "uuid",
  "storage_provider": "google_drive",
  "drive_folder_id": "1AbCdEf...",
  "drive_folder_name": "SnapSphere - Bhargav & Divya",
  "synced_count": 24,
  "skipped_count": 0,
  "failed_count": 0,
  "synced_at": "2026-12-27T20:10:00Z"
}
```
- **Errors:** `503 STORAGE_PROVIDER_NOT_CONFIGURED` if `target_provider = 'google_drive'` and user Drive OAuth is not connected.

#### `GET /api/events/{event_id}/backup/manifest`
- **Auth:** `host` (owner), `admin`
- **200 OK:**
```json
{
  "manifest_version": "1.0",
  "exported_at": "2026-12-27T20:12:00Z",
  "event": { "...": "EventSummaryDTO" },
  "total_assets": 24,
  "total_bytes": 124891200,
  "assets": [
    {
      "media_id": "uuid",
      "original_filename": "DSC_4821.JPG",
      "media_type": "photo",
      "mime_type": "image/jpeg",
      "file_size_bytes": 8421050,
      "sha256_checksum": "e3b0c442...",
      "captured_at": "2027-02-14T18:42:10Z",
      "face_count": 3,
      "storage_provider": "local",
      "drive_file_id": null
    }
  ]
}
```
