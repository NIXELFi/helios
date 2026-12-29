-- PM: people whose access comes only from Org & Access can write what their role
-- lets them, not only tasks.
--
-- Tasks have asked pm.effective_role since 20260714030000, which knows Org &
-- Access. The write policies on milestones, pages, blocks, vendors and
-- calendar_events still asked pm.user_role_in_project (a pm.team_memberships row,
-- or else a vault role), and commenting asked pm.is_project_member (a
-- pm.team_memberships row and nothing else). So an engineer added in Org & Access
-- could edit a task but not add an event, and could not comment; neither could
-- somebody with only a vault role. The app shows them the buttons: it reads
-- pm.my_team_roles, which has asked effective_role since 20260722000000.
--
-- Who can write now:
--   pages, blocks, vendors, events   engineer and up, as for tasks
--   milestones                       admin, or lead of the PROJECT (a legacy
--                                    membership). See pm.can_edit_milestones.
--   comments                         everybody who can read the task, as themselves
-- effective_role returns at least what user_role_in_project does, so nobody loses
-- anything.
--
-- The old policies were FOR ALL, which also puts their test on every row READ. The
-- new test is dearer, so these are for insert, update and delete only. Reading is
-- the "members read" policies' business, and they let in everybody who can write.
--
-- Only policies and two new functions; no data changes. Applied to the live
-- database on 2026-12-29. How: README.md, "Production deploy" (never `supabase db push`).
--
-- Look first (read only):
--   -- 1. All null: it was not applied before.
--   select to_regprocedure('pm.can_write_project(uuid)'), to_regprocedure('pm.can_edit_milestones(uuid)');
--   -- 2. True: effective_role knows Org & Access (20260714030000 is live).
--   select pg_get_functiondef('pm.effective_role(uuid,uuid,uuid)'::regprocedure) like '%org_team_role%';
--   -- 3. The write policies are the ones dropped below. One under another name would stay.
--   select tablename, policyname, cmd, roles, qual, with_check from pg_policies
--    where schemaname = 'pm' and cmd <> 'SELECT'
--      and tablename in ('milestones', 'pages', 'blocks', 'vendors', 'calendar_events', 'task_comments') order by 1, 2;
--   -- 4. Person and project pairs that change. Both "lose" are 0.
--   with r as (select pm.user_role_in_project(u.id, p.id)::text was, pm.effective_role(u.id, p.id, null)::text will,
--                     pm.is_project_member(u.id, p.id) member, pm.can_read_pm(u.id) reads
--                from auth.users u cross join pm.projects p),
--        w as (select coalesce(was in ('admin','lead','engineer'), false) w0, coalesce(will in ('admin','lead','engineer'), false) w1,
--                     coalesce(was in ('admin','lead'), false) m0, coalesce(will in ('admin','lead'), false) m1, member, reads from r)
--   select count(*) filter (where w1 and not w0) gain_writes, count(*) filter (where w0 and not w1) lose_writes,
--          count(*) filter (where m1 and not m0) gain_milestones, count(*) filter (where m0 and not m1) lose_milestones,
--          count(*) filter (where reads and not member) gain_comments from w;
--
-- Undo: the old policies are in 20260602000000_pm_schema.sql; drop the new ones and
-- the two functions.

-- 1. The two questions ---------------------------------------------------------
create or replace function pm.can_write_project(p_project uuid)
returns boolean language sql stable security definer set search_path = pm, public as $$
  select coalesce(pm.effective_role((select auth.uid()), p_project, null) in ('admin', 'lead', 'engineer'), false);
$$;

-- A milestone is the whole project's. Asked without a subteam, effective_role does
-- not count somebody who leads only a subteam as a lead (they are an engineer), so
-- they cannot change milestones. To let them, this is the only place to change here.
create or replace function pm.can_edit_milestones(p_project uuid)
returns boolean language sql stable security definer set search_path = pm, public as $$
  select coalesce(pm.effective_role((select auth.uid()), p_project, null) in ('admin', 'lead'), false);
$$;

revoke all on function pm.can_write_project(uuid), pm.can_edit_milestones(uuid) from public, anon;
grant execute on function pm.can_write_project(uuid), pm.can_edit_milestones(uuid) to authenticated, service_role;

-- 2. Milestones ----------------------------------------------------------------
drop policy if exists "admins and leads write milestones" on pm.milestones;
drop policy if exists "admins and leads insert milestones" on pm.milestones;
create policy "admins and leads insert milestones" on pm.milestones for insert to authenticated
  with check (pm.can_edit_milestones(project_id));
drop policy if exists "admins and leads update milestones" on pm.milestones;
create policy "admins and leads update milestones" on pm.milestones for update to authenticated
  using (pm.can_edit_milestones(project_id))
  with check (pm.can_edit_milestones(project_id));
drop policy if exists "admins and leads delete milestones" on pm.milestones;
create policy "admins and leads delete milestones" on pm.milestones for delete to authenticated
  using (pm.can_edit_milestones(project_id));

-- 3. Pages, blocks, vendors, events --------------------------------------------
drop policy if exists "engineers+ write pages" on pm.pages;
drop policy if exists "engineers+ insert pages" on pm.pages;
create policy "engineers+ insert pages" on pm.pages for insert to authenticated
  with check (pm.can_write_project(project_id));
drop policy if exists "engineers+ update pages" on pm.pages;
create policy "engineers+ update pages" on pm.pages for update to authenticated
  using (pm.can_write_project(project_id))
  with check (pm.can_write_project(project_id));
drop policy if exists "engineers+ delete pages" on pm.pages;
create policy "engineers+ delete pages" on pm.pages for delete to authenticated
  using (pm.can_write_project(project_id));

drop policy if exists "engineers+ write blocks" on pm.blocks;
drop policy if exists "engineers+ insert blocks" on pm.blocks;
create policy "engineers+ insert blocks" on pm.blocks for insert to authenticated
  with check (pm.can_write_project((select p.project_id from pm.pages p where p.id = blocks.page_id)));
drop policy if exists "engineers+ update blocks" on pm.blocks;
create policy "engineers+ update blocks" on pm.blocks for update to authenticated
  using (pm.can_write_project((select p.project_id from pm.pages p where p.id = blocks.page_id)))
  with check (pm.can_write_project((select p.project_id from pm.pages p where p.id = blocks.page_id)));
drop policy if exists "engineers+ delete blocks" on pm.blocks;
create policy "engineers+ delete blocks" on pm.blocks for delete to authenticated
  using (pm.can_write_project((select p.project_id from pm.pages p where p.id = blocks.page_id)));

drop policy if exists "engineers+ write vendors" on pm.vendors;
drop policy if exists "engineers+ insert vendors" on pm.vendors;
create policy "engineers+ insert vendors" on pm.vendors for insert to authenticated
  with check (pm.can_write_project(project_id));
drop policy if exists "engineers+ update vendors" on pm.vendors;
create policy "engineers+ update vendors" on pm.vendors for update to authenticated
  using (pm.can_write_project(project_id))
  with check (pm.can_write_project(project_id));
drop policy if exists "engineers+ delete vendors" on pm.vendors;
create policy "engineers+ delete vendors" on pm.vendors for delete to authenticated
  using (pm.can_write_project(project_id));

drop policy if exists "engineers+ write calendar_events" on pm.calendar_events;
drop policy if exists "engineers+ insert calendar_events" on pm.calendar_events;
create policy "engineers+ insert calendar_events" on pm.calendar_events for insert to authenticated
  with check (pm.can_write_project(project_id));
drop policy if exists "engineers+ update calendar_events" on pm.calendar_events;
create policy "engineers+ update calendar_events" on pm.calendar_events for update to authenticated
  using (pm.can_write_project(project_id))
  with check (pm.can_write_project(project_id));
drop policy if exists "engineers+ delete calendar_events" on pm.calendar_events;
create policy "engineers+ delete calendar_events" on pm.calendar_events for delete to authenticated
  using (pm.can_write_project(project_id));

-- 4. Comments ------------------------------------------------------------------
-- The same test as "members read task_comments" (20260909100200). Changing and
-- deleting your own comment is as it was.
drop policy if exists "members insert task_comments" on pm.task_comments;
create policy "members insert task_comments" on pm.task_comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (
      (select pm.can_read_pm((select auth.uid())))
      or pm.is_project_member((select auth.uid()), (select t.project_id from pm.tasks t where t.id = task_comments.task_id))
    )
  );
