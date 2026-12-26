-- A folder is deleted only as it was when the person agreed to it.
--
-- The question names the files in the folder and who has any of them checked out,
-- as the last sync knew it. pdm.delete_folder then took whatever was there: a file
-- added since went too, and a check out somebody made since was ended without a word.
--
-- The desktop now sends the files and the check outs it named. What came in since
-- refuses the delete with PT409 (PostgREST answers 409) and nothing is changed, so
-- it can ask again with the new list. What went away since is no reason to refuse.
-- The delete itself, its roles and its audit rows stay those of pdm.delete_folder.
--
-- A draft nobody but its author can see (files_read) is not compared: the person
-- asking cannot be shown it, so they could never agree to it. It goes with the
-- folder, as before.

create or replace function pdm.delete_reviewed_folder(p_folder_id uuid, p_file_ids uuid[], p_held_file_ids uuid[])
returns void language plpgsql security definer set search_path to 'pdm', 'public' as $function$
declare
  v_caller uuid := auth.uid();
  v_vault  uuid;
  v_ids    uuid[];
  v_locked uuid[];
  v_new    int;
  v_held   int;
begin
  if v_caller is null then raise exception 'authentication required'; end if;
  select vault_id into v_vault from pdm.folders where id = p_folder_id and deleted_at is null;
  if v_vault is null then raise exception 'folder not found'; end if;
  if not pdm.can_edit_in(v_vault) then raise exception 'editor or admin role required to delete folders'; end if;

  -- A new file, folder or check out needs KEY SHARE on the row it points to. FOR
  -- UPDATE waits for the ones begun and holds off later ones. A folder made while
  -- waiting is only seen by reading again, so until nothing new is found.
  loop
    with recursive sub as (
      select id from pdm.folders where id = p_folder_id and deleted_at is null
      union
      select f.id from pdm.folders f join sub on f.parent_id = sub.id where f.deleted_at is null
    )
    select coalesce(array_agg(id), '{}') into v_ids from sub;
    exit when v_locked @> v_ids;
    perform 1 from pdm.folders where id = any(v_ids) order by id for update;
    v_locked := v_ids;
  end loop;
  perform 1 from pdm.files where folder_id = any(v_ids) and deleted_at is null order by id for update;

  select count(*) into v_new from pdm.files f
    where f.folder_id = any(v_ids) and f.deleted_at is null
      and (f.published_at is not null or f.created_by = v_caller)
      and not (f.id = any(coalesce(p_file_ids, '{}')));
  select count(distinct l.file_id) into v_held from pdm.locks l join pdm.files f on f.id = l.file_id
    where f.folder_id = any(v_ids) and f.deleted_at is null
      and (f.published_at is not null or f.created_by = v_caller)
      and l.released_at is null and l.user_id <> v_caller
      and not (l.file_id = any(coalesce(p_held_file_ids, '{}')));
  if v_new > 0 or v_held > 0 then
    raise exception 'The folder changed: % file(s) added and % checked out since. Nothing was deleted.', v_new, v_held
      using errcode = 'PT409';
  end if;

  perform pdm.delete_folder(p_folder_id);
end; $function$;

create or replace function pdm.pdm_delete_reviewed_folder(p_folder_id uuid, p_file_ids uuid[], p_held_file_ids uuid[])
returns void language sql security definer set search_path to 'pdm', 'public'
as $function$ select pdm.delete_reviewed_folder(p_folder_id, p_file_ids, p_held_file_ids); $function$;

revoke all on function pdm.delete_reviewed_folder(uuid, uuid[], uuid[])     from public;
revoke all on function pdm.pdm_delete_reviewed_folder(uuid, uuid[], uuid[]) from public;
grant execute on function pdm.delete_reviewed_folder(uuid, uuid[], uuid[])     to authenticated;
grant execute on function pdm.pdm_delete_reviewed_folder(uuid, uuid[], uuid[]) to authenticated;
notify pgrst, 'reload schema';
