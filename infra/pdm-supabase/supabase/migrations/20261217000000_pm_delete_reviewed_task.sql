-- The desktop supplies the exact rows reviewed, including descendants for Keep.
-- This helper only locks and compares. It must see even rows hidden from the
-- caller by RLS, since FK cascades also reach those rows. No data is returned.
create schema if not exists helios_private;
revoke all on schema helios_private from public;
grant usage on schema helios_private to authenticated;

create or replace function helios_private.check_task_tree(p_id uuid, p_expected jsonb)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare
  ids uuid[];
  actual jsonb;
begin
  select array_agg((t->>'id')::uuid order by (t->>'id')::uuid)
    into ids from jsonb_array_elements(p_expected->'tasks') t;
  if (p_id = any(ids)) is not true then
    raise exception 'Missing task review.';
  end if;

  -- A new FK reference needs KEY SHARE. FOR UPDATE waits for earlier inserts
  -- and blocks later ones. Re-read in separate statements after acquiring locks.
  perform 1 from pm.tasks where id = any(ids) order by id for update;
  perform 1 from pm.task_owners where task_id = any(ids) for update;
  perform 1 from pm.task_subteams where task_id = any(ids) for update;
  perform 1 from pm.task_comments where task_id = any(ids) for update;
  perform 1 from pm.task_links where task_id = any(ids) for update;
  perform 1 from pm.task_dependencies where predecessor_id = any(ids) or successor_id = any(ids) for update;
  perform 1 from pm.build_records where task_id = any(ids) for update;

  -- Never cascade to a row outside the reviewed tree. Legacy associations
  -- without a desktop representation require a separate review.
  if exists (select from pm.tasks where parent_task_id = any(ids) and not (id = any(ids)))
    or exists (select from pm.task_comments c join pm.task_comments parent on parent.id = c.parent_comment_id
               where parent.task_id = any(ids) and c.task_id <> parent.task_id)
    or exists (select from pm.task_part_link where task_id = any(ids))
    or exists (select from pm.task_milestones where task_id = any(ids)) then
    raise exception 'There is related work outside this review. Nothing was deleted. Refresh and check the task.';
  end if;

  select jsonb_build_object(
    'tasks', (select jsonb_agg(to_jsonb(r) order by r.id) from (
      select t.id,t.project_id,t.subteam_id,t.subsystem_id,t.parent_task_id,t.title,t.description,
        t.type,t.status,t.priority,t.owner_id,t.start_date,t.due_date,t.estimate_days,t.mrl,t.on_critical_path,
        t.actual_days,t.blocked_reason,t.review_reason,t.auto_position_x,t.auto_position_y,t.manual_position_x,t.manual_position_y,
        array(select owner_id from pm.task_owners where task_id=t.id
              union select t.owner_id where t.owner_id is not null order by 1) owner_ids,
        array(select subteam_id from pm.task_subteams where task_id=t.id
              union select t.subteam_id order by 1) subteam_ids
      from pm.tasks t where t.id = any(ids)
    ) r),
    'comments', coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from (
      select id,task_id,body,kind,parent_comment_id,resolved_at from pm.task_comments where task_id = any(ids)
    ) r), '[]'),
    'links', coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from (
      select id,task_id,url,label from pm.task_links where task_id = any(ids)
    ) r), '[]'),
    'dependencies', coalesce((select jsonb_agg(to_jsonb(r) order by r.predecessor_id,r.successor_id) from (
      -- The desktop files a dependency under its predecessor's project, so a
      -- link from another season's task is never on screen. Comparing it would
      -- make its successor impossible to delete. It goes with the task, as before.
      select d.predecessor_id,d.successor_id,d.dep_type,d.lag_days from pm.task_dependencies d
      join pm.tasks p on p.id = d.predecessor_id
      where (d.predecessor_id = any(ids) or d.successor_id = any(ids))
        and p.project_id = (select project_id from pm.tasks where id = p_id)
    ) r), '[]'),
    'builds', coalesce((select jsonb_agg(to_jsonb(r) order by r.task_id) from (
      select task_id,part_file,drawing_file,drawing_review from pm.build_records where task_id = any(ids)
    ) r), '[]')
  ) into actual;
  if actual is distinct from p_expected then
    raise exception 'The tasks changed. Nothing was deleted. Refresh and review them again.';
  end if;
end;
$$;
revoke all on function helios_private.check_task_tree(uuid,jsonb) from public, anon;
grant execute on function helios_private.check_task_tree(uuid,jsonb) to authenticated;

-- Writes always run with the caller's normal task policies. A hidden child or
-- a refused root delete rolls back the entire operation, including detachment.
create or replace function pm.delete_reviewed_task(p_id uuid, p_expected jsonb, p_keep_children boolean)
returns boolean language plpgsql security invoker set search_path = pg_catalog as $$
declare
  children integer;
  detached integer;
begin
  if not exists (select from pm.tasks where id = p_id)
    or exists (select from jsonb_array_elements(p_expected->'tasks') x
               where not exists (select from pm.tasks t where t.id = (x->>'id')::uuid)) then
    raise exception 'A task is no longer available. Refresh before deleting.';
  end if;
  perform helios_private.check_task_tree(p_id, p_expected);
  if p_keep_children then
    select count(*) into children from jsonb_array_elements(p_expected->'tasks') x
      where (x->>'parent_task_id')::uuid = p_id;
    update pm.tasks set parent_task_id = null where parent_task_id = p_id;
    get diagnostics detached = row_count;
    if detached <> children then
      raise exception 'Could not keep every subtask. Nothing was deleted.';
    end if;
  end if;
  delete from pm.tasks where id = p_id;
  if not found then
    raise exception 'Permission denied. Nothing was deleted.';
  end if;
  return true;
end;
$$;
revoke all on function pm.delete_reviewed_task(uuid,jsonb,boolean) from public, anon;
grant execute on function pm.delete_reviewed_task(uuid,jsonb,boolean) to authenticated;
notify pgrst, 'reload schema';
