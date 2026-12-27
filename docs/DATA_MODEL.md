# SnapSphere Data Model

Canonical DDL:
- Production PostgreSQL + pgvector + RLS: `backend/sql/postgres_pgvector.sql`
- Local SQLite development contract: `docs/API_CONTRACT.md` (Section 6)

## Domain Entities (9 Tables)

1. **`users`** — Registered hosts (`id`, `email`, `full_name`, `password_hash`, `role`, `is_demo`, `google_drive_connected`, `storage_quota_bytes`, `storage_used_bytes`).
2. **`events`** — Event & archive container (`slug`, `title`, `function_type`, `event_date`, `venue`, `status`, `event_state` [`upcoming|live|completed|archived`], `publish_state` [`draft|published|deactivated`], `banner_config_json`, `guest_page_config_json`, `public_link_enabled`, `face_search_enabled`, `gallery_browse_enabled`, `strict_face_isolation`, `cross_event_archive_enabled`, `pin_hash`, `storage_provider`, `drive_folder_id`, `retention_days`, `qr_version`).
3. **`event_members`** — Event-scoped revocable photographer invites (`invite_token_hash`, `status`, `expires_at`, `revoked_at`).
4. **`upload_batches`** — Camera card / USB import batches (`label`, `source_type`, `total_files`, `uploaded_files`, `indexed_files`, `duplicate_files`, `failed_files`).
5. **`media_assets`** — Original files & derived metadata (`media_type`, `original_filename`, `mime_type`, `file_size_bytes`, `sha256_checksum`, `processing_status`, `face_count`, `duration_ms`), unique on `(event_id, sha256_checksum)`.
6. **`face_occurrences`** — Detected faces (`event_id`, `media_id`, `bbox_json`, `det_score`, `quality_score`, `frame_timestamp_ms`, `embedding`, `model_version`), protected by composite FK `(media_id, event_id) -> media_assets(id, event_id)`.
7. **`search_sessions`** — Ephemeral guest search tokens (`search_token_hash`, `consent_given`, `precision_mode`, `similarity_threshold_used`, `matched_media_ids_json`, `scores_json`, `expires_at`, `deleted_at`). Raw selfie bytes are never stored.
8. **`downloads`** — Single-original and ZIP bundle download logs (`download_type`, `media_ids_json`, `asset_count`, `total_bytes`).
9. **`activity_logs`** — Host, photographer, guest, and backup audit stream.
