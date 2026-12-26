-- Putting ONE folder of a delete back, not the whole delete.
--
-- pdm.restore_folder brings back everything that went in the same delete_batch,
-- which is right for the folder that was deleted and wrong for a folder inside
-- it: asking for one subfolder brought back its parent's other files too.
--
-- pdm.restore_folder_only restores the folder, the folders below it and the files
-- in those, as far as they went in the SAME delete. A file somebody deleted on its
-- own before that stays deleted. Folders above it that are deleted come back as
-- folders only (not their files), so nothing is left without a place: the same
-- re-anchoring as pdm.restore_folder and pdm.restore_file (20260619000200).
-- Who may do it is the same rule as well. New functions only, nothing replaced.

create or replace function pdm.restore_folder_only(p_folder_id uuid)
returns void language plpgsql security definer set search_path to 'pdm', 'public' as $function$
declare
  v_caller  uuid := auth.uid();
  v_vault   uuid;
  v_deleter uuid;
  v_deleted timestamptz;
  v_batch   uuid;
  v_parent  uuid;
  v_ids     uuid[];
  v_files   int;
  v_guard   int := 0;
begin
  if v_caller is null then raise exception 'authentication required'; end if;
  select vault_id, deleted_by, deleted_at, delete_batch, parent_id
    into v_vault, v_deleter, v_deleted, v_batch, v_parent
    from pdm.folders where id = p_folder_id;
  if v_vault is null then raise exception 'folder not found'; end if;

  if not (
    pdm.is_admin_in(v_vault)
    or ( (v_deleter is not distinct from v_caller) and pdm.can_edit_in(v_vault) )
  ) then
    raise exception 'only the person who deleted it (and still has edit access), or an admin, can restore it';
  end if;

  if v_deleted is null then return; end if;  -- it is back already

  -- A folder without a batch was deleted alone: what restore_folder does is this.
  if v_batch is null then
    perform pdm.restore_folder(p_folder_id);
    return;
  end if;

  -- `union`, not `union all`: a corrupt parent_id cycle ends instead of spinning.
  with recursive sub as (
    select p_folder_id as id
    union
    select f.id from pdm.folders f join sub on f.parent_id = sub.id
      where f.deleted_at is not null and f.delete_batch = v_batch
  )
  select array_agg(id) into v_ids from sub;

  update pdm.folders set deleted_at = null, deleted_by = null, delete_batch = null
    where id = any(v_ids);
  update pdm.files set deleted_at = null, deleted_by = null, delete_batch = null
    where folder_id = any(v_ids) and deleted_at is not null and delete_batch = v_batch;
  get diagnostics v_files = row_count;

  while v_parent is not null loop
    v_guard := v_guard + 1;
    if v_guard > 10000 then
      exit;  -- defensive: folder hierarchy far deeper than possible => cycle.
    end if;
    update pdm.folders set deleted_at = null, deleted_by = null, delete_batch = null
      where id = v_parent and deleted_at is not null;
    select parent_id into v_parent from pdm.folders where id = v_parent;
  end loop;

  begin
    insert into pdm.audit_log (user_id, action, target_type, target_id, payload)
      values (v_caller, 'restore', 'folder', p_folder_id,
        jsonb_build_object('batch', v_batch, 'only', true, 'folders', cardinality(v_ids), 'files', v_files));
  exception when others then null; end;
end; $function$;

create or replace function pdm.pdm_restore_folder_only(p_folder_id uuid)
returns void language sql security definer set search_path to 'pdm', 'public'
as $function$ select pdm.restore_folder_only(p_folder_id); $function$;

revoke all on function pdm.restore_folder_only(uuid)     from public;
revoke all on function pdm.pdm_restore_folder_only(uuid) from public;
grant execute on function pdm.restore_folder_only(uuid)     to authenticated;
grant execute on function pdm.pdm_restore_folder_only(uuid) to authenticated;
notify pgrst, 'reload schema';
