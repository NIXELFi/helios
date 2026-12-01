// Applies 20261202000000_pm_project_cars.sql to a throwaway PGlite (or a local
// PostgreSQL) over Supabase-shaped stubs and drives the real RPCs and RLS.
//
//   PGLITE=/abs/path/@electric-sql/pglite/dist/index.js node tests/project-cars.harness.mjs
//   PG=127.0.0.1:55417 PG_MODULE=/abs/path/node_modules/pg node tests/project-cars.harness.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const MIGRATION = readFileSync(new URL("../supabase/migrations/20261202000000_pm_project_cars.sql", import.meta.url), "utf8");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok   ${name}`); } else { fail++; console.log(`  FAIL ${name} ${detail}`); } };

let db;
if (process.env.PG) {
  const { Client } = createRequire(import.meta.url)(process.env.PG_MODULE);
  const [host, port] = process.env.PG.split(":");
  const open = async (database) => { const c = new Client({ host, port: +port, user: "postgres", database }); await c.connect(); return c; };
  const boss = await open("postgres"), name = `cars_${process.pid}`;
  await boss.query(`create database ${name} template template0`);
  await boss.query("do $$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop if not exists (select 1 from pg_roles where rolname = r) then execute 'create role ' || r; end if; end loop; end $$");
  await boss.end();
  const c = await open(name);
  db = { query: (q, p) => c.query(q, p), exec: (q) => c.query(q), end: async () => { await c.end(); const b = await open("postgres"); await b.query(`drop database ${name}`); await b.end(); } };
} else {
  const { PGlite } = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : "@electric-sql/pglite");
  db = await PGlite.create();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  db.end = async () => {};
}
console.log("  (" + (await db.query("select version() v")).rows[0].v.slice(0, 16) + ")");

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const BOSS = id(1), EDITOR = id(2), VIEWER = id(3), OUTSIDER = id(4), BOSS_BLIND = id(5);
const IC = id(21), EV = id(22), OLD = id(23), V = id(31), V2 = id(32);
const ASM = id(41), PART = id(42), TXT = id(43), GONE = id(44), DRAFT = id(45), FAR = id(46);
const sha = (c) => c.repeat(64);

await db.exec(`
  create schema auth; create schema pm; create schema pdm;
  grant usage on schema auth, pm, pdm to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant execute on function auth.uid() to public;
  create table pm.projects (id uuid primary key, name text);
  create table pm.caps (uid uuid, cap text);
  create table pdm.vaults (id uuid primary key, name text, archived boolean not null default false);
  create table pdm.user_roles (user_id uuid, role text, vault_id uuid);
  create table pdm.files (id uuid primary key, vault_id uuid, folder_id uuid, name text, latest_version_id uuid, published_at timestamptz default now(), deleted_at timestamptz);
  create table pdm.versions (id uuid primary key default gen_random_uuid(), file_id uuid, version_num int, sha256 text);
  create function pm.has_capability(uid uuid, cap text, stid uuid default null) returns boolean language sql stable security definer set search_path to 'pm' as $$ select exists (select 1 from pm.caps c where c.uid = $1 and c.cap = $2) $$;
  create function pm.is_org_member() returns boolean language sql stable security definer set search_path to 'pm','pdm' as $$ select exists (select 1 from pdm.user_roles where user_id = auth.uid()) or exists (select 1 from pm.caps where uid = auth.uid()) $$;
  create function pdm.my_vault_ids() returns setof uuid language sql stable security definer set search_path to 'pdm' as $$ select v.id from pdm.vaults v where exists (select 1 from pdm.user_roles ur where ur.user_id = auth.uid() and (ur.vault_id is null or ur.vault_id = v.id)) $$;
  create function pdm.can_edit_in(p_vault_id uuid) returns boolean language sql stable security definer set search_path to 'pdm' as $$ select exists (select 1 from pdm.user_roles where user_id = auth.uid() and role in ('owner','admin','editor') and (vault_id is null or vault_id = p_vault_id)) $$;
  revoke all on function pm.has_capability(uuid,text,uuid), pm.is_org_member(), pdm.my_vault_ids(), pdm.can_edit_in(uuid) from public;
  grant execute on function pm.has_capability(uuid,text,uuid), pm.is_org_member(), pdm.my_vault_ids(), pdm.can_edit_in(uuid) to authenticated;
  -- As hosted: a new table in pm is readable by authenticated unless taken away.
  alter default privileges in schema pm grant select on tables to authenticated;
  insert into auth.users values ('${BOSS}'),('${EDITOR}'),('${VIEWER}'),('${OUTSIDER}'),('${BOSS_BLIND}');
  insert into pm.projects values ('${IC}','one'),('${EV}','two'),('${OLD}','three');
  insert into pm.caps values ('${BOSS}','org.manage_structure'),('${BOSS_BLIND}','org.manage_structure');
  insert into pdm.vaults values ('${V}','now',false),('${V2}','old',true);
  insert into pdm.user_roles values ('${BOSS}','viewer',null),('${EDITOR}','editor','${V}'),('${VIEWER}','viewer',null);
  insert into pdm.files (id, vault_id, name, published_at, deleted_at) values
    ('${ASM}','${V}','car.SLDASM',now(),null),('${PART}','${V}','block.sldprt',now(),null),('${TXT}','${V}','notes.txt',now(),null),
    ('${GONE}','${V}','gone.sldasm',now(),now()),('${DRAFT}','${V}','draft.sldasm',null,null),('${FAR}','${V2}','old car.sldasm',now(),null);
`);
const version = async (file, n, s, latest = true) => { const r = await db.query("insert into pdm.versions (file_id, version_num, sha256) values ($1,$2,$3) returning id", [file, n, s]); if (latest) await db.query("update pdm.files set latest_version_id = $2 where id = $1", [file, r.rows[0].id]); };
await version(ASM, 1, sha("a")); await version(ASM, 2, sha("b")); await version(PART, 1, sha("c")); await version(FAR, 1, sha("d"));

await db.exec(MIGRATION);
await db.exec(MIGRATION);
check("applies twice", true);

// One person asks, as PostgREST would: their role, their id, one transaction.
const as = async (who, q, p = []) => {
  await db.query("begin");
  try {
    await db.query(`set local role ${who ? "authenticated" : "anon"}`);
    await db.query("select set_config('test.uid', $1, true)", [who ?? ""]);
    const r = await db.query(q, p);
    await db.query("commit");
    return { rows: r.rows };
  } catch (e) { await db.query("rollback"); return { error: e.message, code: e.code }; }
};
const setCar = (who, car, file) => as(who, "select pm.set_project_car($1,$2)", [car, file]);
const put = async (who, car, file, s, png, kind = "cutout") => { const r = await as(who, "select pm.set_project_car_picture($1,$2,$3,$4,$5) ok", [car, file, s, png, kind]); return r.error ? r : { ...r, ok: r.rows[0].ok }; };
const row = async (car) => (await db.query("select * from pm.project_cars where project_id = $1", [car])).rows[0];

const crcT = [...Array(256)].map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8 + b.length); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), 4 + b.length); return o; };
const png = (w, h, pad = 0) => { const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih.set([8, 6, 0, 0, 0], 8); return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ih), chunk("IDAT", deflateSync(Buffer.alloc((w * 4 + 1) * Math.min(h, 64)))), ...(pad ? [chunk("teXt", Buffer.alloc(pad))] : []), chunk("IEND", Buffer.alloc(0))]).toString("base64"); };
const P1 = png(40, 30), P2 = png(41, 30);

// Who may point.
check("an editor may not point a car at a file", (await setCar(EDITOR, IC, ASM)).code === "42501");
check("a viewer may not", (await setCar(VIEWER, IC, ASM)).code === "42501");
check("anon has no execute", (await setCar(null, IC, ASM)).code === "42501");
check("a car that is not there", (await setCar(BOSS, id(99), ASM)).code === "P0002");
check("a file that is not there", (await setCar(BOSS, IC, id(98))).code === "P0002");
check("a deleted file", /Deleted list/.test((await setCar(BOSS, IC, GONE)).error));
check("a private draft is not there", (await setCar(BOSS, IC, DRAFT)).code === "P0002");
check("not a model", /assembly or part/.test((await setCar(BOSS, IC, TXT)).error));
check("no vault: no file", (await setCar(BOSS_BLIND, IC, ASM)).code === "P0002");
check("pointed", !(await setCar(BOSS, IC, ASM)).error && (await row(IC)).file_id === ASM && (await row(IC)).set_by === BOSS);
check("an archived vault is fine", !(await setCar(BOSS, OLD, FAR)).error);

// Who may put a picture, and which.
check("a viewer may not put a picture", (await put(VIEWER, IC, ASM, sha("b"), P1)).code === "42501");
check("an editor of another vault may not", (await put(EDITOR, OLD, FAR, sha("d"), P1)).code === "42501");
check("anon may not", (await put(null, IC, ASM, sha("b"), P1)).code === "42501");
check("another file", /another file/.test((await put(EDITOR, IC, PART, sha("c"), P1)).error));
check("a car nobody pointed", /another file/.test((await put(EDITOR, EV, ASM, sha("b"), P1)).error));
check("bytes that are no version", /not a version/.test((await put(EDITOR, IC, ASM, sha("e"), P1)).error));
check("another file's bytes", /not a version/.test((await put(EDITOR, IC, ASM, sha("c"), P1)).error));
for (const [what, bad, re] of [["not base64", "%%%", /base64/], ["empty", "", /usable/], ["null", null, /400 KB/], ["a JPEG", Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.alloc(100)]).toString("base64"), /usable/], ["an SVG", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'>" + " ".repeat(40)).toString("base64"), /usable/], ["cut off", Buffer.from(P1, "base64").subarray(0, -20).toString("base64"), /usable/], ["3000 wide", png(3000, 4), /usable/], ["65536 wide", png(65536 + 4, 1), /usable/], ["no height", png(4, 0), /usable/], ["410 KB", png(40, 30, 410 * 1024), /400 KB/], ["2 MB", png(40, 30, 2 << 20), /400 KB/]])
  { const r = await put(EDITOR, IC, ASM, sha("b"), bad); check(`refuses ${what}`, re.test(r.error ?? ""), r.error ?? "taken"); }
check("unknown kind", /kind/.test((await put(EDITOR, IC, ASM, sha("b"), P1, "sheet")).error));
check("nothing was kept by any of it", (await row(IC)).picture === null);
check("399 KB is fine", (await put(EDITOR, IC, ASM, sha("a"), png(40, 30, 399 * 1024))).ok === true);
check("an editor puts the newest", (await put(EDITOR, IC, ASM, sha("b").toUpperCase(), P1)).ok === true && (await row(IC)).picture === P1 && (await row(IC)).picture_sha === sha("b"));
check("never back to an older one", (await put(EDITOR, IC, ASM, sha("a"), P2)).ok === false && (await row(IC)).picture === P1);
check("the newest is not replaced by an editor", (await put(EDITOR, IC, ASM, sha("b"), P2)).ok === false && (await row(IC)).picture === P1);
check("but is by who manages the structure", (await put(BOSS, IC, ASM, sha("b"), P2, "plain")).ok === true && (await row(IC)).picture === P2 && (await row(IC)).picture_kind === "plain");
check("who may not go back to an older one either", (await put(BOSS, IC, ASM, sha("a"), P1)).ok === false);
await version(ASM, 3, sha("f"));
check("the old picture stays until a new one comes", (await row(IC)).picture === P2);
check("a newer version", (await put(EDITOR, IC, ASM, sha("f"), P1)).ok === true);
await version(ASM, 4, sha("b"));
check("an old version restored is newer", (await put(EDITOR, IC, ASM, sha("b"), P2)).ok === true && (await row(IC)).picture_sha === sha("b"));

check("the same file keeps the picture", !(await setCar(BOSS, IC, ASM)).error && (await row(IC)).picture === P2);
check("another file clears it", !(await setCar(BOSS, IC, PART)).error && (await row(IC)).picture === null && (await row(IC)).picture_sha === null);
check("a late upload of the old file is refused", /another file/.test((await put(EDITOR, IC, ASM, sha("b"), P1)).error));
await put(EDITOR, IC, PART, sha("c"), P1);
check("the drawing clears it", !(await setCar(BOSS, IC, null)).error && (await row(IC)).picture === null && (await row(IC)).file_id === null);

// Reading and writing around the functions.
check("a member reads", (await as(VIEWER, "select * from pm.project_cars")).rows.length === 2);
check("somebody with no role reads nothing", (await as(OUTSIDER, "select * from pm.project_cars")).rows.length === 0);
check("anon may not read", (await as(null, "select * from pm.project_cars")).code === "42501");
for (const q of ["insert into pm.project_cars (project_id) values ('" + EV + "')", "update pm.project_cars set picture = null", "delete from pm.project_cars"]) check(`no direct ${q.slice(0, 6)}`, (await as(BOSS, q)).code === "42501");
const g = (await db.query("select bool_or(has_function_privilege('anon', p.oid, 'execute')) a, bool_and(has_function_privilege('authenticated', p.oid, 'execute')) b, bool_and(p.prosecdef and p.proconfig = array['search_path=\"\"']) c, count(*)::int n from pg_proc p where p.proname in ('set_project_car','set_project_car_picture')")).rows[0];
check("grants and search_path", g.a === false && g.b === true && g.c === true && g.n === 2, JSON.stringify(g));

// What goes away.
await setCar(BOSS, IC, ASM);
await db.query("delete from pdm.files where id = $1", [ASM]);
check("a purged file leaves the drawing", (await row(IC)).file_id === null);
await db.query("delete from pm.projects where id = $1", [OLD]);
check("a deleted car takes its row", (await row(OLD)) === undefined);

const back = /-- ROLLBACK[^\n]*\n([\s\S]*?commit;)/.exec(MIGRATION)[1].replace(/^--/gm, "");
await db.exec(back);
check("rolls back", (await db.query("select to_regclass('pm.project_cars') t")).rows[0].t === null);
await db.exec(MIGRATION);
check("and comes back", (await db.query("select to_regclass('pm.project_cars') t")).rows[0].t !== null);

await db.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
