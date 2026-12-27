# SnapSphere Threat Model & Privacy Controls

## 1. Trust Boundaries

| Boundary | Threat | Mitigation Implemented |
|---|---|---|
| **Public QR URL (`/e/{slug}`)** | Slug enumeration or unauthorized access | 12-char cryptographically random URL-safe `slug`, optional 4-digit PBKDF2-hashed PIN (`X-Pin-Token`), revocable via `POST /api/events/{id}/rotate-qr` and `POST /api/events/{id}/deactivate`. |
| **Guest Selfie & Biometric Index** | Wrong guest's photos leaked in search results ("false merge"), or stored selfies leaked | Raw selfie bytes processed strictly in memory and discarded immediately. `search_token` stored only as SHA-256 digest bound to `(event_id, matched_media_ids_json)`. When `gallery_browse_enabled=false`, non-matched or cross-event `media_id` calls return `403 MEDIA_ACCESS_DENIED`. |
| **Photographer Uploader** | Photographer accessing host settings, billing, Drive, or unrelated events | Invite tokens (`ss_inv_...`) hashed with SHA-256; exchanged for an `event_id`-scoped JWT re-validated on every request against `event_members.status` and `revoked_at IS NULL`. |
| **Media & Storage Layer** | Direct bucket exposure, GPS EXIF leaks, or corrupted/malicious files | Private storage directory (`backend/storage/`) / private R2 bucket; magic-byte validation (`JPEG`/`PNG`/`MP4`); GPS tags stripped on thumbnail generation; SHA-256 checksum verification and deduplication. |
| **Host Google Drive OAuth** | Over-broad Drive permissions or unshareable `appDataFolder` | Uses narrow `https://www.googleapis.com/auth/drive.file` scope targeting visible event folders only; returns `503 STORAGE_PROVIDER_NOT_CONFIGURED` unless server env OAuth credentials exist. |
| **Secrets & Credentials** | Accidental leak of JWT keys, R2 secrets, or OAuth tokens in frontend or Git | `.gitignore` blocks `.env`, `*.db`, `backend/storage/`, and `backend/data/`. Frontend never receives storage secrets, `pin_hash`, or biometric vectors. |

## 2. Biometric Deletion & Retention

- Guests can delete their active search session immediately via `DELETE /api/guest/e/{slug}/search-session/{search_token}`.
- Hosts can delete an entire event (`DELETE /api/events/{event_id}`), cascading across `face_occurrences`, `search_sessions`, `media_assets`, `upload_batches`, `event_members`, and stored media objects.
