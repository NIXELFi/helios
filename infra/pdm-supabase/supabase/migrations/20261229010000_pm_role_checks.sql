-- PM: two functions that did not ask whether the caller has a role at all.
--
-- 1. clone_project_as_template: the role test let NULL through. Same function, with
--    the test fixed. No client calls it, so no client may run it either.
-- 2. list_directory: members only. Same function and columns, with a WHERE. An
--    account nobody has given a role yet gets no rows instead of an error, so the
--    screens that ask for names still load.
--    The live database already had this WHERE; this puts it in the repository.
--
-- Safe to run twice. Changes no data. How to apply: README.md (never `supabase db push`).

-- 1 ----------------------------------------------------------------------------
create or replace function pm.clone_project_as_template(source_id uuid, new_name text, new_car_year integer, new_car_code text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'pm', 'public'
as $function$
declare
  new_project_id uuid;
  source_ship_date date;
begin
  -- `is distinct from`: no role is NULL, and NULL <> 'admin' is not true.
  if source_id is null or not pm.is_org_member()
     or pm.user_role_in_project(auth.uid(), source_id) is distinct from 'admin' then
    raise exception 'only project admins can clone' using errcode = '42501';
  end if;

  select ship_date into source_ship_date from pm.projects where id = source_id;

  insert into pm.projects (name, car_year, car_code, status, template_source_id, ship_date, created_by)
    values (new_name, new_car_year, new_car_code, 'active', source_id,
            (source_ship_date + interval '1 year')::date, auth.uid())
    returning id into new_project_id;

  create temp table _t_map (old_id uuid primary key, new_id uuid not null) on commit drop;

  insert into _t_map (old_id, new_id)
    select id, gen_random_uuid() from pm.tasks where project_id = source_id;

  insert into pm.tasks (
    id, project_id, subteam_id, subsystem_id, parent_task_id, title, description,
    type, status, priority, start_date, due_date, estimate_days, mrl, created_by
  )
    select
      tm.new_id, new_project_id, t.subteam_id, t.subsystem_id,
      (select new_id from _t_map where old_id = t.parent_task_id),
      t.title, t.description, t.type, 'not_started'::pm.task_status, t.priority,
      (t.start_date + interval '1 year')::date, (t.due_date + interval '1 year')::date,
      t.estimate_days, t.mrl, auth.uid()
    from pm.tasks t join _t_map tm on tm.old_id = t.id
    where t.project_id = source_id;

  insert into pm.task_dependencies (predecessor_id, successor_id, dep_type, lag_days)
    select
      (select new_id from _t_map where old_id = d.predecessor_id),
      (select new_id from _t_map where old_id = d.successor_id),
      d.dep_type, d.lag_days
    from pm.task_dependencies d
    where d.predecessor_id in (select old_id from _t_map);

  create temp table _m_map (old_id uuid primary key, new_id uuid not null) on commit drop;

  insert into _m_map (old_id, new_id)
    select id, gen_random_uuid() from pm.milestones where project_id = source_id;

  insert into pm.milestones (id, project_id, name, target_date, type, description)
    select mm.new_id, new_project_id, m.name, (m.target_date + interval '1 year')::date, m.type, m.description
    from pm.milestones m join _m_map mm on mm.old_id = m.id;

  insert into pm.task_milestones (task_id, milestone_id)
    select (select new_id from _t_map where old_id = tm.task_id),
           (select new_id from _m_map where old_id = tm.milestone_id)
    from pm.task_milestones tm
    where tm.task_id in (select old_id from _t_map);

  insert into pm.team_memberships (user_id, project_id, team_role)
    values (auth.uid(), new_project_id, 'admin');

  return new_project_id;
end;
$function$;

revoke execute on function pm.clone_project_as_template(uuid, text, integer, text) from public, anon, authenticated;

-- 2 ----------------------------------------------------------------------------
create or replace function pm.list_directory()
returns table (id uuid, name text, email text, subteam_ids uuid[])
language sql
stable
security definer
set search_path to 'pm', 'public', 'auth'
as $$
  select
    u.id,
    coalesce(nullif(u.raw_user_meta_data->>'display_name', ''), u.email::text),
    u.email::text,
    coalesce(
      (
        -- Org & Access is the LIVE source: grant_role writes pm.role_memberships
        -- (subteam_id null = org-scoped, skipped). pm.subteam_memberships is the
        -- one-shot 2026-06-17 backfill nothing writes to any more -- kept as a
        -- second source so the June seed still counts, exactly the way
        -- notify.lead_email (20260714020000) resolves leads. Reading only the
        -- legacy table would freeze the ranking at June and miss everyone
        -- granted since.
        select array_agg(c.subteam_id order by c.subteam_id)  -- UNION already de-duplicates
        from (
          select rm.subteam_id
            from pm.role_memberships rm
           where rm.user_id = u.id and rm.subteam_id is not null
          union
          select sm.subteam_id
            from pm.subteam_memberships sm
           where sm.user_id = u.id
        ) c
      ),
      '{}'::uuid[]
    )
  from auth.users u
  where (select pm.is_org_member())
     or coalesce((select auth.role()), 'service_role') = 'service_role'
  order by 2 asc;
$$;

revoke execute on function pm.list_directory() from public, anon;
grant execute on function pm.list_directory() to authenticated, service_role;
