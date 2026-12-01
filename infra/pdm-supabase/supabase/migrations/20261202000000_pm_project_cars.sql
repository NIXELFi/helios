-- Which vault file is the car of a project, and one picture of it for everyone.
--
-- Admin (Subteams) drew two bundled drawings. A person with org.manage_structure
-- can now point each car at its master assembly. A computer that has the bytes
-- cuts the picture SolidWorks saved in the file and uploads it here, so people
-- with no files, archived vaults and assemblies too large for the edge function
-- vault-preview all show the same picture.
--
-- Additive. Older Helios builds do not know the table. Builds that know it and
-- find no table go on drawing the bundled drawings.
--
-- Applied to hosted 2026-12-01. Elsewhere: the Management API query endpoint (never `supabase db
-- push`; hosted migration history has drifted), then record the version.
--
-- BEFORE: select to_regclass('pm.project_cars');                           -- null
--         select to_regprocedure('pdm.can_edit_in(uuid)'),
--                to_regprocedure('pdm.my_vault_ids()'),
--                to_regprocedure('pm.is_org_member()'),
--                to_regprocedure('pm.has_capability(uuid,text,uuid)');     -- none null
-- AFTER:  see the block at the end.
--
-- ROLLBACK (Helios falls back to the drawings by itself):
--   begin;
--   drop function if exists pm.set_project_car_picture(uuid, uuid, text, text, text);
--   drop function if exists pm.set_project_car(uuid, uuid);
--   drop table if exists pm.project_cars;
--   notify pgrst, 'reload schema';
--   commit;

begin;

create table if not exists pm.project_cars (
  project_id   uuid primary key references pm.projects(id) on delete cascade,
  -- Null: the drawing.
  file_id      uuid references pdm.files(id) on delete set null,
  -- The version the picture was cut from. Null: no picture yet.
  picture_sha  text check (picture_sha ~ '^[0-9a-f]{64}$'),
  -- base64 of a PNG of at most 400 KB (PostgREST would send bytea as twice as much hex).
  picture      text check (octet_length(picture) <= 546136),
  -- cutout: light on dark, transparent around. plain: SolidWorks saved a background.
  picture_kind text not null default 'cutout' check (picture_kind in ('cutout', 'plain')),
  set_by       uuid references auth.users(id) on delete set null,
  updated_at   timestamptz not null default now(),
  check ((picture is null) = (picture_sha is null))
);
create index if not exists project_cars_by_file on pm.project_cars (file_id);

comment on table pm.project_cars is
  'The vault file that is a car, and a picture of it. Written only by pm.set_project_car and pm.set_project_car_picture.';

alter table pm.project_cars enable row level security;
drop policy if exists "members read project cars" on pm.project_cars;
create policy "members read project cars" on pm.project_cars for select to authenticated
  using ((select pm.is_org_member()));
revoke all on pm.project_cars from public, anon, authenticated;
grant select on pm.project_cars to authenticated;
grant all on pm.project_cars to service_role;

-- Points a car at a file; null goes back to the drawing. The picture stays while
-- the file stays, and goes when the file changes.
create or replace function pm.set_project_car(p_project_id uuid, p_file_id uuid default null)
returns void language plpgsql security definer set search_path to '' as $function$
declare
  v_file pdm.files%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not pm.has_capability(auth.uid(), 'org.manage_structure', null) then
    raise exception 'not authorized to edit org structure' using errcode = '42501';
  end if;
  if not exists (select 1 from pm.projects p where p.id = p_project_id) then
    raise exception 'no such car' using errcode = 'P0002';
  end if;
  if p_file_id is not null then
    select * into v_file from pdm.files f where f.id = p_file_id;
    -- A draft is private, and a picture is for everyone. A file they may not see is not there.
    if v_file.id is null or v_file.published_at is null
       or not exists (select 1 from pdm.my_vault_ids() m(id) where m.id = v_file.vault_id) then
      raise exception 'no such file' using errcode = 'P0002';
    end if;
    if v_file.deleted_at is not null then
      raise exception 'that file is in the Deleted list' using errcode = '22023';
    end if;
    if v_file.name !~* '\.sld(asm|prt)$' then
      raise exception 'a car is a SolidWorks assembly or part' using errcode = '22023';
    end if;
  end if;
  insert into pm.project_cars as c (project_id, file_id, set_by)
  values (p_project_id, p_file_id, auth.uid())
  on conflict (project_id) do update set
    file_id      = excluded.file_id,
    picture      = case when c.file_id is not distinct from excluded.file_id and excluded.file_id is not null then c.picture end,
    picture_sha  = case when c.file_id is not distinct from excluded.file_id and excluded.file_id is not null then c.picture_sha end,
    set_by       = excluded.set_by,
    updated_at   = now();
end; $function$;

-- Keeps the picture of one version of the car's file. Any editor of that vault may
-- (their check-in made the version); the one who manages the structure may as well,
-- and may replace a picture that is already of the newest version.
-- Answers true when it was kept, false when there was nothing to do.
create or replace function pm.set_project_car_picture(
  p_project_id uuid, p_file_id uuid, p_sha text, p_png_base64 text, p_kind text default 'cutout')
returns boolean language plpgsql security definer set search_path to '' as $function$
declare
  v_car     pm.project_cars%rowtype;
  v_file    pdm.files%rowtype;
  v_sha     text := lower(p_sha);
  v_manages boolean;
  v_latest  int;
  v_num     int;
  v_old     int;
  v_b64     text;
  v_png     bytea;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  v_manages := pm.has_capability(auth.uid(), 'org.manage_structure', null);
  select * into v_file from pdm.files f where f.id = p_file_id;
  if v_file.id is null or not (v_manages or pdm.can_edit_in(v_file.vault_id)) then
    raise exception 'not authorized to set this picture' using errcode = '42501';
  end if;
  if v_file.deleted_at is not null then
    raise exception 'that file is in the Deleted list' using errcode = '22023';
  end if;
  -- One at a time per car.
  select * into v_car from pm.project_cars c where c.project_id = p_project_id for update;
  if v_car.project_id is null or v_car.file_id is distinct from p_file_id then
    raise exception 'this car points at another file now' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('cutout', 'plain') then
    raise exception 'unknown kind of picture' using errcode = '22023';
  end if;

  -- Restoring an old version makes a newer one with the same bytes: the newest counts.
  select max(v.version_num) into v_num from pdm.versions v where v.file_id = p_file_id and lower(v.sha256) = v_sha;
  if v_num is null then
    raise exception 'that is not a version of this file' using errcode = '22023';
  end if;
  select v.version_num into v_latest from pdm.versions v where v.id = v_file.latest_version_id;
  select max(v.version_num) into v_old from pdm.versions v where v.file_id = p_file_id and lower(v.sha256) = v_car.picture_sha;
  if v_old is not null and v_num <= v_old and not (v_manages and v_num = v_latest) then
    return false;
  end if;

  if p_png_base64 is null or octet_length(p_png_base64) > 600000 then
    raise exception 'the picture is larger than 400 KB' using errcode = '22023';
  end if;
  begin
    v_png := decode(p_png_base64, 'base64');
  exception when others then
    raise exception 'the picture is not base64' using errcode = '22023';
  end;
  if octet_length(v_png) > 400 * 1024 then
    raise exception 'the picture is larger than 400 KB' using errcode = '22023';
  end if;
  -- Signature, IHDR, the trailer, and a size in pixels that nobody's computer chokes on.
  if octet_length(v_png) < 57
     or substring(v_png from 1 for 8) <> '\x89504e470d0a1a0a'::bytea
     or substring(v_png from 13 for 4) <> '\x49484452'::bytea
     or substring(v_png from octet_length(v_png) - 7 for 4) <> '\x49454e44'::bytea
     or get_byte(v_png, 16) <> 0 or get_byte(v_png, 17) <> 0 or get_byte(v_png, 20) <> 0 or get_byte(v_png, 21) <> 0
     or not ((get_byte(v_png, 18) * 256 + get_byte(v_png, 19)) between 1 and 2048)
     or not ((get_byte(v_png, 22) * 256 + get_byte(v_png, 23)) between 1 and 2048) then
    raise exception 'that is not a usable PNG' using errcode = '22023';
  end if;
  v_b64 := translate(encode(v_png, 'base64'), E'\n', '');
  update pm.project_cars c
     set picture = v_b64, picture_sha = v_sha, picture_kind = p_kind, updated_at = now()
   where c.project_id = p_project_id;
  return true;
end; $function$;

revoke all on function pm.set_project_car(uuid, uuid) from public, anon;
revoke all on function pm.set_project_car_picture(uuid, uuid, text, text, text) from public, anon;
grant execute on function pm.set_project_car(uuid, uuid) to authenticated, service_role;
grant execute on function pm.set_project_car_picture(uuid, uuid, text, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;

-- AFTER (read only):
--   select relrowsecurity from pg_class where oid = 'pm.project_cars'::regclass;             -- t
--   select policyname, cmd, qual from pg_policies where schemaname='pm' and tablename='project_cars';  -- one, SELECT
--   select has_table_privilege('anon','pm.project_cars','select'),                            -- f
--          has_table_privilege('authenticated','pm.project_cars','select'),                   -- t
--          has_table_privilege('authenticated','pm.project_cars','insert,update,delete'),     -- f
--          has_function_privilege('anon','pm.set_project_car(uuid,uuid)','execute'),           -- f
--          has_function_privilege('anon','pm.set_project_car_picture(uuid,uuid,text,text,text)','execute');  -- f
--   select count(*) from pm.project_cars;                                                     -- 0
