-- Catch-up: what the live database had and the migrations did not.
--
-- These were made on the live database directly, so a database built from this folder
-- lacked them. The definitions are the live ones. On the live database this changes
-- nothing but section 5. Safe to run twice.
--
--   1. Losing the last role ends Vault access; getting one back within 30 days
--      restores it.
--   2. Casino: members only, chips follow the subteam an admin set, running totals.
--   3. Lists only members can read.
--   4. Who may run PM's permission helpers.
--   5. Texts whose dashes, bullets and arrows were damaged when pasted on the live
--      database (Slack alerts among them), as they are in the earlier migrations.
--
-- Not here: pm.deleted_tasks_backup and pm.tasks_project_move_backup, two one-time
-- backups that only the live database needs.

-- 1. Vault access ends with the last role ---------------------------------------
create table if not exists pdm.vault_access_saved (
  user_id         uuid not null,
  vault_id        uuid,
  role            text not null constraint vault_access_saved_role_check check (role in ('viewer', 'editor', 'admin')),
  granted_by      uuid,
  granted_at      timestamptz not null,
  removed_by      uuid,
  removed_at      timestamptz not null default clock_timestamp(),
  lost_role_id    uuid,
  lost_subteam_id uuid
);
comment on table pdm.vault_access_saved is 'Vault rows taken away with a last role, for 30 days, so that giving the role back gives the level back. Written by triggers on pm.role_memberships only.';
create index if not exists vault_access_saved_user on pdm.vault_access_saved (user_id);
alter table pdm.vault_access_saved enable row level security;
revoke all on pdm.vault_access_saved from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION pdm.end_vault_access_on_last_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_left_any       boolean;
  v_left_vault     boolean;
  v_role_had_vault boolean;
  v_admins_too     boolean;
  v_now            timestamptz;
begin
  -- The account was deleted: its rows went with it.
  if not exists (select 1 from auth.users u where u.id = old.user_id) then
    delete from pdm.vault_access_saved s where s.user_id = old.user_id;
    return null;
  end if;

  -- A role definition or a subteam was deleted and took this membership with it.
  -- That is a change to the org chart, not a decision about this person.
  if not exists (select 1 from pm.roles r where r.id = old.role_id) then
    return null;
  end if;
  if old.subteam_id is not null
     and not exists (select 1 from pm.subteams s where s.id = old.subteam_id) then
    return null;
  end if;

  -- One at a time per person. Every statement below sees what committed before it.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pdm.vault_access'), pg_catalog.hashtext(old.user_id::text));

  -- What the person holds NOW (this runs at commit, after any re-grant).
  select exists (select 1 from pm.role_memberships m where m.user_id = old.user_id),
         exists (select 1
                   from pm.role_memberships m
                   join pm.role_capabilities rc on rc.role_id = m.role_id
                  where m.user_id = old.user_id and rc.capability_key = 'vault.view')
    into v_left_any, v_left_vault;
  if v_left_vault then
    return null;
  end if;

  -- A role with nothing to do with the vault was removed and others remain.
  v_role_had_vault := exists (select 1 from pm.role_capabilities rc
                               where rc.role_id = old.role_id and rc.capability_key = 'vault.view');
  if v_left_any and not v_role_had_vault then
    return null;
  end if;

  -- Same rule as pdm.revoke_user_role: an admin row is the owner's to take. Never the
  -- last global owner or admin. An owner row is never touched.
  v_admins_too := auth.uid() is null or pdm.is_owner();
  if v_admins_too and exists (select 1 from pdm.user_roles ur where ur.user_id = old.user_id and ur.role = 'admin') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pdm.last_admin_guard'));
    v_admins_too := exists (select 1 from pdm.user_roles o
                             where o.user_id <> old.user_id and o.vault_id is null and o.role in ('owner', 'admin'));
  end if;

  if not exists (select 1 from pdm.user_roles ur
                  where ur.user_id = old.user_id
                    and (ur.role in ('viewer', 'editor') or (ur.role = 'admin' and v_admins_too))) then
    return null;   -- nothing to take (several memberships went in one go, or only an owner/admin row)
  end if;

  v_now := pg_catalog.clock_timestamp();
  -- Only the latest removal can be undone. Old ones are forgotten.
  delete from pdm.vault_access_saved s
   where s.user_id = old.user_id or s.removed_at < v_now - interval '30 days';
  with gone as (
    delete from pdm.user_roles ur
     where ur.user_id = old.user_id
       and (ur.role in ('viewer', 'editor') or (ur.role = 'admin' and v_admins_too))
    returning ur.vault_id, ur.role, ur.granted_by, ur.granted_at
  )
  insert into pdm.vault_access_saved
         (user_id, vault_id, role, granted_by, granted_at, removed_by, removed_at, lost_role_id, lost_subteam_id)
  select old.user_id, g.vault_id, g.role, g.granted_by, g.granted_at, auth.uid(), v_now, old.role_id, old.subteam_id
    from gone g;

  return null;
exception
  when others then
    raise warning 'pdm.end_vault_access_on_last_role: failed for % : %', old.user_id, sqlerrm;
    return null;
end;
$function$;

revoke all on function pdm.end_vault_access_on_last_role() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION pdm.restore_vault_access_on_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_vault_admin boolean;
  v_by_owner    boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pdm.vault_access'), pg_catalog.hashtext(new.user_id::text));

  if not exists (select 1 from pdm.vault_access_saved s
                  where s.user_id = new.user_id and s.removed_at > pg_catalog.now() - interval '30 days')
     or not exists (select 1 from pm.role_capabilities rc
                     where rc.role_id = new.role_id and rc.capability_key = 'vault.view') then
    return null;
  end if;

  v_vault_admin := exists (select 1 from pm.role_capabilities rc
                            where rc.role_id = new.role_id and rc.capability_key = 'vault.admin');
  v_by_owner := auth.uid() is null or pdm.is_owner();

  with back as (
    insert into pdm.user_roles (user_id, vault_id, role, granted_by, granted_at)
    select s.user_id, s.vault_id, s.role,
           (select u.id from auth.users u where u.id = s.granted_by),   -- null if that account is gone
           s.granted_at
      from pdm.vault_access_saved s
     where s.user_id = new.user_id
       and s.removed_at > pg_catalog.now() - interval '30 days'
       and (s.vault_id is null or exists (select 1 from pdm.vaults v where v.id = s.vault_id))
       and (s.role in ('viewer', 'editor')
            or (s.role = 'admin' and v_by_owner
                and (v_vault_admin
                     or (s.lost_role_id = new.role_id and s.lost_subteam_id is not distinct from new.subteam_id))))
       -- Somebody has decided about this person since: leave it.
       and not exists (select 1 from pdm.user_roles ur
                        where ur.user_id = s.user_id and ur.granted_at > s.removed_at)
    on conflict (user_id, coalesce(vault_id, '00000000-0000-0000-0000-000000000000'::uuid)) do nothing
    returning vault_id
  )
  delete from pdm.vault_access_saved s
   using back b
   where s.user_id = new.user_id and s.vault_id is not distinct from b.vault_id;
  return null;
exception
  when others then
    raise warning 'pdm.restore_vault_access_on_grant: failed for % : %', new.user_id, sqlerrm;
    return null;
end;
$function$;

revoke all on function pdm.restore_vault_access_on_grant() from public, anon, authenticated, service_role;

drop trigger if exists trg_role_memberships_restore_vault on pm.role_memberships;
create trigger trg_role_memberships_restore_vault after insert on pm.role_memberships
  for each row execute function pdm.restore_vault_access_on_grant();
drop trigger if exists trg_role_memberships_end_vault_access on pm.role_memberships;
create constraint trigger trg_role_memberships_end_vault_access after delete on pm.role_memberships
  deferrable initially deferred for each row execute function pdm.end_vault_access_on_last_role();

-- 2. Casino ----------------------------------------------------------------------
create table if not exists games.player_subteams (
  user_id uuid primary key references auth.users(id) on delete cascade,
  subteam text not null constraint player_subteams_subteam_check check (subteam <> ''),
  source  text not null default 'backfill' constraint player_subteams_source_check check (source in ('backfill', 'signup', 'admin')),
  set_by  uuid,
  set_at  timestamptz not null default now()
);
comment on table games.player_subteams is 'Which subteam budget each person plays the money games with. Written by the server only: copied once from sign-up metadata, changed by an admin through pdm.admin_update_user.';
alter table games.player_subteams enable row level security;
revoke all on games.player_subteams from public, anon, authenticated, service_role;

create table if not exists games.money_totals (
  game_id      text not null,
  user_id      uuid not null,
  week_start   timestamptz not null,
  net          bigint not null default 0,
  bets         integer not null default 0,
  last_bet_at  timestamptz not null,
  display_name text,
  subteam      text not null,
  updated_at   timestamptz not null default clock_timestamp(),
  primary key (game_id, user_id, week_start)
);
comment on table games.money_totals is 'Running totals of settled money bets per game, player and UTC week. Kept by triggers on games.bets. Never write it by hand: games.money_totals_rebuild recounts it.';
alter table games.money_totals enable row level security;
revoke all on games.money_totals from public, anon, authenticated, service_role;
grant select on games.money_totals to authenticated;

CREATE OR REPLACE FUNCTION games.subteam_of(p_uid uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v text;
begin
  select ps.subteam into v from games.player_subteams ps where ps.user_id = p_uid;
  if found then
    return v;
  end if;

  select coalesce(nullif(u.raw_user_meta_data->>'subteam', ''), 'Unassigned') into v
    from auth.users u where u.id = p_uid;
  if not found then
    return null;   -- no such account: the old function answered null too
  end if;

  if v <> 'Unassigned'
     and not exists (select 1 from pdm.subteams s where s.name = v)
     and not exists (select 1 from pm.subteams s where s.name = v)
     -- A subteam renamed between sign-up and the first game: the team's budget still
     -- carries the old name and everybody else of that team plays from it.
     and not exists (select 1 from games.budgets b where b.subteam = v) then
    v := 'Unassigned';
  end if;

  insert into games.player_subteams (user_id, subteam, source)
  values (p_uid, v, 'signup')
  on conflict (user_id) do nothing;

  select ps.subteam into v from games.player_subteams ps where ps.user_id = p_uid;
  return v;
end;
$function$;

revoke all on function games.subteam_of(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION games.assert_playable(p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'games'
AS $function$
begin
  if exists (select 1 from games.banned_players b where b.user_id = p_uid) then
    raise exception 'games access is revoked for this account' using errcode = '42501';
  end if;
  if not pm.can_read_pm(p_uid) then
    raise exception 'games are for team members: ask a lead to add you' using errcode = '42501';
  end if;
end;
$function$;

revoke all on function games.assert_playable(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION games.money_totals_rebuild(p_keys jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- p_keys: [{"g": game_id, "u": user_id, "w": week_start}, ...]
  delete from games.money_totals t
   using jsonb_to_recordset(p_keys) as k(g text, u uuid, w timestamptz)
   where t.game_id = k.g and t.user_id = k.u and t.week_start = k.w;

  insert into games.money_totals
         (game_id, user_id, week_start, net, bets, last_bet_at, display_name, subteam, updated_at)
  select b.game_id, b.user_id, k.w,
         sum(b.payout - b.stake)::bigint,
         count(*)::integer,
         max(b.created_at),
         (array_agg(b.display_name order by b.created_at desc))[1],
         (array_agg(b.subteam order by b.created_at desc))[1],
         clock_timestamp()
    from (select distinct g, u, w from jsonb_to_recordset(p_keys) as x(g text, u uuid, w timestamptz)) k
    join games.bets b
      on b.game_id = k.g and b.user_id = k.u
     and b.created_at >= k.w and b.created_at < k.w + interval '168 hours'
   where b.status = 'settled'
   group by b.game_id, b.user_id, k.w;
end;
$function$;

revoke all on function games.money_totals_rebuild(jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION games.money_totals_on_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into games.money_totals as t
         (game_id, user_id, week_start, net, bets, last_bet_at, display_name, subteam, updated_at)
  values (new.game_id, new.user_id, date_trunc('week', new.created_at, 'UTC'),
          new.payout - new.stake, 1, new.created_at, new.display_name, new.subteam, clock_timestamp())
  on conflict (game_id, user_id, week_start) do update
     set net          = t.net + excluded.net,
         bets         = t.bets + 1,
         display_name = case when excluded.last_bet_at >= t.last_bet_at then excluded.display_name else t.display_name end,
         subteam      = case when excluded.last_bet_at >= t.last_bet_at then excluded.subteam      else t.subteam      end,
         last_bet_at  = greatest(t.last_bet_at, excluded.last_bet_at),
         updated_at   = clock_timestamp();
  return null;
end;
$function$;

revoke all on function games.money_totals_on_insert() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION games.money_totals_on_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_keys jsonb;
begin
  insert into games.money_totals as t
         (game_id, user_id, week_start, net, bets, last_bet_at, display_name, subteam, updated_at)
  select n.game_id, n.user_id, date_trunc('week', n.created_at, 'UTC'),
         sum(n.payout - n.stake)::bigint, count(*)::integer, max(n.created_at),
         (array_agg(n.display_name order by n.created_at desc))[1],
         (array_agg(n.subteam order by n.created_at desc))[1],
         clock_timestamp()
    from new_rows n join old_rows o on o.id = n.id
   where o.status <> 'settled' and n.status = 'settled'
   group by 1, 2, 3
  on conflict (game_id, user_id, week_start) do update
     set net          = t.net + excluded.net,
         bets         = t.bets + excluded.bets,
         display_name = case when excluded.last_bet_at >= t.last_bet_at then excluded.display_name else t.display_name end,
         subteam      = case when excluded.last_bet_at >= t.last_bet_at then excluded.subteam      else t.subteam      end,
         last_bet_at  = greatest(t.last_bet_at, excluded.last_bet_at),
         updated_at   = clock_timestamp();

  select jsonb_agg(distinct jsonb_build_object('g', x.g, 'u', x.u, 'w', x.w)) into v_keys
    from (
      select o.game_id as g, o.user_id as u, date_trunc('week', o.created_at, 'UTC') as w
        from old_rows o join new_rows n on n.id = o.id
       where o.status = 'settled'
         and (n.status <> 'settled'
              or n.payout is distinct from o.payout or n.stake is distinct from o.stake
              or n.game_id is distinct from o.game_id or n.user_id is distinct from o.user_id
              or n.created_at is distinct from o.created_at
              or n.display_name is distinct from o.display_name or n.subteam is distinct from o.subteam)
      union
      select n.game_id, n.user_id, date_trunc('week', n.created_at, 'UTC')
        from old_rows o join new_rows n on n.id = o.id
       where o.status = 'settled' and n.status = 'settled'
         and (n.game_id is distinct from o.game_id or n.user_id is distinct from o.user_id
              or n.created_at is distinct from o.created_at)
      union   -- the id itself was rewritten: no pair to compare, so count both sides again
      select o.game_id, o.user_id, date_trunc('week', o.created_at, 'UTC')
        from old_rows o where o.status = 'settled' and not exists (select 1 from new_rows n where n.id = o.id)
      union
      select n.game_id, n.user_id, date_trunc('week', n.created_at, 'UTC')
        from new_rows n where n.status = 'settled' and not exists (select 1 from old_rows o where o.id = n.id)
    ) x;
  if v_keys is not null then
    perform games.money_totals_rebuild(v_keys);
  end if;
  return null;
end;
$function$;

revoke all on function games.money_totals_on_update() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION games.money_totals_on_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_keys jsonb;
begin
  select jsonb_agg(distinct jsonb_build_object('g', o.game_id, 'u', o.user_id,
                                               'w', date_trunc('week', o.created_at, 'UTC'))) into v_keys
    from old_rows o where o.status = 'settled';
  if v_keys is not null then
    perform games.money_totals_rebuild(v_keys);
  end if;
  return null;
end;
$function$;

revoke all on function games.money_totals_on_delete() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION games.money_totals_on_truncate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from games.money_totals where true;   -- the API sessions refuse a DELETE without WHERE
  return null;
end;
$function$;

revoke all on function games.money_totals_on_truncate() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION pdm.admin_update_user(p_target uuid, p_display_name text, p_subteam text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pdm', 'public', 'auth'
AS $function$
declare
  v_target_role text;
  v_old_subteam text;
begin
  if not (pdm.is_global_admin() or pm.has_capability(auth.uid(), 'org.grant_roles', null)) then
    raise exception 'not authorized';
  end if;
  if p_target is null then raise exception 'target required'; end if;

  -- Owner-account guard: only the owner may edit the owner account.
  select role into v_target_role
    from pdm.user_roles
   where user_id = p_target and vault_id is null;
  if v_target_role = 'owner' and not pdm.is_owner() then
    raise exception 'only the owner can edit the owner account';
  end if;
  -- Admin-tier guard (legacy admin OR capability admin): owner only.
  if pdm.admin_is_admin_tier(p_target) and not pdm.is_owner() then
    raise exception 'only the owner can edit an admin';
  end if;

  select u.raw_user_meta_data->>'subteam' into v_old_subteam
    from auth.users u where u.id = p_target;

  update auth.users
    set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
      || jsonb_build_object('display_name', p_display_name, 'subteam', p_subteam)
    where id = p_target;
  if not found then raise exception 'user not found'; end if;

  -- Casino chips follow the subteam an admin SETS, never the metadata itself:
  -- a save that leaves the subteam as it was does not move them.
  if coalesce(nullif(p_subteam, ''), 'Unassigned') is distinct from coalesce(nullif(v_old_subteam, ''), 'Unassigned') then
    insert into games.player_subteams as ps (user_id, subteam, source, set_by, set_at)
    values (p_target, coalesce(nullif(p_subteam, ''), 'Unassigned'), 'admin', auth.uid(), now())
    on conflict (user_id) do update
       set subteam = excluded.subteam, source = 'admin', set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
end;
$function$;

drop trigger if exists money_totals_ins on games.bets;
create trigger money_totals_ins after insert on games.bets
  for each row when (new.status = 'settled') execute function games.money_totals_on_insert();
drop trigger if exists money_totals_upd on games.bets;
create trigger money_totals_upd after update on games.bets
  referencing old table as old_rows new table as new_rows for each statement execute function games.money_totals_on_update();
drop trigger if exists money_totals_del on games.bets;
create trigger money_totals_del after delete on games.bets
  referencing old table as old_rows for each statement execute function games.money_totals_on_delete();
drop trigger if exists money_totals_trunc on games.bets;
create trigger money_totals_trunc after truncate on games.bets
  for each statement execute function games.money_totals_on_truncate();

-- 3. Members only ----------------------------------------------------------------
drop policy if exists bets_read_authed on games.bets;
create policy bets_read_authed on games.bets for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists budgets_read_authed on games.budgets;
create policy budgets_read_authed on games.budgets for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists plinko_payouts_read_authed on games.plinko_payouts;
create policy plinko_payouts_read_authed on games.plinko_payouts for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists rating_sessions_read_authed on games.rating_sessions;
create policy rating_sessions_read_authed on games.rating_sessions for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists ratings_read_authed on games.ratings;
create policy ratings_read_authed on games.ratings for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists scores_read_authed on games.scores;
create policy scores_read_authed on games.scores for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists money_totals_read on games.money_totals;
create policy money_totals_read on games.money_totals for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists capabilities_read on pm.capabilities;
create policy capabilities_read on pm.capabilities for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists dashboard_layouts_read on pm.dashboard_layouts;
create policy dashboard_layouts_read on pm.dashboard_layouts for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists dashboard_photos_read on pm.dashboard_photos;
create policy dashboard_photos_read on pm.dashboard_photos for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists gcal_read on pm.gcal_events;
create policy gcal_read on pm.gcal_events for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists project_hidden_subteams_read on pm.project_hidden_subteams;
create policy project_hidden_subteams_read on pm.project_hidden_subteams for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists project_subteams_read on pm.project_subteams;
create policy project_subteams_read on pm.project_subteams for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists role_capabilities_read on pm.role_capabilities;
create policy role_capabilities_read on pm.role_capabilities for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists roles_read on pm.roles;
create policy roles_read on pm.roles for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists "admins write subsystems" on pm.subsystems;
create policy "admins write subsystems" on pm.subsystems for all to authenticated
  using (( SELECT pm.is_any_admin(( SELECT auth.uid() AS uid)) AS is_any_admin))
  with check (( SELECT pm.is_any_admin(( SELECT auth.uid() AS uid)) AS is_any_admin));
drop policy if exists "authenticated read subsystems" on pm.subsystems;
create policy "authenticated read subsystems" on pm.subsystems for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists "admins write subteam_memberships" on pm.subteam_memberships;
create policy "admins write subteam_memberships" on pm.subteam_memberships for all to authenticated
  using (( SELECT pm.is_any_admin(( SELECT auth.uid() AS uid)) AS is_any_admin))
  with check (( SELECT pm.is_any_admin(( SELECT auth.uid() AS uid)) AS is_any_admin));
drop policy if exists "authenticated read subteam_memberships" on pm.subteam_memberships;
create policy "authenticated read subteam_memberships" on pm.subteam_memberships for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists "admins write subteams" on pm.subteams;
create policy "admins write subteams" on pm.subteams for all to authenticated
  using (( SELECT pm.is_any_admin(( SELECT auth.uid() AS uid)) AS is_any_admin))
  with check (( SELECT pm.is_any_admin(( SELECT auth.uid() AS uid)) AS is_any_admin));
drop policy if exists "authenticated read subteams" on pm.subteams;
create policy "authenticated read subteams" on pm.subteams for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists seasons_read on purchasing.seasons;
create policy seasons_read on purchasing.seasons for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists settings_read on purchasing.settings;
create policy settings_read on purchasing.settings for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists runs_read_authed on sim.runs;
create policy runs_read_authed on sim.runs for select to authenticated
  using (( SELECT pm.is_org_member()));
drop policy if exists budget_log_read_authed on sim.telemetry_budget_log;
create policy budget_log_read_authed on sim.telemetry_budget_log for select to authenticated
  using (( SELECT pm.is_org_member()));

-- 4. Permission helpers ----------------------------------------------------------
revoke all on function pm._user_caps(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function pm._user_caps(uuid, uuid) to authenticated, service_role;
revoke all on function pm.can_read_pm(uuid) from public, anon, authenticated, service_role;
grant execute on function pm.can_read_pm(uuid) to authenticated;
revoke all on function pm.effective_role(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function pm.effective_role(uuid, uuid, uuid) to authenticated, service_role;
revoke all on function pm.has_capability(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function pm.has_capability(uuid, text, uuid) to authenticated, service_role;
revoke all on function pm.is_any_admin(uuid) from public, anon, authenticated, service_role;
grant execute on function pm.is_any_admin(uuid) to authenticated, service_role;
revoke all on function pm.org_team_role(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function pm.org_team_role(uuid, uuid) to authenticated, service_role;
revoke all on function pm.pdm_team_role(uuid) from public, anon, authenticated, service_role;
grant execute on function pm.pdm_team_role(uuid) to authenticated;
revoke all on function pm.user_role_in_project(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function pm.user_role_in_project(uuid, uuid) to authenticated, service_role;
revoke all on function pm.user_role_in_subteam(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function pm.user_role_in_subteam(uuid, uuid) to authenticated, service_role;

-- 5. Damaged texts --------------------------------------------------------------
create or replace function notify.status_label(p_status text)
 returns text language sql immutable
as $$
  select case p_status
    when 'not_started'  then 'Not Started'
    when 'in_progress'  then 'In Progress'
    when 'needs_review' then 'Needs Review'
    when 'blocked'      then 'Blocked'
    when 'done'         then 'Done'
    else coalesce(initcap(replace(p_status, '_', ' ')), '—')
  end;
$$;

CREATE OR REPLACE FUNCTION notify.enqueue_from_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id uuid; v_actor_email text;
  v_owner_id uuid; v_owner_email text; v_lead_email text;
  v_pid uuid; v_title text; v_target uuid; v_action text;
  v_subteam_id uuid; v_proj text; v_subteam text; v_scope text := '';
  v_lines text[] := array[]::text[];
  v_summary text; v_ckey text;
  v_old_sub text; v_new_sub text;
begin
  v_actor_id := auth.uid();
  select u.email::text into v_actor_email from auth.users u where u.id = v_actor_id;

  if tg_op = 'DELETE' then
    v_title:=OLD.title; v_pid:=OLD.project_id; v_target:=OLD.id;
    v_owner_id:=OLD.owner_id; v_subteam_id:=OLD.subteam_id; v_action:='deleted';
  elsif tg_op = 'INSERT' then
    v_title:=NEW.title; v_pid:=NEW.project_id; v_target:=NEW.id;
    v_owner_id:=NEW.owner_id; v_subteam_id:=NEW.subteam_id; v_action:='created';
  else
    v_title:=NEW.title; v_pid:=NEW.project_id; v_target:=NEW.id;
    v_owner_id:=NEW.owner_id; v_subteam_id:=NEW.subteam_id; v_action:='updated';
    if NEW.status is distinct from OLD.status then
      v_lines := v_lines || ('• Status: '||notify.status_label(OLD.status::text)||' → '||notify.status_label(NEW.status::text));
    end if;
    if NEW.owner_id is distinct from OLD.owner_id then
      v_lines := v_lines || ('• Owner: '||notify.person_name(OLD.owner_id)||' → '||notify.person_name(NEW.owner_id));
    end if;
    if NEW.due_date is distinct from OLD.due_date then
      v_lines := v_lines || ('• Due: '||coalesce(OLD.due_date::text,'none')||' → '||coalesce(NEW.due_date::text,'none'));
    end if;
    if NEW.priority is distinct from OLD.priority then
      v_lines := v_lines || ('• Priority: '||initcap(coalesce(OLD.priority::text,'none'))||' → '||initcap(coalesce(NEW.priority::text,'none')));
    end if;
    if NEW.start_date is distinct from OLD.start_date then
      v_lines := v_lines || ('• Start: '||coalesce(OLD.start_date::text,'none')||' → '||coalesce(NEW.start_date::text,'none'));
    end if;
    if NEW.type is distinct from OLD.type then
      v_lines := v_lines || ('• Type: '||initcap(coalesce(OLD.type::text,'none'))||' → '||initcap(coalesce(NEW.type::text,'none')));
    end if;
    if NEW.mrl is distinct from OLD.mrl then
      v_lines := v_lines || ('• MRL: '||coalesce(OLD.mrl::text,'none')||' → '||coalesce(NEW.mrl::text,'none'));
    end if;
    if NEW.subteam_id is distinct from OLD.subteam_id then
      select s.name into v_old_sub from pm.subteams s where s.id = OLD.subteam_id;
      select s.name into v_new_sub from pm.subteams s where s.id = NEW.subteam_id;
      v_lines := v_lines || ('• Subteam: '||coalesce(v_old_sub,'none')||' → '||coalesce(v_new_sub,'none'));
    end if;
    if NEW.subsystem_id is distinct from OLD.subsystem_id then
      v_lines := v_lines || '• Subsystem changed';
    end if;
    if NEW.title is distinct from OLD.title then
      v_lines := v_lines || ('• Renamed: "'||coalesce(OLD.title,'')||'" → "'||coalesce(NEW.title,'')||'"');
    end if;
    if NEW.description is distinct from OLD.description then
      v_lines := v_lines || '• Description edited';
    end if;
    -- Only untracked fields changed → no notification.
    if array_length(v_lines, 1) is null then return null; end if;
  end if;

  -- Scope ( — project / subteam ) appended to the headline.
  select p.name into v_proj from pm.projects p where p.id = v_pid;
  select s.name into v_subteam from pm.subteams s where s.id = v_subteam_id;
  if v_proj is not null and v_subteam is not null then v_scope := ' — '||v_proj||' / '||v_subteam;
  elsif v_proj is not null then v_scope := ' — '||v_proj;
  elsif v_subteam is not null then v_scope := ' — '||v_subteam; end if;

  -- `text` is description only — the actor/owner/lead are sent as variables.
  if v_action = 'updated' then
    v_summary := 'updated "'||coalesce(v_title,'(untitled)')||'"'||v_scope
                 || E'\n' || array_to_string(v_lines, E'\n');
  else
    v_summary := v_action||' "'||coalesce(v_title,'(untitled)')||'"'||v_scope;
  end if;

  if v_owner_id is not null then
    select u.email::text into v_owner_email from auth.users u where u.id = v_owner_id;
  end if;
  v_lead_email := notify.lead_email(v_subteam_id, v_pid);

  v_ckey := 'pm:' || v_target::text;
  insert into notify.outbox (source, project_id, actor_id, actor_email, owner_email, lead_email, action, target_type, target_id, target_name, summary, coalesce_key, send_after)
  values ('pm', v_pid, v_actor_id, v_actor_email, v_owner_email, v_lead_email, v_action, 'task', v_target, v_title, v_summary, v_ckey, now()+interval '20 seconds')
  on conflict (coalesce_key) where status = 'pending'
  do update set edit_count = notify.outbox.edit_count + 1,
                summary = excluded.summary, action = excluded.action,
                actor_id = excluded.actor_id, actor_email = excluded.actor_email,
                owner_email = excluded.owner_email, lead_email = excluded.lead_email,
                send_after = excluded.send_after;
  return null;
exception when others then return null;
end $function$;

CREATE OR REPLACE FUNCTION notify.enqueue_from_comment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id uuid; v_actor_email text;
  v_owner_id uuid; v_owner_email text; v_lead_email text;
  v_task text; v_pid uuid; v_subteam_id uuid;
  v_proj text; v_subteam text; v_scope text := '';
  v_summary text; v_ckey text; v_snip text;
begin
  v_actor_id := coalesce(NEW.author_id, auth.uid());
  select u.email::text into v_actor_email from auth.users u where u.id = v_actor_id;

  select t.title, t.project_id, t.owner_id, t.subteam_id
    into v_task, v_pid, v_owner_id, v_subteam_id
    from pm.tasks t where t.id = NEW.task_id;
  v_task := coalesce(v_task, '(task)');

  select p.name into v_proj from pm.projects p where p.id = v_pid;
  select s.name into v_subteam from pm.subteams s where s.id = v_subteam_id;
  if v_proj is not null and v_subteam is not null then v_scope := ' — '||v_proj||' / '||v_subteam;
  elsif v_proj is not null then v_scope := ' — '||v_proj;
  elsif v_subteam is not null then v_scope := ' — '||v_subteam; end if;

  v_snip := left(regexp_replace(coalesce(NEW.body, ''), '\s+', ' ', 'g'), 140);

  if NEW.kind::text = 'drawing_review' then
    v_summary := 'left a drawing review on "'||v_task||'"'||v_scope;
  else
    v_summary := 'commented on "'||v_task||'"'||v_scope
                 || case when v_snip <> '' then E'\n'||'"'||v_snip||'"' else '' end;
  end if;

  if v_owner_id is not null then
    select u.email::text into v_owner_email from auth.users u where u.id = v_owner_id;
  end if;
  v_lead_email := notify.lead_email(v_subteam_id, v_pid);

  v_ckey := 'pm-comment:'||NEW.task_id::text||':'||coalesce(v_actor_id::text, '?');
  insert into notify.outbox (source, event_id, project_id, actor_id, actor_email, owner_email, lead_email, action, target_type, target_id, target_name, summary, coalesce_key, send_after)
  values ('pm', NEW.id, v_pid, v_actor_id, v_actor_email, v_owner_email, v_lead_email, 'commented', 'comment', NEW.task_id, v_task, v_summary, v_ckey, now()+interval '20 seconds')
  on conflict (coalesce_key) where status = 'pending'
  do update set edit_count = notify.outbox.edit_count + 1,
                summary = excluded.summary, action = excluded.action, event_id = excluded.event_id,
                actor_id = excluded.actor_id, actor_email = excluded.actor_email,
                owner_email = excluded.owner_email, lead_email = excluded.lead_email,
                send_after = excluded.send_after;
  return null;
exception when others then return null;
end $function$;

CREATE OR REPLACE FUNCTION pdm.create_folder(p_vault_id uuid, p_parent_id uuid, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pdm', 'public'
AS $function$
declare
  v_caller uuid := auth.uid();
  v_name text := btrim(p_name);
  v_row pdm.folders;
begin
  if v_caller is null then raise exception 'authentication required'; end if;
  if v_name is null or v_name = '' then raise exception 'folder name required'; end if;
  -- Mirror the client's name guard (BrowseScreen): "/" would inject phantom
  -- path segments in ensureFolderHierarchy, "."/".." are traversal on disk.
  if v_name in ('.', '..') or v_name ~ '[/\\]' or v_name ~ '[\x01-\x1f]' then
    raise exception 'invalid folder name';
  end if;
  if not pdm.can_edit_in(p_vault_id) then
    raise exception 'editor or admin role required to create folders';
  end if;
  if p_parent_id is not null then
    perform 1 from pdm.folders
      where id = p_parent_id and vault_id = p_vault_id and deleted_at is null;
    if not found then raise exception 'parent folder not found'; end if;
  end if;

  -- The unique indexes admit at most ONE row (live or tombstone) per exact
  -- (vault, parent, name); the probe is case-insensitive (N4) so a
  -- case-variant reuses the existing row instead of creating a filesystem
  -- twin. LIVE rows win over tombstones (else a legacy live "chassis" +
  -- tombstone "Chassis" pair would resurrect the tombstone into a second
  -- LIVE twin — recreating the exact churn this probe exists to stop), then
  -- prefer the exact-case row among legacy variants. Two passes: losing a
  -- concurrent race in any branch falls through to a fresh lookup.
  for attempt in 1..2 loop
    select * into v_row from pdm.folders
      where vault_id = p_vault_id
        and parent_id is not distinct from p_parent_id
        and lower(name) = lower(v_name)
      order by (deleted_at is null) desc, (name = v_name) desc, id
      limit 1;

    if found then
      if v_row.deleted_at is null then
        return jsonb_build_object('folder', to_jsonb(v_row), 'created', false, 'resurrected', false);
      end if;
      -- Tombstone → resurrect the row itself; its old contents stay deleted.
      update pdm.folders
         set deleted_at = null, deleted_by = null, delete_batch = null
       where id = v_row.id and deleted_at is not null
       returning * into v_row;
      if found then
        begin
          insert into pdm.audit_log (user_id, action, target_type, target_id, payload)
            values (v_caller, 'create', 'folder', v_row.id,
              jsonb_build_object('name', v_name, 'resurrected', true));
        exception when others then null; end;
        return jsonb_build_object('folder', to_jsonb(v_row), 'created', false, 'resurrected', true);
      end if;
      -- Someone else resurrected (or hard-cleaned) it between our select and
      -- update — loop for a fresh look.
    else
      begin
        insert into pdm.folders (vault_id, parent_id, name)
          values (p_vault_id, p_parent_id, v_name)
          returning * into v_row;
        return jsonb_build_object('folder', to_jsonb(v_row), 'created', true, 'resurrected', false);
      exception when unique_violation then
        null; -- lost a concurrent create race — loop re-selects the winner
      end;
    end if;
  end loop;

  raise exception 'folder "%" is changing concurrently — try again', v_name;
end; $function$;

CREATE OR REPLACE FUNCTION pdm.delete_folder(p_folder_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pdm', 'public'
AS $function$
declare
  v_caller uuid := auth.uid();
  v_vault uuid;
  v_live_files int;
  v_batch uuid := gen_random_uuid();
  v_lock record;
begin
  if v_caller is null then raise exception 'authentication required'; end if;
  select vault_id into v_vault from pdm.folders
    where id = p_folder_id and deleted_at is null;
  if v_vault is null then raise exception 'folder not found'; end if;

  -- Subtree = the folder + every live descendant folder.
  -- Using a temp table (ON COMMIT DROP) rather than repeating the recursive
  -- CTE in each statement. Safe here because PostgREST RPCs run one call per
  -- transaction, so the temp table name can never collide within a session.
  create temp table _subtree on commit drop as
    with recursive sub as (
      select id from pdm.folders where id = p_folder_id and deleted_at is null
      union all
      select f.id from pdm.folders f join sub on f.parent_id = sub.id
        where f.deleted_at is null
    )
    select id from sub;

  select count(*) into v_live_files from pdm.files
    where folder_id in (select id from _subtree) and deleted_at is null;

  if v_live_files = 0 then
    if not pdm.can_edit_in(v_vault) then
      raise exception 'editor or admin role required to delete folders';
    end if;
  else
    if not pdm.is_admin_in(v_vault) then
      raise exception 'folder contains % file(s) — only a vault admin can delete it (or empty it first)', v_live_files;
    end if;
  end if;

  -- Capture any active locks held by OTHER users across the subtree's live files
  -- BEFORE releasing them, so we can write force-unlock attribution + audit rows
  -- (mirrors pdm.delete_file in 20260619000600).
  for v_lock in
    select l.id, l.user_id, l.file_id
    from pdm.locks l
    where l.released_at is null
      and l.user_id <> v_caller
      and l.file_id in (select id from pdm.files
                         where folder_id in (select id from _subtree)
                           and deleted_at is null)
  loop
    update pdm.locks
       set released_at       = now(),
           force_released_by = v_caller
     where id = v_lock.id;

    begin
      insert into pdm.audit_log (user_id, action, target_type, target_id, payload)
        values (
          v_caller,
          'force_unlock',
          'lock',
          v_lock.id,
          jsonb_build_object(
            'via',              'delete_folder',
            'folder_id',        p_folder_id,
            'file_id',          v_lock.file_id,
            'displaced_holder', v_lock.user_id
          )
        );
    exception when others then null; end;
  end loop;

  -- Release any remaining active locks across the subtree (i.e. the caller's own
  -- locks) — no force attribution, exactly as before.
  update pdm.locks set released_at = now()
    where released_at is null
      and file_id in (select id from pdm.files
                       where folder_id in (select id from _subtree)
                         and deleted_at is null);
  update pdm.files
     set deleted_at = now(), deleted_by = v_caller, delete_batch = v_batch
   where folder_id in (select id from _subtree) and deleted_at is null;
  update pdm.folders
     set deleted_at = now(), deleted_by = v_caller, delete_batch = v_batch
   where id in (select id from _subtree);

  begin
    insert into pdm.audit_log (user_id, action, target_type, target_id, payload)
      values (v_caller, 'delete', 'folder', p_folder_id,
        jsonb_build_object('soft', true, 'batch', v_batch, 'files', v_live_files));
  exception when others then null; end;
end; $function$;

create or replace function pm.delete_subteam(p_id uuid)
returns void language plpgsql security definer set search_path = pm, public as $$
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not pm.has_capability(auth.uid(), 'org.manage_structure', null) then
    raise exception 'not authorized to edit org structure' using errcode = '42501';
  end if;
  if exists (select 1 from pm.tasks where subteam_id = p_id) then
    raise exception 'this subteam still has tasks — reassign them first' using errcode = '42501';
  end if;
  if exists (select 1 from pm.subsystems where subteam_id = p_id) then
    raise exception 'this subteam still has subsystems — remove them first' using errcode = '42501';
  end if;
  if exists (select 1 from pm.role_memberships where subteam_id = p_id) then
    raise exception 'this subteam still has members — reassign them first' using errcode = '42501';
  end if;
  delete from pm.project_subteams where subteam_id = p_id;
  delete from pm.subteams where id = p_id;
end; $$;
