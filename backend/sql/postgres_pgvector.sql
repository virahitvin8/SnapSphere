-- ============================================================================
-- SnapSphere Production Schema — PostgreSQL 15+ / pgvector / Supabase RLS
-- Canonical Version: 1.2.0 (Hardened Security, extensions.vector, Storage)
-- Security Invariant: Strict Event-Scoped & Guest Face-Isolated Media Access
-- Model Target: OpenCV YuNet (2023mar) + SFace (2021dec, 128-d float32 cosine)
-- ============================================================================

-- Extensions (Supabase installs these into `extensions` schema)
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA extensions;

-- Dedicated non-exposed schema for privileged helpers & vector search RPCs
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO postgres, service_role;

-- Harden built-in empty-project trigger helper against direct RPC invocation if present
DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Trigger & Session Context Helpers (Works in FastAPI Postgres & Supabase)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Reads actor UUID from FastAPI SET LOCAL app.current_user_id or Supabase verified JWT sub claim
CREATE OR REPLACE FUNCTION public.snapsphere_actor_user_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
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
    IF NULLIF(BTRIM(v_claims ->> 'sub'), '') IS NOT NULL THEN
      RETURN (v_claims ->> 'sub')::UUID;
    END IF;
  END IF;

  RETURN NULL;
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

-- Reads role ONLY from trusted server session settings or signed app_metadata (NEVER user_metadata)
CREATE OR REPLACE FUNCTION public.snapsphere_actor_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_raw TEXT;
  v_claims JSONB;
  v_app_role TEXT;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_role', true)), '');
  IF v_raw IS NOT NULL THEN
    RETURN v_raw;
  END IF;

  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claims', true)), '');
  IF v_raw IS NOT NULL THEN
    v_claims := v_raw::JSONB;
    v_app_role := NULLIF(BTRIM(v_claims -> 'app_metadata' ->> 'app_role'), '');
    IF v_app_role IS NOT NULL THEN
      RETURN v_app_role;
    END IF;
  END IF;

  RETURN 'anon';
END;
$$;

-- Reads scoped event_id for photographer or guest sessions
CREATE OR REPLACE FUNCTION public.snapsphere_actor_event_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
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
CREATE OR REPLACE FUNCTION public.snapsphere_actor_member_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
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
CREATE OR REPLACE FUNCTION public.snapsphere_search_token_hash()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT NULLIF(BTRIM(current_setting('app.search_token_hash', true)), '');
$$;

-- Prevent self-escalation of privileged columns on public.users
CREATE OR REPLACE FUNCTION public.protect_user_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND current_setting('role', true) <> 'service_role'
     AND public.snapsphere_actor_role() <> 'admin' THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
       OR NEW.storage_quota_bytes IS DISTINCT FROM OLD.storage_quota_bytes THEN
      RAISE EXCEPTION 'Forbidden: privileged user columns cannot be modified by self';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Canonical Domain Tables (9 Tables)
-- ----------------------------------------------------------------------------

-- 2.1 users
CREATE TABLE IF NOT EXISTS public.users (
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

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_users_protect_privileged ON public.users;
CREATE TRIGGER trg_users_protect_privileged
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.protect_user_privileged_columns();

-- 2.2 events
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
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
  storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'r2', 'google_drive', 'supabase')),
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

CREATE INDEX IF NOT EXISTS idx_events_owner_user ON public.events (owner_user_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_slug_active ON public.events (slug) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_expires_at ON public.events (expires_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_archive_published
  ON public.events (owner_user_id, publish_state, cross_event_archive_enabled)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_events_updated_at ON public.events;
CREATE TRIGGER trg_events_updated_at
  BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2.3 event_members
CREATE TABLE IF NOT EXISTS public.event_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('host', 'photographer')),
  photographer_name TEXT,
  photographer_email TEXT,
  invite_token_hash TEXT UNIQUE,
  invite_token_hint TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked', 'expired')),
  invited_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_members_event_status ON public.event_members (event_id, status);
CREATE INDEX IF NOT EXISTS idx_event_members_invite_hash ON public.event_members (invite_token_hash) WHERE invite_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_event_members_user_id ON public.event_members (user_id) WHERE user_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_event_members_updated_at ON public.event_members;
CREATE TRIGGER trg_event_members_updated_at
  BEFORE UPDATE ON public.event_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2.4 upload_batches
CREATE TABLE IF NOT EXISTS public.upload_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  uploaded_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  event_member_id UUID REFERENCES public.event_members(id) ON DELETE SET NULL,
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

CREATE INDEX IF NOT EXISTS idx_upload_batches_event ON public.upload_batches (event_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_upload_batches_updated_at ON public.upload_batches;
CREATE TRIGGER trg_upload_batches_updated_at
  BEFORE UPDATE ON public.upload_batches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2.5 media_assets
CREATE TABLE IF NOT EXISTS public.media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES public.upload_batches(id) ON DELETE SET NULL,
  uploaded_by_member_id UUID REFERENCES public.event_members(id) ON DELETE SET NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'video/mp4')),
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  sha256_checksum TEXT NOT NULL,
  storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'r2', 'google_drive', 'supabase')),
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

CREATE INDEX IF NOT EXISTS idx_media_assets_event_status ON public.media_assets (event_id, processing_status);
CREATE INDEX IF NOT EXISTS idx_media_assets_batch ON public.media_assets (batch_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_upload_id ON public.media_assets (upload_id) WHERE upload_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_media_assets_updated_at ON public.media_assets;
CREATE TRIGGER trg_media_assets_updated_at
  BEFORE UPDATE ON public.media_assets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2.6 face_occurrences (128-d float32 SFace embedding + HNSW cosine index in extensions schema)
CREATE TABLE IF NOT EXISTS public.face_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  media_id UUID NOT NULL,
  face_index INTEGER NOT NULL DEFAULT 0 CHECK (face_index >= 0),
  embedding extensions.vector(128),
  embedding_blob BYTEA,
  embedding_dim INTEGER NOT NULL DEFAULT 128 CHECK (embedding_dim = 128),
  bbox_json JSONB NOT NULL,
  det_score DOUBLE PRECISION NOT NULL CHECK (det_score >= 0.0 AND det_score <= 1.0),
  quality_score DOUBLE PRECISION NOT NULL CHECK (quality_score >= 0.0 AND quality_score <= 1.0),
  frame_timestamp_ms INTEGER NOT NULL DEFAULT 0 CHECK (frame_timestamp_ms >= 0),
  model_version TEXT NOT NULL DEFAULT 'yunet_2023mar+sface_2021dec',
  preprocessing_version TEXT NOT NULL DEFAULT 'v1_align_112',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_face_embedding_present CHECK (embedding IS NOT NULL OR embedding_blob IS NOT NULL),
  CONSTRAINT fk_face_media_event
    FOREIGN KEY (media_id, event_id) REFERENCES public.media_assets(id, event_id) ON DELETE CASCADE,
  CONSTRAINT uq_face_occurrence_idempotent
    UNIQUE (event_id, media_id, frame_timestamp_ms, face_index, model_version)
);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_event_media
  ON public.face_occurrences (event_id, media_id);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_event_model
  ON public.face_occurrences (event_id, model_version);

CREATE INDEX IF NOT EXISTS idx_face_occurrences_embedding_hnsw
  ON public.face_occurrences USING hnsw (embedding extensions.vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 2.7 search_sessions (ephemeral; NEVER stores raw selfie bytes; guest cannot alter match IDs)
CREATE TABLE IF NOT EXISTS public.search_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_search_sessions_event ON public.search_sessions (event_id);
CREATE INDEX IF NOT EXISTS idx_search_sessions_expires ON public.search_sessions (expires_at) WHERE deleted_at IS NULL;

-- 2.8 downloads
CREATE TABLE IF NOT EXISTS public.downloads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  search_session_id UUID REFERENCES public.search_sessions(id) ON DELETE SET NULL,
  download_type TEXT NOT NULL CHECK (download_type IN ('single_original', 'zip_bundle')),
  media_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  asset_count INTEGER NOT NULL CHECK (asset_count > 0),
  total_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'streaming', 'completed', 'expired', 'failed')),
  bundle_storage_key TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_downloads_event_created ON public.downloads (event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_downloads_session ON public.downloads (search_session_id) WHERE search_session_id IS NOT NULL;

-- 2.9 activity_logs
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('host', 'photographer', 'guest', 'admin', 'system')),
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_event_created ON public.activity_logs (event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_action ON public.activity_logs (action, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Private Event-Scoped Vector Similarity Functions (Zero Public RPC Exposure)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.match_event_faces(
  p_event_id UUID,
  p_query_embedding extensions.vector(128),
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
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND current_setting('role', true) <> 'service_role'
     AND public.snapsphere_actor_role() NOT IN ('admin', 'worker') THEN
    RAISE EXCEPTION 'Forbidden: match_event_faces requires trusted backend service context';
  END IF;

  PERFORM set_config('hnsw.ef_search', '128', true);

  RETURN QUERY
  WITH candidate_faces AS (
    SELECT
      fo.media_id,
      ma.media_type,
      fo.frame_timestamp_ms,
      (1.0 - (fo.embedding OPERATOR(extensions.<=>) p_query_embedding))::DOUBLE PRECISION AS cosine_sim
    FROM public.face_occurrences fo
    INNER JOIN public.media_assets ma
      ON ma.id = fo.media_id
     AND ma.event_id = fo.event_id
    INNER JOIN public.events ev
      ON ev.id = fo.event_id
    WHERE fo.event_id = p_event_id
      AND fo.embedding IS NOT NULL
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
      AND (1.0 - (fo.embedding OPERATOR(extensions.<=>) p_query_embedding)) >= p_similarity_threshold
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

CREATE OR REPLACE FUNCTION private.match_host_archive_faces(
  p_origin_event_id UUID,
  p_query_embedding extensions.vector(128),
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
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND current_setting('role', true) <> 'service_role'
     AND public.snapsphere_actor_role() NOT IN ('admin', 'worker') THEN
    RAISE EXCEPTION 'Forbidden: match_host_archive_faces requires trusted backend service context';
  END IF;

  SELECT e.owner_user_id
  INTO v_owner_id
  FROM public.events e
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
      (1.0 - (fo.embedding OPERATOR(extensions.<=>) p_query_embedding))::DOUBLE PRECISION AS cosine_sim
    FROM public.face_occurrences fo
    INNER JOIN public.media_assets ma
      ON ma.id = fo.media_id
     AND ma.event_id = fo.event_id
    INNER JOIN public.events ev
      ON ev.id = fo.event_id
    WHERE ev.owner_user_id = v_owner_id
      AND fo.embedding IS NOT NULL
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
      AND (1.0 - (fo.embedding OPERATOR(extensions.<=>) p_query_embedding)) >= p_similarity_threshold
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

REVOKE ALL ON FUNCTION private.match_event_faces(UUID, extensions.vector, DOUBLE PRECISION, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.match_event_faces(UUID, extensions.vector, DOUBLE PRECISION, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) TO postgres, service_role;

REVOKE ALL ON FUNCTION private.match_host_archive_faces(UUID, extensions.vector, DOUBLE PRECISION, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.match_host_archive_faces(UUID, extensions.vector, DOUBLE PRECISION, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) TO postgres, service_role;

-- ----------------------------------------------------------------------------
-- 4. Private RLS Predicate Helpers (No Public RPC Exposure)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.snapsphere_is_event_owner(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.events e
    WHERE e.id = p_event_id
      AND e.owner_user_id = public.snapsphere_actor_user_id()
      AND e.deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION private.snapsphere_is_active_photographer(p_event_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_members em
    WHERE em.event_id = p_event_id
      AND em.role = 'photographer'
      AND em.status = 'active'
      AND em.revoked_at IS NULL
      AND (em.expires_at IS NULL OR em.expires_at > NOW())
      AND (
        em.id = public.snapsphere_actor_member_id()
        OR em.user_id = public.snapsphere_actor_user_id()
      )
      AND (
        public.snapsphere_actor_event_id() IS NULL
        OR public.snapsphere_actor_event_id() = p_event_id
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.snapsphere_guest_media_allowed(p_event_id UUID, p_media_id UUID)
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
  IF public.snapsphere_actor_event_id() IS DISTINCT FROM p_event_id THEN
    RETURN FALSE;
  END IF;

  SELECT e.gallery_browse_enabled
  INTO v_browse_enabled
  FROM public.events e
  WHERE e.id = p_event_id
    AND e.deleted_at IS NULL
    AND e.public_link_enabled = TRUE
    AND e.publish_state <> 'deactivated'
    AND e.status <> 'expired'
    AND (e.expires_at IS NULL OR e.expires_at > NOW());

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  v_token_hash := public.snapsphere_search_token_hash();

  IF v_token_hash IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.search_sessions ss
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

  IF v_browse_enabled = FALSE THEN
    RETURN FALSE;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION private.snapsphere_is_event_owner(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.snapsphere_is_event_owner(UUID) TO postgres, service_role, authenticated;

REVOKE ALL ON FUNCTION private.snapsphere_is_active_photographer(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.snapsphere_is_active_photographer(UUID) TO postgres, service_role, authenticated;

REVOKE ALL ON FUNCTION private.snapsphere_guest_media_allowed(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.snapsphere_guest_media_allowed(UUID, UUID) TO postgres, service_role, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Least-Privilege Grants + Row Level Security Policies on All 9 Tables
-- ----------------------------------------------------------------------------

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.events, public.upload_batches, public.media_assets, public.downloads TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.users TO authenticated;
GRANT SELECT ON public.event_members, public.activity_logs TO authenticated;
GRANT INSERT ON public.activity_logs TO authenticated;
GRANT SELECT, DELETE ON public.search_sessions TO authenticated;

-- Protect immutable/privileged columns even for authenticated clients
REVOKE UPDATE (role, is_demo, storage_quota_bytes) ON public.users FROM authenticated;
REVOKE INSERT, UPDATE ON public.search_sessions FROM authenticated;
REVOKE ALL ON public.face_occurrences FROM anon, authenticated;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upload_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- 5.1 users policies
DROP POLICY IF EXISTS users_self_select ON public.users;
CREATE POLICY users_self_select ON public.users
  FOR SELECT TO authenticated
  USING (id = (SELECT public.snapsphere_actor_user_id()) OR (SELECT public.snapsphere_actor_role()) = 'admin');

DROP POLICY IF EXISTS users_self_insert ON public.users;
CREATE POLICY users_self_insert ON public.users
  FOR INSERT TO authenticated
  WITH CHECK (
    (id = (SELECT public.snapsphere_actor_user_id()) AND role = 'host' AND is_demo = FALSE)
    OR (SELECT public.snapsphere_actor_role()) = 'admin'
  );

DROP POLICY IF EXISTS users_self_update ON public.users;
CREATE POLICY users_self_update ON public.users
  FOR UPDATE TO authenticated
  USING (id = (SELECT public.snapsphere_actor_user_id()) OR (SELECT public.snapsphere_actor_role()) = 'admin')
  WITH CHECK (
    (id = (SELECT public.snapsphere_actor_user_id()) AND role = 'host' AND is_demo = FALSE)
    OR (SELECT public.snapsphere_actor_role()) = 'admin'
  );

-- 5.2 events policies
DROP POLICY IF EXISTS events_host_all ON public.events;
CREATE POLICY events_host_all ON public.events
  FOR ALL TO authenticated
  USING (owner_user_id = (SELECT public.snapsphere_actor_user_id()) OR (SELECT public.snapsphere_actor_role()) = 'admin')
  WITH CHECK (owner_user_id = (SELECT public.snapsphere_actor_user_id()) OR (SELECT public.snapsphere_actor_role()) = 'admin');

DROP POLICY IF EXISTS events_photographer_select ON public.events;
CREATE POLICY events_photographer_select ON public.events
  FOR SELECT TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'photographer'
    AND deleted_at IS NULL
    AND (SELECT private.snapsphere_is_active_photographer(id))
  );

DROP POLICY IF EXISTS events_guest_select ON public.events;
CREATE POLICY events_guest_select ON public.events
  FOR SELECT TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'guest'
    AND id = (SELECT public.snapsphere_actor_event_id())
    AND deleted_at IS NULL
    AND public_link_enabled = TRUE
    AND publish_state <> 'deactivated'
    AND status <> 'expired'
    AND (expires_at IS NULL OR expires_at > NOW())
  );

-- 5.3 event_members policies
DROP POLICY IF EXISTS event_members_host_manage ON public.event_members;
CREATE POLICY event_members_host_manage ON public.event_members
  FOR ALL TO authenticated
  USING ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin')
  WITH CHECK ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin');

DROP POLICY IF EXISTS event_members_photographer_self_select ON public.event_members;
CREATE POLICY event_members_photographer_self_select ON public.event_members
  FOR SELECT TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'photographer'
    AND event_id = (SELECT public.snapsphere_actor_event_id())
    AND (id = (SELECT public.snapsphere_actor_member_id()) OR user_id = (SELECT public.snapsphere_actor_user_id()))
  );

-- 5.4 upload_batches policies
DROP POLICY IF EXISTS upload_batches_host_all ON public.upload_batches;
CREATE POLICY upload_batches_host_all ON public.upload_batches
  FOR ALL TO authenticated
  USING ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin')
  WITH CHECK ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin');

DROP POLICY IF EXISTS upload_batches_photographer_rw ON public.upload_batches;
CREATE POLICY upload_batches_photographer_rw ON public.upload_batches
  FOR ALL TO authenticated
  USING ((SELECT public.snapsphere_actor_role()) = 'photographer' AND (SELECT private.snapsphere_is_active_photographer(event_id)))
  WITH CHECK ((SELECT public.snapsphere_actor_role()) = 'photographer' AND (SELECT private.snapsphere_is_active_photographer(event_id)));

-- 5.5 media_assets policies (strict event & guest face isolation)
DROP POLICY IF EXISTS media_assets_host_all ON public.media_assets;
CREATE POLICY media_assets_host_all ON public.media_assets
  FOR ALL TO authenticated
  USING ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin')
  WITH CHECK ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin');

DROP POLICY IF EXISTS media_assets_photographer_select ON public.media_assets;
CREATE POLICY media_assets_photographer_select ON public.media_assets
  FOR SELECT TO authenticated
  USING ((SELECT public.snapsphere_actor_role()) = 'photographer' AND (SELECT private.snapsphere_is_active_photographer(event_id)));

DROP POLICY IF EXISTS media_assets_photographer_insert ON public.media_assets;
CREATE POLICY media_assets_photographer_insert ON public.media_assets
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.snapsphere_actor_role()) = 'photographer' AND (SELECT private.snapsphere_is_active_photographer(event_id)));

DROP POLICY IF EXISTS media_assets_photographer_update ON public.media_assets;
CREATE POLICY media_assets_photographer_update ON public.media_assets
  FOR UPDATE TO authenticated
  USING ((SELECT public.snapsphere_actor_role()) = 'photographer' AND (SELECT private.snapsphere_is_active_photographer(event_id)))
  WITH CHECK ((SELECT public.snapsphere_actor_role()) = 'photographer' AND (SELECT private.snapsphere_is_active_photographer(event_id)));

DROP POLICY IF EXISTS media_assets_guest_select ON public.media_assets;
CREATE POLICY media_assets_guest_select ON public.media_assets
  FOR SELECT TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'guest'
    AND processing_status = 'ready'
    AND (SELECT private.snapsphere_guest_media_allowed(event_id, id))
  );

-- 5.6 face_occurrences policies (NEVER directly readable or writable by guests or photographers)
DROP POLICY IF EXISTS face_occurrences_worker_admin_all ON public.face_occurrences;
CREATE POLICY face_occurrences_worker_admin_all ON public.face_occurrences
  FOR ALL TO service_role
  USING (TRUE)
  WITH CHECK (TRUE);

DROP POLICY IF EXISTS face_occurrences_host_delete ON public.face_occurrences;
CREATE POLICY face_occurrences_host_delete ON public.face_occurrences
  FOR DELETE TO authenticated
  USING ((SELECT private.snapsphere_is_event_owner(event_id)));

-- 5.7 search_sessions policies (guest isolated to own search_token_hash + DELETE ONLY, immutable matches)
DROP POLICY IF EXISTS search_sessions_guest_select ON public.search_sessions;
CREATE POLICY search_sessions_guest_select ON public.search_sessions
  FOR SELECT TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'guest'
    AND event_id = (SELECT public.snapsphere_actor_event_id())
    AND search_token_hash = (SELECT public.snapsphere_search_token_hash())
    AND deleted_at IS NULL
    AND expires_at > NOW()
  );

DROP POLICY IF EXISTS search_sessions_guest_delete ON public.search_sessions;
CREATE POLICY search_sessions_guest_delete ON public.search_sessions
  FOR DELETE TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'guest'
    AND event_id = (SELECT public.snapsphere_actor_event_id())
    AND search_token_hash = (SELECT public.snapsphere_search_token_hash())
  );

DROP POLICY IF EXISTS search_sessions_host_admin_all ON public.search_sessions;
CREATE POLICY search_sessions_host_admin_all ON public.search_sessions
  FOR ALL TO authenticated
  USING (
    (SELECT private.snapsphere_is_event_owner(event_id))
    OR (SELECT public.snapsphere_actor_role()) IN ('admin', 'worker')
  )
  WITH CHECK (
    (SELECT private.snapsphere_is_event_owner(event_id))
    OR (SELECT public.snapsphere_actor_role()) IN ('admin', 'worker')
  );

-- 5.8 downloads policies
DROP POLICY IF EXISTS downloads_host_admin_select ON public.downloads;
CREATE POLICY downloads_host_admin_select ON public.downloads
  FOR SELECT TO authenticated
  USING ((SELECT private.snapsphere_is_event_owner(event_id)) OR (SELECT public.snapsphere_actor_role()) = 'admin');

DROP POLICY IF EXISTS downloads_guest_scoped ON public.downloads;
CREATE POLICY downloads_guest_scoped ON public.downloads
  FOR ALL TO authenticated
  USING (
    (SELECT public.snapsphere_actor_role()) = 'guest'
    AND event_id = (SELECT public.snapsphere_actor_event_id())
    AND (
      (
        search_session_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.search_sessions ss
          WHERE ss.id = downloads.search_session_id
            AND ss.event_id = (SELECT public.snapsphere_actor_event_id())
            AND ss.search_token_hash = (SELECT public.snapsphere_search_token_hash())
            AND ss.deleted_at IS NULL
        )
      )
      OR (
        search_session_id IS NULL
        AND (SELECT public.snapsphere_search_token_hash()) IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.events e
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
    (SELECT public.snapsphere_actor_role()) = 'guest'
    AND event_id = (SELECT public.snapsphere_actor_event_id())
    AND (
      (
        search_session_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.search_sessions ss
          WHERE ss.id = downloads.search_session_id
            AND ss.event_id = (SELECT public.snapsphere_actor_event_id())
            AND ss.search_token_hash = (SELECT public.snapsphere_search_token_hash())
            AND ss.deleted_at IS NULL
        )
      )
      OR (
        search_session_id IS NULL
        AND (SELECT public.snapsphere_search_token_hash()) IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.events e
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
DROP POLICY IF EXISTS activity_logs_host_select ON public.activity_logs;
CREATE POLICY activity_logs_host_select ON public.activity_logs
  FOR SELECT TO authenticated
  USING (
    (event_id IS NOT NULL AND (SELECT private.snapsphere_is_event_owner(event_id)))
    OR (SELECT public.snapsphere_actor_role()) = 'admin'
  );

DROP POLICY IF EXISTS activity_logs_insert_service ON public.activity_logs;
CREATE POLICY activity_logs_insert_service ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.snapsphere_actor_role()) IN ('host', 'photographer', 'guest', 'admin', 'worker', 'system')
  );

-- ----------------------------------------------------------------------------
-- 6. Private Supabase Storage Bucket (`snapsphere-media`, zero public read)
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'snapsphere-media',
      'snapsphere-media',
      FALSE,
      262144000,
      ARRAY['image/jpeg', 'image/png', 'video/mp4']
    )
    ON CONFLICT (id) DO UPDATE
      SET public = FALSE,
          file_size_limit = EXCLUDED.file_size_limit,
          allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END $$;
