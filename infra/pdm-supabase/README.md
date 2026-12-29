# @helios/pdm-supabase

Supabase project that backs the Helios Vault module. Holds the `pdm` schema migrations, RLS policies, RPCs, storage bucket config, and integration tests.

## Local development

1. Install Supabase CLI: `brew install supabase/tap/supabase-beta`.
2. Start Docker Desktop.
3. From this directory: `pnpm db:start`. First run takes ~2 minutes.
4. Print local credentials: `pnpm db:status`. Copy the `anon key` and `service_role key` into `.env` (use `.env.example` as a template).
5. Run integration tests: `pnpm test`. Without Docker, `pnpm test:schema` runs the scripts that check the whole schema in PGlite.
6. Reset the database (re-applies all migrations from scratch): `pnpm db:reset`.
7. Stop the local stack: `pnpm db:stop`.

## Production deploy

**Never run `supabase db push` (or `supabase migration up`) against the live project.**
Its migration history has drifted: many migrations it already has are recorded under
another version, so they look pending and would run again.

Changing the live database needs the approval of the project's owner, each time. Then,
one migration at a time, oldest first:

1. Try it on the local database first, and call its functions there: a function's body is
   not checked until it is called.
2. Look at the live objects the migration touches (read only), and make sure it was not
   applied before. The recorded history alone does not tell.
3. Send the file's SQL, unchanged, to the Supabase Management API:
   `POST https://api.supabase.com/v1/projects/<ref>/database/query` with the body
   `{"query": "<the SQL>"}` and an access token. Never write the token to a file here.
4. Check that the new objects exist, that row level security is on for every new table,
   and that the functions can be executed only by the roles meant to (usually
   `authenticated`, not `anon` or `public`).
5. Record it, with the version from the file name:
   `insert into supabase_migrations.schema_migrations (version) values ('<version>') on conflict (version) do nothing;`

An applied migration is never edited. To change something, add a new file.

For a brand-new project only: `pnpm bootstrap:admin -- --email <email>` once, to create
the first admin.

## Layout

| Path | Purpose |
| --- | --- |
| `supabase/migrations/` | Append-only SQL migrations |
| `supabase/config.toml` | Supabase CLI local config |
| `tests/` | Vitest integration tests against the local Supabase |
| `scripts/bootstrap-admin.ts` | One-shot admin promoter |
