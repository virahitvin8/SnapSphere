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
