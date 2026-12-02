-- One countdown per car (pm.projects), shown to everyone under the date on Today.
--
-- "42 days to Competition". It lives beside the car's milestones in pm, keyed by
-- project like pm.project_cars: every season/car has its own, and the one
-- shown is the one of the car Today is on.
--
-- Read: whoever may read the car's milestones (same predicate as
-- "members read milestones"). Write: an admin of that car, by
-- pm.effective_role(uid, project, null) -- the resolver pm.my_team_roles()
-- reports, so the client's `projectRoles[project] === 'admin'` asks the same
-- question. That is the rule the new look uses for milestones and seasons
-- (next/projects/model/rules.ts whyNotMilestone / whyNotSeason).
--
-- Additive. Builds that know the table and find none show no countdown.
-- Older builds never read it.
--
-- Apply: the Management API query endpoint (never `supabase db push`; hosted
-- migration history has drifted), then record the version.
--
-- BEFORE: select to_regclass('pm.project_countdowns');                        -- null
--         select to_regprocedure('pm.effective_role(uuid,uuid,uuid)'),
--                to_regprocedure('pm.can_read_pm(uuid)'),
--                to_regprocedure('pm.is_project_member(uuid,uuid)');          -- none null
-- AFTER:  see the block at the end.
--
-- ROLLBACK (Helios shows no countdown by itself):
--   begin;
--   do $$ begin alter publication supabase_realtime drop table pm.project_countdowns;
--   exception when undefined_object or undefined_table then null; end $$;
--   drop table if exists pm.project_countdowns;
--   drop function if exists pm.touch_project_countdown();
--   notify pgrst, 'reload schema';
--   commit;

begin;

create table if not exists pm.project_countdowns (
  project_id  uuid primary key references pm.projects(id) on delete cascade,
  label       text not null check (char_length(btrim(label)) between 1 and 60),
  target_date date not null check (target_date between date '2000-01-01' and date '2100-12-31'),
  set_by      uuid references auth.users(id) on delete set null,
  updated_at  timestamptz not null default now()
);

comment on table pm.project_countdowns is
  'The countdown on Today, one per car: "N days to <label>". Admins of the car set it; whoever reads its milestones sees it.';

-- Who and when come from the server, never from the client, and only when the
-- countdown itself is set or changed. Any other update (the set_by FK's
-- on delete set null, a client writing the same values) keeps who and when:
-- set_by may only go to null, never to someone else.
create or replace function pm.touch_project_countdown()
returns trigger language plpgsql set search_path to '' as $function$
begin
  new.label := btrim(new.label);
  if tg_op = 'INSERT'
     or new.label is distinct from btrim(old.label)
     or new.target_date is distinct from old.target_date then
    new.set_by := auth.uid();
    new.updated_at := now();
  else
    if new.set_by is not null then new.set_by := old.set_by; end if;
    new.updated_at := old.updated_at;
  end if;
  return new;
end; $function$;

drop trigger if exists project_countdowns_touch on pm.project_countdowns;
create trigger project_countdowns_touch before insert or update on pm.project_countdowns
  for each row execute function pm.touch_project_countdown();

alter table pm.project_countdowns enable row level security;

drop policy if exists "members read project countdowns" on pm.project_countdowns;
create policy "members read project countdowns" on pm.project_countdowns for select to authenticated
  using (
    (select pm.can_read_pm((select auth.uid())))
    or pm.is_project_member((select auth.uid()), project_id)
  );

drop policy if exists "admins insert project countdowns" on pm.project_countdowns;
create policy "admins insert project countdowns" on pm.project_countdowns for insert to authenticated
  with check (pm.effective_role((select auth.uid()), project_id, null::uuid) = 'admin');

drop policy if exists "admins update project countdowns" on pm.project_countdowns;
create policy "admins update project countdowns" on pm.project_countdowns for update to authenticated
  using (pm.effective_role((select auth.uid()), project_id, null::uuid) = 'admin')
  with check (pm.effective_role((select auth.uid()), project_id, null::uuid) = 'admin');

drop policy if exists "admins delete project countdowns" on pm.project_countdowns;
create policy "admins delete project countdowns" on pm.project_countdowns for delete to authenticated
  using (pm.effective_role((select auth.uid()), project_id, null::uuid) = 'admin');

revoke all on pm.project_countdowns from public, anon, authenticated;
grant select, insert, update, delete on pm.project_countdowns to authenticated;
grant all on pm.project_countdowns to service_role;
revoke all on function pm.touch_project_countdown() from public, anon, authenticated;

-- Realtime: a change reaches every open Today at once. The client only takes an
-- event as a cue to read the table again (through RLS), never trusts its
-- payload; a DELETE event carries just the key, which is all it needs. So the
-- default replica identity is enough. Idempotent add (mirrors 20260624000000).
do $$
begin
  alter publication supabase_realtime add table pm.project_countdowns;
exception
  when duplicate_object then null;
end
$$;

notify pgrst, 'reload schema';

commit;

-- AFTER (read only):
--   select relrowsecurity from pg_class where oid = 'pm.project_countdowns'::regclass;        -- t
--   select policyname, cmd from pg_policies where schemaname='pm' and tablename='project_countdowns';  -- 4: SELECT INSERT UPDATE DELETE
--   select has_table_privilege('anon','pm.project_countdowns','select'),                       -- f
--          has_table_privilege('authenticated','pm.project_countdowns','select,insert,update,delete');  -- t
--   select count(*) from pg_publication_tables
--    where pubname='supabase_realtime' and schemaname='pm' and tablename='project_countdowns'; -- 1
--   select count(*) from pm.project_countdowns;                                                -- 0
