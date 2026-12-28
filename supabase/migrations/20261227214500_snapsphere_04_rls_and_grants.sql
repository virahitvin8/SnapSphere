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
