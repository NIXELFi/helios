-- PM: every lead may add, change and delete milestones, also one who leads only a
-- subteam. It was admins and leads of the whole project (20261229000000).
--
-- "Leads a subteam" is the capability pm.grant_subteam_roles in any scope, as for bug
-- reports (20260714040000). The policies on pm.milestones ask this function, so only
-- it changes. No data changes. Safe to run twice.
--
-- Undo: run the function's definition in 20261229000000 again.
create or replace function pm.can_edit_milestones(p_project uuid)
returns boolean language sql stable security definer set search_path = pm, public as $$
  select coalesce(pm.effective_role((select auth.uid()), p_project, null) in ('admin', 'lead'), false)
      or (exists (select 1 from pm.projects p where p.id = p_project)
          and pm.has_any_capability('pm.grant_subteam_roles'));
$$;

revoke all on function pm.can_edit_milestones(uuid) from public, anon;
grant execute on function pm.can_edit_milestones(uuid) to authenticated, service_role;
