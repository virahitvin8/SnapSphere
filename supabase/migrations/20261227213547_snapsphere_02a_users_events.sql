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
