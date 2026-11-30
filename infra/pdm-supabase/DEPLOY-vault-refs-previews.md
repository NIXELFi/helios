# Deploy: part references and version pictures

Additive. Nothing in shipped Helios depends on it, and nothing breaks if only part
of it is done. Archived vaults are never read. Never use `supabase db push`: the
hosted migration history has drifted.

1. Look first (read only): `pdm.context_refs`, `pdm.ref_reads`, `pdm.store_refs`,
   `pdm.next_ref_reads` and the bucket `vault-previews` should not exist yet.
2. Apply, each as its own migration, exactly as in the files:
   - `migrations/20261201020000_pdm_server_refs.sql` (name `pdm_server_refs`)
   - `migrations/20261201010000_vault_previews_bucket.sql` (name `vault_previews_bucket`)
   Not part of this: `20261201000000_pdm_vault_leave_out.sql`. Ask before applying it.
3. Check (read only): anon and authenticated may not execute `store_refs` or
   `next_ref_reads`; authenticated may only select the two tables; row level
   security is on for both; the bucket is private and has no policy.
4. Deploy with JWT verification ON: `vault-refs` (index.ts, refs.ts) and
   `vault-preview` (index.ts, preview.ts). They use only the built in
   SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY.
5. Smoke: a call with no token is refused. Signed in as a vault admin, in the new
   look, Vault settings, Part references, Read references: let it do about 20
   files, press Stop, and check `select status, count(*) from pdm.ref_reads group by 1`.
   Mostly `ok` is right. Many `failed` or any 546 (out of memory) in the function
   logs: stop and report. Open an older version of a part: its picture appears.
6. Then run it to the end: 2,268 files in the two open vaults, about 4.7 GB read
   by the server. It can be stopped and started again.
7. Set the version recorded in `supabase_migrations.schema_migrations` as the file
   names here if they differ, and remove NOT APPLIED / NOT DEPLOYED from the files.

Undo: delete the two functions, then
`drop function pdm.store_refs(uuid,text,jsonb,jsonb), pdm.next_ref_reads(int); drop table pdm.context_refs, pdm.ref_reads;`
Rows written to `pdm.refs` are ordinary references; before this it was empty.
