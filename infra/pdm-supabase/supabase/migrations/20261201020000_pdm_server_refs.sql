-- Part references, read on the server from the stored files (edge function
-- vault-refs), so nobody has to have a file to know what uses it.
--
-- pdm.refs keeps its meaning: what a version is made of. The assemblies a part was
-- modelled in are something else (the part names them, it is not made of them) and
-- go to a table of their own, so builds that do not know it are not told that a
-- part "uses" an assembly.
--
-- Applied 2026-11-30. Additive. Without it Helios reads what is on the computer.

create table if not exists pdm.context_refs (
  part_version_id  uuid not null references pdm.versions(id) on delete cascade,
  assembly_name    text not null,
  assembly_file_id uuid references pdm.files(id) on delete set null,
  primary key (part_version_id, assembly_name)
);
create index if not exists context_refs_by_assembly on pdm.context_refs (assembly_file_id);
alter table pdm.context_refs enable row level security;
drop policy if exists context_refs_read on pdm.context_refs;
create policy context_refs_read on pdm.context_refs for select to authenticated
  using (pdm.version_vault_id(part_version_id) in (select pdm.my_vault_ids()));
revoke all on pdm.context_refs from public, anon, authenticated;
grant select on pdm.context_refs to authenticated;
grant all on pdm.context_refs to service_role;

-- Which versions were looked at, and how it went. A version with no row was not.
create table if not exists pdm.ref_reads (
  version_id uuid primary key references pdm.versions(id) on delete cascade,
  status     text not null check (status in ('ok', 'unreadable', 'too_large', 'failed')),
  tries      int not null default 1,
  read_at    timestamptz not null default now()
);
alter table pdm.ref_reads enable row level security;
drop policy if exists ref_reads_read on pdm.ref_reads;
create policy ref_reads_read on pdm.ref_reads for select to authenticated
  using (pdm.version_vault_id(version_id) in (select pdm.my_vault_ids()));
revoke all on pdm.ref_reads from public, anon, authenticated;
grant select on pdm.ref_reads to authenticated;
grant all on pdm.ref_reads to service_role;

-- The next versions to read: newest of each live SolidWorks file. Archived vaults
-- are left alone. A read that failed is tried three times in all.
create or replace function pdm.next_ref_reads(p_limit int default 10)
returns table (version_id uuid, file_id uuid, vault_id uuid, name text, sha256 text, size_bytes bigint)
language sql stable security definer set search_path = pdm as $$
  select v.id, f.id, f.vault_id, f.name, v.sha256, v.size_bytes
  from pdm.files f
  join pdm.vaults x on x.id = f.vault_id
  join pdm.versions v on v.id = f.latest_version_id
  left join pdm.ref_reads r on r.version_id = v.id
  where f.deleted_at is null
    and not x.archived
    and f.name ~* '\.sld(prt|asm|drw)$'
    and (r.version_id is null or (r.status = 'failed' and r.tries < 3))
  order by (f.name ~* '\.sldprt$'), v.created_at desc
  limit least(greatest(p_limit, 1), 50);
$$;

-- Writes one version's result in one go. A result that is not 'ok' leaves what was
-- recorded before alone: not being able to read is not "no references".
create or replace function pdm.store_refs(p_version_id uuid, p_status text, p_contains jsonb, p_context jsonb)
returns void language plpgsql security definer set search_path = pdm as $$
begin
  if p_status = 'ok' then
    delete from pdm.refs where parent_version_id = p_version_id;
    insert into pdm.refs (parent_version_id, child_path_hint, child_file_id, child_version_id)
    select p_version_id, x->>'name', f.id, f.latest_version_id
    from jsonb_array_elements(coalesce(p_contains, '[]'::jsonb)) x
    left join pdm.files f on f.id = (x->>'id')::uuid and f.deleted_at is null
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
  insert into pdm.ref_reads (version_id, status) values (p_version_id, p_status)
  on conflict (version_id) do update set status = excluded.status, tries = pdm.ref_reads.tries + 1, read_at = now();
end $$;

revoke all on function pdm.next_ref_reads(int) from public, anon, authenticated;
revoke all on function pdm.store_refs(uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function pdm.next_ref_reads(int) to service_role;
grant execute on function pdm.store_refs(uuid, text, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
