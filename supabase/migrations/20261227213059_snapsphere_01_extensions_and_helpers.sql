-- 01 Extensions & Session/Trigger Helpers
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO postgres, service_role;

DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

CREATE OR REPLACE FUNCTION public.snapsphere_actor_user_id()
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_raw TEXT; v_claims JSONB;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_user_id', true)), '');
  IF v_raw IS NOT NULL THEN RETURN v_raw::UUID; END IF;
  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claim.sub', true)), '');
  IF v_raw IS NOT NULL THEN RETURN v_raw::UUID; END IF;
  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claims', true)), '');
  IF v_raw IS NOT NULL THEN
    v_claims := v_raw::JSONB;
    IF NULLIF(BTRIM(v_claims ->> 'sub'), '') IS NOT NULL THEN RETURN (v_claims ->> 'sub')::UUID; END IF;
  END IF;
  RETURN NULL;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.snapsphere_actor_role()
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_raw TEXT; v_claims JSONB; v_app_role TEXT;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_role', true)), '');
  IF v_raw IS NOT NULL THEN RETURN v_raw; END IF;
  v_raw := NULLIF(BTRIM(current_setting('request.jwt.claims', true)), '');
  IF v_raw IS NOT NULL THEN
    v_claims := v_raw::JSONB;
    v_app_role := NULLIF(BTRIM(v_claims -> 'app_metadata' ->> 'app_role'), '');
    IF v_app_role IS NOT NULL THEN RETURN v_app_role; END IF;
  END IF;
  RETURN 'anon';
END;
$$;

CREATE OR REPLACE FUNCTION public.snapsphere_actor_event_id()
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_raw TEXT;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_event_id', true)), '');
  IF v_raw IS NOT NULL THEN RETURN v_raw::UUID; END IF;
  RETURN NULL;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.snapsphere_actor_member_id()
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_raw TEXT;
BEGIN
  v_raw := NULLIF(BTRIM(current_setting('app.current_member_id', true)), '');
  IF v_raw IS NOT NULL THEN RETURN v_raw::UUID; END IF;
  RETURN NULL;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.snapsphere_search_token_hash()
RETURNS TEXT LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NULLIF(BTRIM(current_setting('app.search_token_hash', true)), '');
$$;

CREATE OR REPLACE FUNCTION public.protect_user_privileged_columns()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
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
