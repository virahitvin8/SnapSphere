create or replace function public.ss_r2_purge_list(p_room uuid, p_key text)
returns text[]
language plpgsql
stable
security definer
set search_path = pg_catalog, extensions
as $$
declare
  r private.ss_rooms;
  paths text[];
begin
  select * into r from private.ss_rooms where id = p_room;
  if not found or r.owner_hash is distinct from digest(p_key, 'sha256') or r.active then
    return array[]::text[];
  end if;
  select coalesce(array_agg(path), array[]::text[]) into paths from private.ss_assets where room = r.id;
  return paths;
end $$;

revoke all on function public.ss_r2_purge_list(uuid, text) from public, anon, authenticated;
grant execute on function public.ss_r2_purge_list(uuid, text) to service_role;

create or replace function public.ss_room(op text, data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,extensions as $$
declare
 r private.ss_rooms; a private.ss_assets; answer jsonb; k bytea:=digest(data->>'key','sha256');
 n text:=trim(data->>'name'); label text:=trim(data->>'kind'); f text:=data->>'hash';
 ticket text:=encode(gen_random_bytes(32),'hex'); result jsonb;
begin
 if op='create' then
  if coalesce(length(n),0) not between 1 and 80 or coalesce(length(label),0) not between 1 and 48
    or coalesce(length(data->>'key'),0)<>64 or coalesce(length(data->>'invite'),0)<>64
    or data->>'key'=data->>'invite' then raise exception 'Enter a room name and occasion.'; end if;
  insert into private.ss_rooms(title,kind,owner_hash,invite_hash)
  values(n,label,k,digest(data->>'invite','sha256')) returning * into r;
 else
  select * into r from private.ss_rooms where id=(data->>'id')::uuid;
  if not found then raise exception 'Room not found.';end if;
 end if;
 if op in ('toggle','renew','host','delete') and r.owner_hash is distinct from k then raise exception 'Host access required.';end if;
 if op='toggle' then update private.ss_rooms set active=not active where id=r.id returning * into r;end if;
 if op='renew' then
  if coalesce(length(data->>'invite'),0)<>64 then raise exception 'Invalid invitation.';end if;
  update private.ss_rooms set invite_hash=digest(data->>'invite','sha256') where id=r.id returning * into r;
 end if;
 if op='delete' then
  if r.active then raise exception 'Pause the room first, then you can delete it.';end if;
  delete from private.ss_tickets where path in (select path from private.ss_assets where room=r.id);
  delete from private.ss_faces where path in (select path from private.ss_assets where room=r.id);
  delete from private.ss_assets where room=r.id;
  delete from private.ss_rooms where id=r.id;
  return jsonb_build_object('deleted',true,'id',r.id);
 end if;
 if not r.active and r.owner_hash is distinct from k then raise exception 'This room is paused.';end if;
 if op in ('upload','begin','finish') and r.invite_hash is distinct from k then raise exception 'Ask the host for the latest photographer link.';end if;
 if op='begin' then
  if coalesce(f,'') !~ '^[0-9a-f]{64}$' or coalesce(data->>'ext','') not in ('jpg','png','mp4') then raise exception 'Invalid file.';end if;
  select * into a from private.ss_assets where room=r.id and fingerprint=f;
  if found and a.ready then return jsonb_build_object('duplicate',true);end if;
  if a.path is null then
   insert into private.ss_assets(room,path,fingerprint) values(r.id,encode(gen_random_bytes(32),'hex')||'.'||(data->>'ext'),f) returning * into a;
  else update private.ss_assets set created_at=now() where path=a.path;end if;
  return jsonb_build_object('path',a.path,'uploaded',exists(select from storage.objects where bucket_id='snap-rooms-v4' and name=a.path));
 elsif op='finish' then
  select * into a from private.ss_assets where room=r.id and path=data->>'path' for update;
  if not found or (
    coalesce(data->>'storage','supabase') <> 'r2'
    and not exists(select from storage.objects where bucket_id='snap-rooms-v4' and name=a.path)
  ) then raise exception 'Upload incomplete.';end if;
  if jsonb_array_length(data->'vectors')>128 then raise exception 'Too many faces.';end if;
  if not a.ready then
   insert into private.ss_faces(path,embedding) select a.path,value::text::vector(128) from jsonb_array_elements(data->'vectors');
   update private.ss_assets set ready=true where path=a.path;
  end if;
 elsif op='match' then
  update private.ss_rooms set scans=case when window_start<now()-interval '1 minute' then 1 else scans+1 end,
   window_start=case when window_start<now()-interval '1 minute' then now() else window_start end
   where id=r.id returning * into r;
  if r.scans>90 then raise exception 'Please retry in one minute.';end if;
  delete from private.ss_tickets where expires<now();
  with matched as (
   select distinct m.path from private.ss_assets m join private.ss_faces b on m.path=b.path
   where m.room=r.id and m.ready and (b.embedding <=> (data->'vector')::text::vector(128))<=0.58
  ), granted as (
   insert into private.ss_tickets(ticket,path,expires)
    select digest(ticket,'sha256'),matched.path,now()+interval '15 minutes' from matched returning path
  ) select jsonb_agg(path) into result from granted;
  return jsonb_build_object('paths',coalesce(result,'[]'::jsonb),'ticket',ticket);
 end if;
 select jsonb_build_object('id',r.id,'name',r.title,'kind',r.kind,'active',r.active,
  'count',count(*)) into answer from private.ss_assets m where m.room=r.id and ready;
 return answer;
end $$;
