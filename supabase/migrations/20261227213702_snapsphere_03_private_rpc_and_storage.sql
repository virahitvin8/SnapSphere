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
