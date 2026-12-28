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
