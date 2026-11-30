-- What Helios does not download by itself, for everyone on a vault: folders and
-- file formats, as {"folders": ["<folder uuid>"], "exts": ["csv", "bin"]}.
-- A left out file stays in the vault and is still fetched when someone asks.
--
-- Data-driven: vault admins set it in Vault Settings. Writes go through the
-- existing vaults_update_admin RLS policy, like archived and spotlight_file_id.
-- Additive with a default. Helios builds without the feature ignore it and keep
-- downloading; builds with it work without this column (the setting for
-- everyone is then off, and says so).
--
-- Applied 2026-11-30, with the Management API query endpoint (never `supabase db
-- push`; hosted migration history has drifted), then record the version.
alter table pdm.vaults
  add column if not exists leave_out jsonb not null default '{}'::jsonb
    check (jsonb_typeof(leave_out) = 'object');

comment on column pdm.vaults.leave_out is
  'Folders and file formats Helios does not download by itself: {"folders":[uuid],"exts":["csv"]}. Admin-changeable via the vaults UPDATE RLS policy.';
