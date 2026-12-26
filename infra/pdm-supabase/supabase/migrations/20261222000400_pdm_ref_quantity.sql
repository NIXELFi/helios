-- How many of each part an assembly holds.
--
-- pdm.refs has one row per referenced file, so four bolts were one bolt: piece counts
-- and masses came out too low. The file lists every instance; the readers (the desktop
-- at check-in, the edge function vault-refs) now count them.
--
--   refs.quantity            instances directly in the assembly, not suppressed, in the
--                            configuration it was saved in. 0: only suppressed there or
--                            only in another configuration (still a reference: where-used
--                            keeps it). NULL: not counted, which is never "one".
--   ref_reads.counted_at     somebody looked for the counts of this version.
--   ref_reads.virtual_parts  components that live inside the assembly and are no file.
--
-- Neither the set of references nor who may write it changes. store_refs keeps its
-- signature and record_refs stays for older builds; neither forgets a count it is not
-- told. Function and migration can go live in either order: the store_refs before this
-- ignores the extra keys, and the reader works without next_ref_counts.
--
-- Elements of p_contains and p_children: {"name", "id"?, "quantity"?}, and one without a
-- name, {"counted": true, "virtual_parts": n}, that says the counts were looked for.

alter table pdm.refs add column if not exists quantity int check (quantity >= 0);
alter table pdm.ref_reads add column if not exists counted_at timestamptz;
alter table pdm.ref_reads add column if not exists virtual_parts int;

create or replace function pdm.store_refs(p_version_id uuid, p_status text, p_contains jsonb, p_context jsonb)
returns void language plpgsql security definer set search_path = pdm as $$
declare
  v_was     text;
  v_known   jsonb;
  v_marker  jsonb;
begin
  select status into v_was from pdm.ref_reads where version_id = p_version_id for update;
  -- Read well once, and now only counted again: that this went wrong does not make
  -- the first reading wrong. The try is noted, so it is not asked for without end.
  if v_was = 'ok' and p_status <> 'ok' then
    update pdm.ref_reads set tries = tries + 1, read_at = now() where version_id = p_version_id;
    return;
  end if;
  if p_status = 'ok' then
    select x into v_marker from jsonb_array_elements(coalesce(p_contains, '[]'::jsonb)) x where x ? 'counted' limit 1;
    select coalesce(jsonb_object_agg(child_path_hint, jsonb_build_object('n', quantity, 'file', child_file_id)), '{}') into v_known
      from pdm.refs where parent_version_id = p_version_id;
    delete from pdm.refs where parent_version_id = p_version_id;
    insert into pdm.refs (parent_version_id, child_path_hint, child_file_id, child_version_id, quantity)
    select p_version_id, x->>'name', f.id, f.latest_version_id, coalesce((x->>'quantity')::int, (v_known->(x->>'name')->>'n')::int)
    from jsonb_array_elements(coalesce(p_contains, '[]'::jsonb)) x
    -- Read a second time, a child renamed since is not found by the name in the file.
    -- What it was known to be is kept then.
    left join pdm.files f on f.id = coalesce((x->>'id')::uuid, case when v_was = 'ok' then (v_known->(x->>'name')->>'file')::uuid end) and f.deleted_at is null
    where coalesce(x->>'name', '') <> ''
    on conflict (parent_version_id, child_path_hint) do nothing;
    delete from pdm.context_refs where part_version_id = p_version_id;
    insert into pdm.context_refs (part_version_id, assembly_name, assembly_file_id)
    select p_version_id, x->>'name', f.id
    from jsonb_array_elements(coalesce(p_context, '[]'::jsonb)) x
    left join pdm.files f on f.id = (x->>'id')::uuid and f.deleted_at is null
    where coalesce(x->>'name', '') <> ''
    on conflict do nothing;
  end if;
  insert into pdm.ref_reads (version_id, status, counted_at, virtual_parts)
  values (p_version_id, p_status, case when v_marker is not null then now() end, (v_marker->>'virtual_parts')::int)
  on conflict (version_id) do update set status = excluded.status, tries = pdm.ref_reads.tries + 1, read_at = now(),
    counted_at = coalesce(excluded.counted_at, pdm.ref_reads.counted_at),
    virtual_parts = coalesce(excluded.virtual_parts, pdm.ref_reads.virtual_parts);
end $$;

-- Assemblies read before the counts were: newest version of each, five tries in all.
create or replace function pdm.next_ref_counts(p_limit int default 10)
returns table (version_id uuid, file_id uuid, vault_id uuid, name text, sha256 text, size_bytes bigint)
language sql stable security definer set search_path = pdm as $$
  select v.id, f.id, f.vault_id, f.name, v.sha256, v.size_bytes
  from pdm.files f
  join pdm.vaults x on x.id = f.vault_id
  join pdm.versions v on v.id = f.latest_version_id
  join pdm.ref_reads r on r.version_id = v.id
  where f.deleted_at is null
    and not x.archived
    and f.name ~* '\.sldasm$'
    and r.status = 'ok' and r.counted_at is null and r.tries < 5
  order by v.created_at desc
  limit least(greatest(p_limit, 1), 50);
$$;
revoke all on function pdm.next_ref_counts(int) from public, anon, authenticated;
grant execute on function pdm.next_ref_counts(int) to service_role;

-- As in 20260619000300, but counts it is not told about are kept.
create or replace function pdm.record_refs(
  p_parent_version_id uuid,
  p_child_hints text[]
) returns int
language plpgsql
security definer
set search_path = pdm, public
as $$
declare
  v_caller      uuid := auth.uid();
  v_vault_id    uuid;
  v_hint        text;
  v_base        text;
  v_child_file  uuid;
  v_child_ver   uuid;
  v_match_count int;
  v_written     int := 0;
  v_known       jsonb;
begin
  if v_caller is null then
    raise exception 'authentication required';
  end if;

  -- Primary path: caller is the author of the version (normal check-in flow).
  select f.vault_id into v_vault_id
  from pdm.versions v
  join pdm.files f on f.id = v.file_id
  where v.id = p_parent_version_id
    and v.author_id = v_caller;

  -- M11 fix: fallback path for imported versions (author_id IS NULL).
  -- Any authenticated vault editor or admin may record refs for an imported
  -- version.  pdm.can_edit_in() enforces the role gate.
  if v_vault_id is null then
    select f.vault_id into v_vault_id
    from pdm.versions v
    join pdm.files f on f.id = v.file_id
    where v.id = p_parent_version_id
      and v.author_id is null;

    if v_vault_id is not null then
      -- Confirm the caller has edit rights in this vault.
      if not pdm.can_edit_in(v_vault_id) then
        raise exception 'not authorized to record refs for version % (not author or not found)', p_parent_version_id;
      end if;
    end if;
  end if;

  if v_vault_id is null then
    raise exception 'not authorized to record refs for version % (not author or not found)', p_parent_version_id;
  end if;

  -- Counts are kept: a build that sends names only does not know them.
  select coalesce(jsonb_object_agg(child_path_hint, quantity), '{}') into v_known
    from pdm.refs where parent_version_id = p_parent_version_id and quantity is not null;

  -- Idempotent: clear any prior refs for this parent version, then re-insert.
  delete from pdm.refs where parent_version_id = p_parent_version_id;

  foreach v_hint in array coalesce(p_child_hints, array[]::text[]) loop
    v_base := regexp_replace(v_hint, '^.*[/\\]', '');
    if v_base is null or length(trim(v_base)) = 0 then
      continue;
    end if;

    -- Only LIVE files count toward the unique-basename rule.
    select count(*) into v_match_count
    from pdm.files
    where vault_id = v_vault_id and lower(name) = lower(v_base) and deleted_at is null;

    v_child_file := null;
    v_child_ver  := null;
    if v_match_count = 1 then
      select id, latest_version_id into v_child_file, v_child_ver
      from pdm.files
      where vault_id = v_vault_id and lower(name) = lower(v_base) and deleted_at is null;
    end if;

    insert into pdm.refs (parent_version_id, child_path_hint, child_file_id, child_version_id, quantity)
    values (p_parent_version_id, v_hint, v_child_file, v_child_ver, (v_known->>v_hint)::int)
    on conflict (parent_version_id, child_path_hint) do update
      set child_file_id    = excluded.child_file_id,
          child_version_id = excluded.child_version_id;
    v_written := v_written + 1;
  end loop;

  return v_written;
end;
$$;

-- The same for a build that counts. Who may do it is record_refs's own check.
create or replace function pdm.record_refs_v2(p_parent_version_id uuid, p_children jsonb)
returns int language plpgsql security definer set search_path = pdm, public as $$
declare
  v_written int;
  v_marker  jsonb;
begin
  v_written := pdm.record_refs(p_parent_version_id, array(
    select x->>'name' from jsonb_array_elements(coalesce(p_children, '[]'::jsonb)) x where coalesce(x->>'name', '') <> ''));
  update pdm.refs r set quantity = (x->>'quantity')::int
    from jsonb_array_elements(coalesce(p_children, '[]'::jsonb)) x
    where r.parent_version_id = p_parent_version_id and r.child_path_hint = x->>'name' and x->>'quantity' is not null;
  select x into v_marker from jsonb_array_elements(coalesce(p_children, '[]'::jsonb)) x where x ? 'counted' limit 1;
  if v_marker is not null then
    -- 'failed' with no try: the server has not read it, and still does when it is asked.
    insert into pdm.ref_reads (version_id, status, tries, counted_at, virtual_parts)
    values (p_parent_version_id, 'failed', 0, now(), (v_marker->>'virtual_parts')::int)
    on conflict (version_id) do update set counted_at = now(), virtual_parts = coalesce(excluded.virtual_parts, pdm.ref_reads.virtual_parts);
  end if;
  return v_written;
end; $$;

create or replace function pdm.pdm_record_refs_v2(p_parent_version_id uuid, p_children jsonb)
returns int language sql security definer set search_path = pdm, public
as $$ select pdm.record_refs_v2(p_parent_version_id, p_children); $$;

revoke all on function pdm.record_refs_v2(uuid, jsonb)     from public, anon;
revoke all on function pdm.pdm_record_refs_v2(uuid, jsonb) from public, anon;
grant execute on function pdm.record_refs_v2(uuid, jsonb)     to authenticated;
grant execute on function pdm.pdm_record_refs_v2(uuid, jsonb) to authenticated;

-- As in 20260619000300, but the counts go with the references.
create or replace function pdm.restore_version(p_file_id uuid, p_version_id uuid)
returns pdm.versions
language plpgsql
security definer
set search_path = pdm, public
as $$
declare
  v_caller    uuid := auth.uid();
  v_vault     uuid;
  v_lock_id   uuid;
  v_target    pdm.versions;
  v_latest_id uuid;
  v_latest_sha text;
  v_next_num  int;
  v_new       pdm.versions;
begin
  if v_caller is null then raise exception 'authentication required'; end if;

  select vault_id into v_vault from pdm.files where id = p_file_id;
  if v_vault is null then raise exception 'file not found'; end if;
  if not pdm.can_edit_in(v_vault) then
    raise exception 'editor role required to restore a version';
  end if;

  -- Caller must hold the active lock (restore IS a check-in).
  select id into v_lock_id from pdm.locks
    where file_id = p_file_id and user_id = v_caller and released_at is null for update;
  if v_lock_id is null then
    raise exception 'check the file out first — restoring a version checks in that version''s content';
  end if;

  select * into v_target from pdm.versions
    where id = p_version_id and file_id = p_file_id;
  if v_target.id is null then
    raise exception 'version % not found on file %', p_version_id, p_file_id;
  end if;

  select id, sha256 into v_latest_id, v_latest_sha
    from pdm.versions where file_id = p_file_id order by version_num desc limit 1;

  -- Already-latest content: no-op path (mirrors check_in skip-unchanged).
  if v_latest_sha is not null and lower(v_latest_sha) = lower(v_target.sha256) then
    update pdm.locks set released_at = now() where id = v_lock_id;
    insert into pdm.audit_log (user_id, action, target_type, target_id, payload)
      values (v_caller, 'restore_version', 'version', v_latest_id,
        jsonb_build_object('file_id', p_file_id, 'restored_from_version_num', v_target.version_num, 'unchanged', true));
    select * into v_new from pdm.versions where id = v_latest_id;
    return v_new;
  end if;

  select coalesce(max(version_num), 0) + 1 into v_next_num
    from pdm.versions where file_id = p_file_id;

  insert into pdm.versions (file_id, version_num, sha256, size_bytes, author_id, comment, parent_version_id, properties)
    values (p_file_id, v_next_num, v_target.sha256, v_target.size_bytes, v_caller,
            'Restored from v' || v_target.version_num
              || coalesce(' — ' || nullif(trim(v_target.comment), ''), ''),
            v_latest_id, v_target.properties)
    returning * into v_new;

  -- Copy the old version's refs forward.  Then immediately re-pin
  -- child_version_id to each child's CURRENT latest so the restored version
  -- doesn't carry stale version pointers from the past.
  insert into pdm.refs (parent_version_id, child_path_hint, child_file_id, child_version_id, quantity)
    select v_new.id, child_path_hint, child_file_id, child_version_id, quantity
    from pdm.refs where parent_version_id = v_target.id;
  -- What was counted in these bytes holds for the new version too. 'failed' with no
  -- try: the server has not read it, and still does when it is asked.
  insert into pdm.ref_reads (version_id, status, tries, counted_at, virtual_parts)
    select v_new.id, 'failed', 0, counted_at, virtual_parts
    from pdm.ref_reads where version_id = v_target.id and counted_at is not null
  on conflict (version_id) do nothing;

  -- M9 fix: update child_version_id to current latest for every live child.
  update pdm.refs r
  set child_version_id = cf.latest_version_id
  from pdm.files cf
  where r.parent_version_id = v_new.id
    and r.child_file_id = cf.id
    and cf.deleted_at is null
    and cf.latest_version_id is not null
    and cf.latest_version_id is distinct from r.child_version_id;

  -- M-2 fix (same H7 dangling-ref bug on the restore path): the copied refs
  -- carry forward whatever child_file_id the target version had.  If that child
  -- file has since been SOFT-DELETED, the copied ref would resolve into the
  -- recycle bin (a stale "resolved" pointer).  Null out both child pointers for
  -- any copied ref whose child is no longer live, matching the live-only
  -- philosophy of handle_file_deleted_at_change().
  update pdm.refs r
  set child_file_id = null,
      child_version_id = null
  from pdm.files cf
  where r.parent_version_id = v_new.id
    and r.child_file_id = cf.id
    and cf.deleted_at is not null;

  update pdm.files
     set latest_version_id = v_new.id,
         published_at = coalesce(published_at, now())
   where id = p_file_id;
  update pdm.locks set released_at = now() where id = v_lock_id;

  insert into pdm.audit_log (user_id, action, target_type, target_id, payload)
    values (v_caller, 'restore_version', 'version', v_new.id,
      jsonb_build_object('file_id', p_file_id, 'version_num', v_next_num,
                         'restored_from_version_id', p_version_id,
                         'restored_from_version_num', v_target.version_num,
                         'sha256', v_target.sha256));
  return v_new;
end; $$;

notify pgrst, 'reload schema';
