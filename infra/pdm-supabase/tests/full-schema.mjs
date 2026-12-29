// Every migration of the repo over Supabase-shaped stubs, in a throwaway
// PGlite: for harnesses that need the real tables, triggers and policies.
//
//   node tests/<name>.harness.mjs     # one of them
//   pnpm test:schema                  # all of them, as CI does
//
// PGlite is pinned to a build of PostgreSQL 17, the version in supabase/config.toml.
// PGLITE=/abs/path/@electric-sql/pglite/dist/index.js tries another one.
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DIR = new URL("../supabase/migrations/", import.meta.url);

/** `upTo` stops after that migration, to look at the database as it was before a fix. */
export async function fullSchema({ upTo = "99999999999999" } = {}) {
  const at = process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : import.meta.resolve("@electric-sql/pglite");
  const { PGlite } = await import(at);
  const { pgcrypto } = await import(new URL("./contrib/pgcrypto.js", at).href);
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create role supabase_admin superuser; create role authenticator; create role supabase_auth_admin; create role supabase_storage_admin; create role dashboard_user;
    create schema extensions; create schema auth; create schema storage; create schema cron; create schema net; create schema vault; create schema realtime; create schema graphql_public;
    grant usage on schema extensions, auth, storage, public to anon, authenticated, service_role;
    create extension pgcrypto with schema extensions;
    alter database template1 set search_path = public, extensions;
    set search_path = public, extensions;
    create table auth.users (id uuid primary key default gen_random_uuid(), instance_id uuid, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz, confirmed_at timestamptz, invited_at timestamptz, last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}', is_super_admin boolean, created_at timestamptz default now(), updated_at timestamptz default now(), banned_until timestamptz, deleted_at timestamptz, is_sso_user boolean default false, is_anonymous boolean default false, phone text, confirmation_token text, recovery_token text, email_change text, email_change_token_new text);
    create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz, refreshed_at timestamp, not_after timestamptz);
    create table auth.refresh_tokens (id bigserial primary key, user_id text, session_id uuid, token text, revoked boolean, created_at timestamptz default now(), updated_at timestamptz);
    create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text, identity_data jsonb, provider_id text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user::text) $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.email() returns text language sql stable as $$ select null::text $$;
    create table storage.buckets (id text primary key, name text, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text, metadata jsonb, user_metadata jsonb, path_tokens text[], version text, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now(), unique (bucket_id, name));
    alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
    grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
    create function storage.extension(name text) returns text language sql immutable as $$ select split_part(name, '.', 2) $$;
    create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
    create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, return_message text, start_time timestamptz, end_time timestamptz);
    create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values (a, b, c) on conflict (jobname) do update set command = excluded.command returning jobid $$;
    create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname = a returning true $$;
    create function cron.unschedule(a bigint) returns boolean language sql as $$ delete from cron.job where jobid = a returning true $$;
    create table net._http_response (id bigint, status_code int, content text, content_type text, headers jsonb, timed_out boolean, error_msg text, created timestamptz default now());
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
    create function net.http_get(url text, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
    create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text);
    create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(s text, n text default null, d text default '') returns uuid language sql as $$ insert into vault.secrets(name, secret, description) values (n, s, d) returning id $$;
    create function vault.update_secret(i uuid, s text default null, n text default null, d text default null) returns void language sql as $$ update vault.secrets set secret = coalesce(s, secret) where id = i $$;
    create type extensions.http_header as (field varchar, value varchar);
    create type extensions.http_response as (status int, content_type varchar, headers extensions.http_header[], content varchar);
    create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar);
    create function extensions.http(r extensions.http_request) returns extensions.http_response language sql as $$ select null::extensions.http_response $$;
    create function extensions.http_get(u varchar) returns extensions.http_response language sql as $$ select null::extensions.http_response $$;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  for (const f of readdirSync(DIR).filter((x) => x.endsWith(".sql") && x.slice(0, 14) <= upTo).sort()) {
    // Extensions a hosted project has and PGlite does not: stubbed above.
    const sql = readFileSync(new URL(f, DIR), "utf8").replace(/create extension if not exists "?(pgsodium|pg_net|pg_cron|http|supabase_vault|pgcrypto)"?[^;]*;/gi, "");
    try { await db.exec(sql); } catch (e) { throw new Error(`${f}: ${e.message}`); }
    await db.exec("reset role; set search_path = public, extensions;");
  }
  /** Runs as that person, the way the API does. */
  db.as = async (uid, q, p = [], role = "authenticated") => {
    await db.exec("begin");
    try {
      await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify({ sub: uid, role })]);
      await db.exec(`set local role ${role}`);
      const r = await db.query(q, p);
      await db.exec("commit");
      return r.rows;
    } catch (e) { await db.exec("rollback"); throw e; }
  };
  /** People to act as. The sign-up rules are not what is tested. */
  db.people = async (...ids) => {
    await db.exec("alter table auth.users disable trigger user");
    for (const x of ids) await db.query("insert into auth.users (id, email) values ($1, $2)", [x, `${x}@example.test`]);
    await db.exec("alter table auth.users enable trigger user");
  };
  return db;
}

// The bundled source PGlite prints with an error is of no use to anybody.
process.on("uncaughtException", (e) => { console.error(`${e.message}\n${e.query ?? ""}\n${(e.stack ?? "").split("\n").filter((l) => l.includes("/tests/")).join("\n")}`); process.exit(1); });

let pass = 0, fail = 0;
export const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok   ${name}`); } else { fail++; console.log(`  FAIL ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); } };
export const done = () => { console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0; };
/** The sentence a call was refused with, or null when it was not. */
export const refusal = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
