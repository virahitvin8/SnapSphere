-- ============================================================================
-- SnapSphere Production Schema — PostgreSQL 15+ / pgvector / Supabase RLS
-- Canonical Version: 1.1.0
-- Security Invariant: Strict Event-Scoped & Guest Face-Isolated Media Access
-- Model Target: OpenCV YuNet (2023mar) + SFace (2021dec, 128-d float32 cosine)
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- ----------------------------------------------------------------------------
-- 1. Trigger & Session Context Helpers (Works in Supabase & FastAPI Postgres)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Reads actor UUID from FastAPI SET LOCAL app.current_user_id or Supabase JWT claims
CREATE OR REPLACE FUNCTION snapsphere_actor_user_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_raw TEXT;
  v_claims JSONB;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_user_id', true)), '');
  IF v_raw IS NOT NULL THEN
    RETURN v_raw::UUID;
  END IF;

  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claim.sub', true)), '');
  IF v_raw IS NOT NULL THEN
    RETURN v_raw::UUID;
  END IF;

  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claims', true)), '');
  IF v_raw IS NOT NULL THEN
    v_claims := v_raw::JSONB;
    IF NULLIF(v_claims ->> 'sub', '') IS NOT NULL THEN
      RETURN (v_claims ->> 'sub')::UUID;
    END IF;
  END IF;

  RETURN NULL;
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

-- Reads role ('host' | 'photographer' | 'guest' | 'admin' | 'worker')
CREATE OR REPLACE FUNCTION snapsphere_actor_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_raw TEXT;
  v_claims JSONB;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_role', true)), '');
  IF v_raw IS NOT NULL THEN
    RETURN v_raw;
  END IF;

  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claims', true)), '');
  IF v_raw IS NOT NULL THEN
    v_claims := v_raw::JSONB;
    IF NULLIF(v_claims ->> 'app_role', '') IS NOT NULL THEN
      RETURN v_claims ->> 'app_role';
    END IF;
    IF NULLIF(v_claims ->> 'role', '') IS NOT NULL THEN
      RETURN v_claims ->> 'role';
    END IF;
  END IF;

  RETURN 'anon';
END;
$$;

-- Reads scoped event_id for photographer or guest sessions
CREATE OR REPLACE FUNCTION snapsphere_actor_event_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_event_id', true)), '');
  IF v_raw IS NOT NULL THEN
    RETURN v_raw::UUID;
  END IF;
  RETURN NULL;
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

-- Reads scoped photographer event_members.id for invite-token sessions
CREATE OR REPLACE FUNCTION snapsphere_actor_member_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_member_id', true)), '');
  IF v_raw IS NOT NULL THEN
    RETURN v_raw::UUID;
  END IF;
  RETURN NULL;
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

-- Reads SHA-256 hash of guest search_token bound to the HTTP request
CREATE OR REPLACE FUNCTION snapsphere_search_token_hash()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(BTRIM(current_setting('app.search_token_hash', true)), '');
$$;

-- ----------------------------------------------------------------------------
-- 2. Canonical Domain Tables (9 Tables)
-- ----------------------------------------------------------------------------

-- 2.1 users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'host' CHECK (role IN ('host', 'photographer', 'admin')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  google_drive_connected BOOLEAN NOT NULL DEFAULT FALSE,
  google_drive_email TEXT,
  google_drive_refresh_token_enc TEXT,
  google_drive_token_expires_at TIMESTAMPTZ,
  storage_quota_bytes BIGINT NOT NULL DEFAULT 10737418240 CHECK (storage_quota_bytes >= 0),
  storage_used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (storage_used_bytes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2.2 events
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  function_type TEXT NOT NULL,
  custom_function_label TEXT,
  host_name TEXT NOT NULL,
  event_date DATE,
  venue TEXT,
  welcome_line TEXT,
  status TEXT NOT NULL DEFAULT 'qr_ready' CHECK (
    status IN (
      'draft',
      'qr_ready',
      'awaiting_upload',
      'uploading',
      'processing',
      'ready',
      'archived',
      'expired'
    )
  ),
  event_state TEXT NOT NULL DEFAULT 'live' CHECK (
    event_state IN ('upcoming', 'live', 'completed', 'archived')
  ),
  publish_state TEXT NOT NULL DEFAULT 'published' CHECK (
    publish_state IN ('draft', 'published', 'deactivated')
  ),
  cross_event_archive_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  banner_config_json JSONB NOT NULL DEFAULT '{
    "template": "royal_purple_gold",
    "palette": {"background": "#241238", "primary": "#513078", "accent": "#C8A45D", "text": "#F8F5EF", "border": "#C8A45D"},
    "instruction": "Scan here, get your photos",
    "tagline": "Capture · Cherish · Relive",
    "event_label": "Celebration",
    "font_style": "script",
    "show_short_url": true
  }'::jsonb,
  guest_page_config_json JSONB NOT NULL DEFAULT '{
    "background_preset": "royal_purple_gold",
    "custom_background_url": null,
    "text_order": "names_first",
    "welcome_heading": "Find your moments",
    "welcome_body": "Take a quick selfie with explicit consent to see every photo and video you appear in.",
    "cta_label": "Find my photos",
    "notice_enabled": true,
    "notice_mode": "auto",
    "notice_manual_text": ""
  }'::jsonb,
  public_link_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  face_search_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  gallery_browse_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  strict_face_isolation BOOLEAN NOT NULL DEFAULT TRUE,
  pin_hash TEXT CHECK (pin_hash IS NULL OR length(pin_hash) >= 32),
  storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'r2', 'google_drive')),
  drive_folder_id TEXT,
  drive_folder_name TEXT,
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 3650),
  expires_at TIMESTAMPTZ,
  qr_version INTEGER NOT NULL DEFAULT 1 CHECK (qr_version >= 1),
  qr_rotated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT chk_banner_template CHECK (
    (banner_config_json ->> 'template') IN (
      'royal_purple_gold', 'wisteria', 'olive', 'midnight', 'rose', 'ivory', 'modern', 'temple'
    )
  ),
  CONSTRAINT chk_guest_page_background CHECK (
    (guest_page_config_json ->> 'background_preset') IN (
      'royal_purple_gold',
      'ivory_editorial',
      'midnight_velvet',
      'rose_atelier',
      'olive_botanical',
      'wisteria_bloom',
      'temple_arch',
      'modern_frame'
    )
  ),
  CONSTRAINT chk_guest_page_text_order CHECK (
    (guest_page_config_json ->> 'text_order') IN (
      'names_first', 'event_first', 'welcome_first', 'scan_first'
    )
  ),
  CONSTRAINT chk_guest_page_notice_mode CHECK (
    (guest_page_config_json ->> 'notice_mode') IN ('auto', 'manual')
  )
);

CREATE INDEX IF NOT EXISTS idx_events_owner_user ON events (owner_user_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_slug_active ON events (slug) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_expires_at ON events (expires_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_archive_published
  ON events (owner_user_id, publish_state, cross_event_archive_enabled)
  WHERE deleted_at IS NULL;

CREATE TRIGGER trg_events_updated_at
  BEFORE UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2.3 event_members (host membership + revocable event-scoped photographer invites)
CREATE TABLE IF NOT EXISTS event_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('host', 'photographer')),
  photographer_name TEXT,
  photographer_email TEXT,
  invite_token_hash TEXT UNIQUE,
  invite_token_hint TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked', 'expired')),
  invited_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_members_event_status ON event_members (event_id, status);
CREATE INDEX IF NOT EXISTS idx_event_members_invite_hash ON event_members (invite_token_hash) WHERE invite_token_hash IS NOT NULL;

CREATE TRIGGER trg_event_members_updated_at
  BEFORE UPDATE ON event_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2.4 upload_batches
CREATE TABLE IF NOT EXISTS upload_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  uploaded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_member_id UUID REFERENCES event_members(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'web_uppy' CHECK (source_type IN ('web_uppy', 'folder_watcher', 'direct_api')),
  source_path_hint TEXT,
  status TEXT NOT NULL DEFAULT 'created' CHECK (
    status IN ('created', 'uploading', 'processing', 'completed', 'partial_failure', 'failed', 'paused')
  ),
  total_files INTEGER NOT NULL DEFAULT 0 CHECK (total_files >= 0),
  uploaded_files INTEGER NOT NULL DEFAULT 0 CHECK (uploaded_files >= 0),
  verified_files INTEGER NOT NULL DEFAULT 0 CHECK (verified_files >= 0),
  indexed_files INTEGER NOT NULL DEFAULT 0 CHECK (indexed_files >= 0),
  duplicate_files INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_files >= 0),
  failed_files INTEGER NOT NULL DEFAULT 0 CHECK (failed_files >= 0),
  total_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_upload_batches_event ON upload_batches (event_id, created_at DESC);

CREATE TRIGGER trg_upload_batches_updated_at
  BEFORE UPDATE ON upload_batches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2.5 media_assets
CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES upload_batches(id) ON DELETE SET NULL,
  uploaded_by_member_id UUID REFERENCES event_members(id) ON DELETE SET NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'video/mp4')),
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  sha256_checksum TEXT NOT NULL,
  storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'r2', 'google_drive')),
  original_storage_key TEXT NOT NULL,
  thumbnail_storage_key TEXT,
  preview_storage_key TEXT,
  drive_file_id TEXT,
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  captured_at TIMESTAMPTZ,
  exif_json JSONB,
  upload_id TEXT,
  uploaded_chunks INTEGER NOT NULL DEFAULT 0 CHECK (uploaded_chunks >= 0),
  total_chunks INTEGER NOT NULL DEFAULT 0 CHECK (total_chunks >= 0),
  processing_status TEXT NOT NULL DEFAULT 'created' CHECK (
    processing_status IN (
      'created',
      'uploading',
      'uploaded',
      'verified',
      'deduplicated',
      'preview_generated',
      'face_indexing',
      'ready',
      'retry_wait',
      'failed'
    )
  ),
  processing_error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  face_count INTEGER NOT NULL DEFAULT 0 CHECK (face_count >= 0),
  indexed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_media_assets_id_event UNIQUE (id, event_id),
  CONSTRAINT uq_media_assets_event_checksum UNIQUE (event_id, sha256_checksum)
);

CREATE INDEX IF NOT EXISTS idx_media_assets_event_status ON media_assets (event_id, processing_status);
CREATE INDEX IF NOT EXISTS idx_media_assets_batch ON media_assets (batch_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_upload_id ON media_assets (upload_id) WHERE upload_id IS NOT NULL;

CREATE TRIGGER trg_media_assets_updated_at
  BEFORE UPDATE ON media_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2.6 face_occurrences (128-d float32 SFace embedding + HNSW cosine index)
-- Composite FK (media_id, event_id) enforces hard event isolation at DB level.
CREATE TABLE IF NOT EXISTS face_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  media_id UUID NOT NULL,
  face_index INTEGER NOT NULL DEFAULT 0 CHECK (face_index >= 0),
  embedding vector(128) NOT NULL,
  bbox_json JSONB NOT NULL,
  det_score DOUBLE PRECISION NOT NULL CHECK (det_score >= 0.0 AND det_score <= 1.0),
  quality_score DOUBLE PRECISION NOT NULL CHECK (quality_score >= 0.0 AND quality_score <= 1.0),
  frame_timestamp_ms INTEGER NOT NULL DEFAULT 0 CHECK (frame_timestamp_ms >= 0),
  model_version TEXT NOT NULL DEFAULT 'yunet_2023mar+sface_2021dec',
  preprocessing_version TEXT NOT NULL DEFAULT 'v1_align_112',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_face_media_event
    FOREIGN KEY (media_id, event_id) REFERENCES media_assets(id, event_id) ON DELETE CASCADE,
  CONSTRAINT uq_face_occurrence_idempotent
    UNIQUE (event_id, media_id, frame_timestamp_ms, face_index, model_version)
);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_event_media
  ON face_occurrences (event_id, media_id);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_event_model
  ON face_occurrences (event_id, model_version);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_embedding_hnsw
  ON face_occurrences USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 2.7 search_sessions (ephemeral; NEVER stores raw selfie bytes)
CREATE TABLE IF NOT EXISTS search_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  search_token_hash TEXT NOT NULL UNIQUE,
  consent_given BOOLEAN NOT NULL CHECK (consent_given = TRUE),
  consent_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  consent_version TEXT NOT NULL DEFAULT 'v1',
  precision_mode TEXT NOT NULL DEFAULT 'strict' CHECK (precision_mode IN ('strict', 'balanced')),
  similarity_threshold_used DOUBLE PRECISION NOT NULL CHECK (similarity_threshold_used BETWEEN 0.0 AND 1.0),
  query_det_score DOUBLE PRECISION CHECK (query_det_score IS NULL OR (query_det_score >= 0.0 AND query_det_score <= 1.0)),
  query_quality_score DOUBLE PRECISION CHECK (query_quality_score IS NULL OR (query_quality_score >= 0.0 AND query_quality_score <= 1.0)),
  model_version TEXT NOT NULL DEFAULT 'yunet_2023mar+sface_2021dec',
  matched_media_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  scores_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  match_count INTEGER NOT NULL DEFAULT 0 CHECK (match_count >= 0),
  client_ip_hash TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_sessions_event ON search_sessions (event_id);
CREATE INDEX IF NOT EXISTS idx_search_sessions_expires ON search_sessions (expires_at) WHERE deleted_at IS NULL;

-- 2.8 downloads
CREATE TABLE IF NOT EXISTS downloads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  search_session_id UUID REFERENCES search_sessions(id) ON DELETE SET NULL,
  download_type TEXT NOT NULL CHECK (download_type IN ('single_original', 'zip_bundle')),
  media_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  asset_count INTEGER NOT NULL CHECK (asset_count > 0),
  total_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'streaming', 'completed', 'expired', 'failed')),
  bundle_storage_key TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_downloads_event_created ON downloads (event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_downloads_session ON downloads (search_session_id) WHERE search_session_id IS NOT NULL;

-- 2.9 activity_logs
CREATE TABLE IF NOT EXISTS activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES events(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('host', 'photographer', 'guest', 'admin', 'system')),
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_event_created ON activity_logs (event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_action ON activity_logs (action, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Event-Scoped Vector Similarity Search Function (Zero Cross-Event Leakage)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION match_event_faces(
  p_event_id UUID,
  p_query_embedding vector(128),
  p_similarity_threshold DOUBLE PRECISION DEFAULT 0.42,
  p_model_version TEXT DEFAULT 'yunet_2023mar+sface_2021dec',
  p_min_det_score DOUBLE PRECISION DEFAULT 0.65,
  p_min_quality_score DOUBLE PRECISION DEFAULT 0.35,
  p_limit INTEGER DEFAULT 500
)
RETURNS TABLE (
  media_id UUID,
  media_type TEXT,
  max_similarity DOUBLE PRECISION,
  matched_frames_ms INTEGER[],
  matched_face_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Raise HNSW search beam width for filtered event queries
  PERFORM set_config('hnsw.ef_search', '128', true);

  RETURN QUERY
  WITH candidate_faces AS (
    SELECT
      fo.media_id,
      ma.media_type,
      fo.frame_timestamp_ms,
      (1.0 - (fo.embedding <=> p_query_embedding))::DOUBLE PRECISION AS cosine_sim
    FROM face_occurrences fo
    INNER JOIN media_assets ma
      ON ma.id = fo.media_id
     AND ma.event_id = fo.event_id
    INNER JOIN events ev
      ON ev.id = fo.event_id
    WHERE fo.event_id = p_event_id
      AND ma.event_id = p_event_id
      AND ev.id = p_event_id
      AND ev.deleted_at IS NULL
      AND ev.public_link_enabled = TRUE
      AND ev.face_search_enabled = TRUE
      AND ev.publish_state <> 'deactivated'
      AND ev.status <> 'expired'
      AND (ev.expires_at IS NULL OR ev.expires_at > NOW())
      AND ma.processing_status = 'ready'
      AND fo.model_version = p_model_version
      AND fo.det_score >= p_min_det_score
      AND fo.quality_score >= p_min_quality_score
      AND (1.0 - (fo.embedding <=> p_query_embedding)) >= p_similarity_threshold
  )
  SELECT
    cf.media_id,
    MAX(cf.media_type) AS media_type,
    MAX(cf.cosine_sim) AS max_similarity,
    COALESCE(
      ARRAY_AGG(DISTINCT cf.frame_timestamp_ms ORDER BY cf.frame_timestamp_ms)
        FILTER (WHERE cf.media_type = 'video'),
      ARRAY[]::INTEGER[]
    ) AS matched_frames_ms,
    COUNT(*)::BIGINT AS matched_face_count
  FROM candidate_faces cf
  GROUP BY cf.media_id
  ORDER BY max_similarity DESC
  LIMIT GREATEST(1, LEAST(p_limit, 2000));
END;
$$;

-- Host-scoped opt-in cross-event memory archive face search.
-- Only searches events owned by the same host where cross_event_archive_enabled = TRUE
-- and publish_state = 'published' (excluding PIN-locked sibling events).
CREATE OR REPLACE FUNCTION match_host_archive_faces(
  p_origin_event_id UUID,
  p_query_embedding vector(128),
  p_similarity_threshold DOUBLE PRECISION DEFAULT 0.42,
  p_model_version TEXT DEFAULT 'yunet_2023mar+sface_2021dec',
  p_min_det_score DOUBLE PRECISION DEFAULT 0.65,
  p_min_quality_score DOUBLE PRECISION DEFAULT 0.35,
  p_limit INTEGER DEFAULT 1000
)
RETURNS TABLE (
  event_id UUID,
  media_id UUID,
  media_type TEXT,
  max_similarity DOUBLE PRECISION,
  matched_frames_ms INTEGER[],
  matched_face_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
BEGIN
  SELECT e.owner_user_id
  INTO v_owner_id
  FROM events e
  WHERE e.id = p_origin_event_id
    AND e.deleted_at IS NULL
    AND e.public_link_enabled = TRUE
    AND e.face_search_enabled = TRUE
    AND e.cross_event_archive_enabled = TRUE
    AND e.publish_state <> 'deactivated'
    AND e.status <> 'expired'
    AND (e.expires_at IS NULL OR e.expires_at > NOW());

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM set_config('hnsw.ef_search', '160', true);

  RETURN QUERY
  WITH candidate_faces AS (
    SELECT
      fo.event_id,
      fo.media_id,
      ma.media_type,
      fo.frame_timestamp_ms,
      (1.0 - (fo.embedding <=> p_query_embedding))::DOUBLE PRECISION AS cosine_sim
    FROM face_occurrences fo
    INNER JOIN media_assets ma
      ON ma.id = fo.media_id
     AND ma.event_id = fo.event_id
    INNER JOIN events ev
      ON ev.id = fo.event_id
    WHERE ev.owner_user_id = v_owner_id
      AND ev.deleted_at IS NULL
      AND ev.cross_event_archive_enabled = TRUE
      AND ev.publish_state = 'published'
      AND ev.public_link_enabled = TRUE
      AND ev.face_search_enabled = TRUE
      AND ev.status <> 'expired'
      AND (ev.expires_at IS NULL OR ev.expires_at > NOW())
      AND (ev.id = p_origin_event_id OR ev.pin_hash IS NULL)
      AND ma.processing_status = 'ready'
      AND fo.model_version = p_model_version
      AND fo.det_score >= p_min_det_score
      AND fo.quality_score >= p_min_quality_score
      AND (1.0 - (fo.embedding <=> p_query_embedding)) >= p_similarity_threshold
  )
  SELECT
    cf.event_id,
    cf.media_id,
    MAX(cf.media_type) AS media_type,
    MAX(cf.cosine_sim) AS max_similarity,
    COALESCE(
      ARRAY_AGG(DISTINCT cf.frame_timestamp_ms ORDER BY cf.frame_timestamp_ms)
        FILTER (WHERE cf.media_type = 'video'),
      ARRAY[]::INTEGER[]
    ) AS matched_frames_ms,
    COUNT(*)::BIGINT AS matched_face_count
  FROM candidate_faces cf
  GROUP BY cf.event_id, cf.media_id
  ORDER BY max_similarity DESC
  LIMIT GREATEST(1, LEAST(p_limit, 4000));
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Security-Definer RLS Predicates (Prevents Policy Recursion)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION snapsphere_is_event_owner(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM events e
    WHERE e.id = p_event_id
      AND e.owner_user_id = snapsphere_actor_user_id()
      AND e.deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION snapsphere_is_active_photographer(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM event_members em
    WHERE em.event_id = p_event_id
      AND em.role = 'photographer'
      AND em.status = 'active'
      AND em.revoked_at IS NULL
      AND (em.expires_at IS NULL OR em.expires_at > NOW())
      AND (
        em.id = snapsphere_actor_member_id()
        OR em.user_id = snapsphere_actor_user_id()
      )
      AND (
        snapsphere_actor_event_id() IS NULL
        OR snapsphere_actor_event_id() = p_event_id
      )
  );
$$;

CREATE OR REPLACE FUNCTION snapsphere_guest_media_allowed(p_event_id UUID, p_media_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token_hash TEXT;
  v_browse_enabled BOOLEAN;
  v_matched BOOLEAN;
BEGIN
  IF snapsphere_actor_event_id() IS DISTINCT FROM p_event_id THEN
    RETURN FALSE;
  END IF;

  SELECT e.gallery_browse_enabled
  INTO v_browse_enabled
  FROM events e
  WHERE e.id = p_event_id
    AND e.deleted_at IS NULL
    AND e.public_link_enabled = TRUE
    AND e.publish_state <> 'deactivated'
    AND e.status <> 'expired'
    AND (e.expires_at IS NULL OR e.expires_at > NOW());

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  v_token_hash := snapsphere_search_token_hash();

  -- If a search_token_hash is present, enforce STRICT match against matched_media_ids_json.
  IF v_token_hash IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM search_sessions ss
      WHERE ss.event_id = p_event_id
        AND ss.search_token_hash = v_token_hash
        AND ss.deleted_at IS NULL
        AND ss.expires_at > NOW()
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(ss.matched_media_ids_json) AS m(media_id_text)
          WHERE m.media_id_text = p_media_id::TEXT
        )
    ) INTO v_matched;

    RETURN COALESCE(v_matched, FALSE);
  END IF;

  -- Without a search_token_hash, deny unconditionally when gallery_browse_enabled is FALSE.
  IF v_browse_enabled = FALSE THEN
    RETURN FALSE;
  END IF;

  RETURN TRUE;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Enable Row Level Security & Policies on All 9 Tables
-- ----------------------------------------------------------------------------

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE upload_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE face_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_logs ENABLE ROW LEVEL SECURITY;

-- 5.1 users policies
CREATE POLICY users_self_select ON users
  FOR SELECT
  USING (id = snapsphere_actor_user_id() OR snapsphere_actor_role() = 'admin');

CREATE POLICY users_self_insert ON users
  FOR INSERT
  WITH CHECK (id = snapsphere_actor_user_id() OR snapsphere_actor_role() = 'admin');

CREATE POLICY users_self_update ON users
  FOR UPDATE
  USING (id = snapsphere_actor_user_id() OR snapsphere_actor_role() = 'admin')
  WITH CHECK (id = snapsphere_actor_user_id() OR snapsphere_actor_role() = 'admin');

-- 5.2 events policies
CREATE POLICY events_host_all ON events
  FOR ALL
  USING (owner_user_id = snapsphere_actor_user_id() OR snapsphere_actor_role() = 'admin')
  WITH CHECK (owner_user_id = snapsphere_actor_user_id() OR snapsphere_actor_role() = 'admin');

CREATE POLICY events_photographer_select ON events
  FOR SELECT
  USING (
    snapsphere_actor_role() = 'photographer'
    AND deleted_at IS NULL
    AND snapsphere_is_active_photographer(id)
  );

CREATE POLICY events_guest_select ON events
  FOR SELECT
  USING (
    snapsphere_actor_role() = 'guest'
    AND id = snapsphere_actor_event_id()
    AND deleted_at IS NULL
    AND public_link_enabled = TRUE
    AND publish_state <> 'deactivated'
    AND status <> 'expired'
    AND (expires_at IS NULL OR expires_at > NOW())
  );

-- 5.3 event_members policies
CREATE POLICY event_members_host_manage ON event_members
  FOR ALL
  USING (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin')
  WITH CHECK (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin');

CREATE POLICY event_members_photographer_self_select ON event_members
  FOR SELECT
  USING (
    snapsphere_actor_role() = 'photographer'
    AND event_id = snapsphere_actor_event_id()
    AND (id = snapsphere_actor_member_id() OR user_id = snapsphere_actor_user_id())
  );

-- 5.4 upload_batches policies
CREATE POLICY upload_batches_host_all ON upload_batches
  FOR ALL
  USING (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin')
  WITH CHECK (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin');

CREATE POLICY upload_batches_photographer_rw ON upload_batches
  FOR ALL
  USING (snapsphere_actor_role() = 'photographer' AND snapsphere_is_active_photographer(event_id))
  WITH CHECK (snapsphere_actor_role() = 'photographer' AND snapsphere_is_active_photographer(event_id));

-- 5.5 media_assets policies (strict event & guest face isolation)
CREATE POLICY media_assets_host_all ON media_assets
  FOR ALL
  USING (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin')
  WITH CHECK (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin');

CREATE POLICY media_assets_photographer_select ON media_assets
  FOR SELECT
  USING (snapsphere_actor_role() = 'photographer' AND snapsphere_is_active_photographer(event_id));

CREATE POLICY media_assets_photographer_insert ON media_assets
  FOR INSERT
  WITH CHECK (snapsphere_actor_role() = 'photographer' AND snapsphere_is_active_photographer(event_id));

CREATE POLICY media_assets_photographer_update ON media_assets
  FOR UPDATE
  USING (snapsphere_actor_role() = 'photographer' AND snapsphere_is_active_photographer(event_id))
  WITH CHECK (snapsphere_actor_role() = 'photographer' AND snapsphere_is_active_photographer(event_id));

CREATE POLICY media_assets_guest_select ON media_assets
  FOR SELECT
  USING (
    snapsphere_actor_role() = 'guest'
    AND processing_status = 'ready'
    AND snapsphere_guest_media_allowed(event_id, id)
  );

-- 5.6 face_occurrences policies (NEVER directly readable by guests or photographers)
CREATE POLICY face_occurrences_worker_admin_all ON face_occurrences
  FOR ALL
  USING (snapsphere_actor_role() IN ('admin', 'worker'))
  WITH CHECK (snapsphere_actor_role() IN ('admin', 'worker'));

CREATE POLICY face_occurrences_host_delete ON face_occurrences
  FOR DELETE
  USING (snapsphere_is_event_owner(event_id));

-- 5.7 search_sessions policies (guest isolated to own search_token_hash + event_id)
CREATE POLICY search_sessions_guest_select ON search_sessions
  FOR SELECT
  USING (
    snapsphere_actor_role() = 'guest'
    AND event_id = snapsphere_actor_event_id()
    AND search_token_hash = snapsphere_search_token_hash()
    AND deleted_at IS NULL
    AND expires_at > NOW()
  );

CREATE POLICY search_sessions_guest_delete ON search_sessions
  FOR UPDATE
  USING (
    snapsphere_actor_role() = 'guest'
    AND event_id = snapsphere_actor_event_id()
    AND search_token_hash = snapsphere_search_token_hash()
  )
  WITH CHECK (
    event_id = snapsphere_actor_event_id()
    AND search_token_hash = snapsphere_search_token_hash()
  );

CREATE POLICY search_sessions_host_admin_all ON search_sessions
  FOR ALL
  USING (
    snapsphere_is_event_owner(event_id)
    OR snapsphere_actor_role() IN ('admin', 'worker')
  )
  WITH CHECK (
    snapsphere_is_event_owner(event_id)
    OR snapsphere_actor_role() IN ('admin', 'worker')
  );

-- 5.8 downloads policies
CREATE POLICY downloads_host_admin_select ON downloads
  FOR SELECT
  USING (snapsphere_is_event_owner(event_id) OR snapsphere_actor_role() = 'admin');

CREATE POLICY downloads_guest_scoped ON downloads
  FOR ALL
  USING (
    snapsphere_actor_role() = 'guest'
    AND event_id = snapsphere_actor_event_id()
    AND (
      (
        search_session_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM search_sessions ss
          WHERE ss.id = downloads.search_session_id
            AND ss.event_id = snapsphere_actor_event_id()
            AND ss.search_token_hash = snapsphere_search_token_hash()
            AND ss.deleted_at IS NULL
        )
      )
      OR (
        search_session_id IS NULL
        AND snapsphere_search_token_hash() IS NULL
        AND EXISTS (
          SELECT 1
          FROM events e
          WHERE e.id = downloads.event_id
            AND e.gallery_browse_enabled = TRUE
            AND e.public_link_enabled = TRUE
            AND e.publish_state <> 'deactivated'
            AND e.status <> 'expired'
            AND (e.expires_at IS NULL OR e.expires_at > NOW())
            AND e.deleted_at IS NULL
        )
      )
    )
  )
  WITH CHECK (
    snapsphere_actor_role() = 'guest'
    AND event_id = snapsphere_actor_event_id()
    AND (
      (
        search_session_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM search_sessions ss
          WHERE ss.id = downloads.search_session_id
            AND ss.event_id = snapsphere_actor_event_id()
            AND ss.search_token_hash = snapsphere_search_token_hash()
            AND ss.deleted_at IS NULL
        )
      )
      OR (
        search_session_id IS NULL
        AND snapsphere_search_token_hash() IS NULL
        AND EXISTS (
          SELECT 1
          FROM events e
          WHERE e.id = downloads.event_id
            AND e.gallery_browse_enabled = TRUE
            AND e.public_link_enabled = TRUE
            AND e.publish_state <> 'deactivated'
            AND e.status <> 'expired'
            AND (e.expires_at IS NULL OR e.expires_at > NOW())
            AND e.deleted_at IS NULL
        )
      )
    )
  );

-- 5.9 activity_logs policies
CREATE POLICY activity_logs_host_select ON activity_logs
  FOR SELECT
  USING (
    (event_id IS NOT NULL AND snapsphere_is_event_owner(event_id))
    OR snapsphere_actor_role() = 'admin'
  );

CREATE POLICY activity_logs_insert_service ON activity_logs
  FOR INSERT
  WITH CHECK (
    snapsphere_actor_role() IN ('host', 'photographer', 'guest', 'admin', 'worker', 'system')
  );

COMMIT;
