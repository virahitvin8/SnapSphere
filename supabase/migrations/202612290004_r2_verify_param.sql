create or replace function public.ss_r2_verify(op text, p text, ticket text default null)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, extensions
as $$
  select exists(
    select 1
    from private.ss_assets a
    join private.ss_rooms r on r.id = a.room
    where a.path = p
      and r.active
      and (
        (ss_r2_verify.op = 'upload' and not a.ready and a.created_at > now() - interval '15 minutes')
        or (
          ss_r2_verify.op = 'download'
          and a.ready
          and ss_r2_verify.ticket is not null
          and exists(
            select 1
            from private.ss_tickets t
            where t.path = p
              and t.expires > now()
              and t.ticket = extensions.digest(ss_r2_verify.ticket, 'sha256')
          )
        )
      )
  );
$$;

revoke all on function public.ss_r2_verify(text, text, text) from public, anon, authenticated;
grant execute on function public.ss_r2_verify(text, text, text) to service_role;
