// With pg installed, set PGHOST=127.0.0.1, PGPORT, PGUSER and PGPASSWORD
// for a disposable cluster with roles authenticated and anon. Run with
// node tests/guarded-task-delete.mjs from infra/pdm-supabase.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const { Client } = createRequire(import.meta.url)("pg");
const { PGHOST: host, PGPORT } = process.env;
const port = Number(PGPORT);
assert(host === "127.0.0.1" && Number.isInteger(port) && port > 0 && port <= 65535,
  "Explicitly set PGHOST=127.0.0.1 and PGPORT for a disposable local cluster");
const migration = readFileSync(new URL(
  "../supabase/migrations/20261217000000_pm_delete_reviewed_task.sql", import.meta.url,
), "utf8");

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ref = "uuid not null references pm.tasks(id) on delete cascade";
const fixture = `
  create schema pm;
  create table pm.tasks (
    id uuid primary key, project_id uuid default '${id(10)}', subteam_id uuid default '${id(11)}',
    subsystem_id uuid, parent_task_id uuid references pm.tasks(id) on delete cascade,
    title text not null, description text, type text default 'general',
    status text default 'backlog', priority text default 'medium', owner_id uuid,
    start_date date, due_date date, estimate_days numeric, mrl int,
    actual_days numeric, blocked_reason text, review_reason text,
    auto_position_x double precision, auto_position_y double precision,
    manual_position_x double precision, manual_position_y double precision,
    on_critical_path boolean default false, updated_at timestamptz default now()
  );
  create table pm.task_owners (task_id ${ref}, owner_id uuid, is_primary boolean);
  create table pm.task_subteams (task_id ${ref}, subteam_id uuid, is_primary boolean);
  create table pm.task_comments (id uuid primary key, task_id ${ref}, body text,
    kind text default 'general', parent_comment_id uuid references pm.task_comments(id) on delete cascade,
    resolved_at timestamptz);
  create table pm.task_links (id uuid primary key, task_id ${ref}, url text, label text);
  create table pm.task_dependencies (predecessor_id ${ref}, successor_id ${ref},
    dep_type text, lag_days numeric, primary key(predecessor_id, successor_id));
  create table pm.build_records (task_id ${ref} primary key, part_file jsonb,
    drawing_file jsonb, drawing_review text);
  create table pm.task_milestones (task_id ${ref}, milestone_id uuid);
  create table pm.task_part_link (task_id ${ref}, part_id uuid, link_type text);
  grant usage on schema pm to authenticated;
  grant select, insert, update, delete on all tables in schema pm to authenticated;
  alter table pm.tasks enable row level security;
  create policy visible on pm.tasks for select using (true);
  create policy editable on pm.tasks for update using (current_setting('test.edit') = 'yes');
  create policy removable on pm.tasks for delete using (current_setting('test.remove') = 'yes');
  insert into pm.tasks(id,title,parent_task_id,owner_id) values
    ('${id(1)}','root',null,'${id(12)}'), ('${id(2)}','child','${id(1)}',null),
    ('${id(3)}','grandchild','${id(2)}',null), ('${id(4)}','outside',null,null);
  insert into pm.task_owners values ('${id(1)}','${id(13)}',false), ('${id(1)}','${id(12)}',true);
  insert into pm.task_subteams values ('${id(1)}','${id(14)}',false);
  insert into pm.task_subteams select id,subteam_id,true from pm.tasks;
  insert into pm.task_comments(id,task_id,body) values ('${id(5)}','${id(3)}','reviewed');
  insert into pm.task_links values ('${id(6)}','${id(2)}','https://example.org',null);
  insert into pm.task_dependencies values ('${id(4)}','${id(1)}','FS',1.5), ('${id(3)}','${id(4)}','FS',0);
  insert into pm.build_records values ('${id(1)}','{"present":true}',null,'pending');
`;

const reviewed = {
  tasks: ["root", "child", "grandchild"].map((title, i) => ({
    id: id(i + 1), project_id: id(10), subteam_id: id(11), subsystem_id: null,
    parent_task_id: i ? id(i) : null, title, description: null, type: "general",
    status: "backlog", priority: "medium", owner_id: i ? null : id(12), start_date: null,
    due_date: null, estimate_days: null, mrl: null, on_critical_path: false,
    actual_days: null, blocked_reason: null, review_reason: null,
    auto_position_x: null, auto_position_y: null, manual_position_x: null, manual_position_y: null,
    owner_ids: i ? [] : [id(12), id(13)], subteam_ids: i ? [id(11)] : [id(11), id(14)],
  })),
  comments: [{
    id: id(5), task_id: id(3), body: "reviewed", kind: "general",
    parent_comment_id: null, resolved_at: null,
  }],
  links: [{ id: id(6), task_id: id(2), url: "https://example.org", label: null }],
  dependencies: [
    { predecessor_id: id(3), successor_id: id(4), dep_type: "FS", lag_days: 0 },
    { predecessor_id: id(4), successor_id: id(1), dep_type: "FS", lag_days: 1.5 },
  ],
  builds: [{ task_id: id(1), part_file: { present: true }, drawing_file: null, drawing_review: "pending" }],
};

async function exercise(db, writer) {
  await db.query(fixture);
  await db.query(migration);
  await db.query("set role authenticated; set test.edit='yes'; set test.remove='yes'");
  const remove = async keep => (await db.query(
    "select pm.delete_reviewed_task($1,$2,$3) as ok", [id(1), reviewed, keep],
  )).rows[0].ok;
  const tree = async () => (await writer.query(
    "select id,parent_task_id from pm.tasks order by id",
  )).rows.map(row => [row.id, row.parent_task_id]);
  const original = await tree();

  for (const [setting, error] of [["remove", /Permission denied/], ["edit", /keep every subtask/]]) {
    await db.query(`set test.${setting}='no'`);
    await assert.rejects(remove(true), error);
    assert.deepEqual(await tree(), original);
    await db.query(`set test.${setting}='yes'`);
  }
  console.log("ok - RLS denial and rollback of child detachment");

  // Check actual lock contention, then allow the writer to commit. The RPC
  // must re-read the affected rows and reject the stale review.
  const changed = /tasks changed/;
  const extra = /outside this review/;
  const cases = [
    [`insert into pm.tasks(id,title,parent_task_id) values ('${id(7)}','new','${id(3)}')`,
      "delete from pm.tasks where title='new'", extra],
    [`insert into pm.task_comments(id,task_id,body) values ('${id(8)}','${id(1)}','new')`,
      "delete from pm.task_comments where body='new'", changed],
    ["update pm.tasks set title='edited' where title='grandchild'",
      "update pm.tasks set title='grandchild' where title='edited'", changed],
    ["update pm.tasks set review_reason='edited' where title='child'",
      "update pm.tasks set review_reason=null where title='child'", changed],
    ["update pm.task_comments set body='edited'", "update pm.task_comments set body='reviewed'", changed],
    ["update pm.task_comments set resolved_at=now()", "update pm.task_comments set resolved_at=null", changed],
    ["update pm.task_links set label='edited'", "update pm.task_links set label=null", changed],
    ["update pm.task_dependencies set lag_days=3 where lag_days=0",
      "update pm.task_dependencies set lag_days=0 where lag_days=3", changed],
    ["update pm.build_records set drawing_review='pass'",
      "update pm.build_records set drawing_review='pending'", changed],
    [`update pm.task_owners set owner_id='${id(15)}' where not is_primary`,
      `update pm.task_owners set owner_id='${id(13)}' where not is_primary`, changed],
    [`update pm.task_subteams set subteam_id='${id(16)}' where not is_primary`,
      `update pm.task_subteams set subteam_id='${id(14)}' where not is_primary`, changed],
    [`insert into pm.task_part_link values ('${id(2)}',gen_random_uuid(),'part')`,
      "delete from pm.task_part_link", extra],
    [`insert into pm.task_milestones values ('${id(2)}',gen_random_uuid())`,
      "delete from pm.task_milestones", extra],
    [`insert into pm.task_comments values ('${id(9)}','${id(4)}','reply','general','${id(5)}',null)`,
      "delete from pm.task_comments where body='reply'", extra],
  ];
  for (const [edit, restore, error] of cases) {
    await writer.query("begin");
    assert.equal((await writer.query(edit)).rowCount, 1);
    const pending = remove(false).catch(err => err);
    let blocked = false;
    for (let i = 0; i < 150 && !blocked; i++) {
      await delay(10);
      blocked = (await writer.query(
        "select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [db.processID],
      )).rows[0].blocked;
    }
    await writer.query("commit");
    const result = await pending;
    assert.match(String(result), error, edit + " returned " + result);
    assert(blocked, "did not wait for " + edit);
    assert.equal((await writer.query(restore)).rowCount, 1);
    assert.deepEqual(await tree(), original);
    console.log("ok - pending", edit.split(" ").slice(0, 3).join(" "));
  }

  // The desktop never loads a link whose predecessor is in another project.
  await writer.query(`insert into pm.tasks(id,title,project_id) values ('${id(17)}','other season','${id(18)}');
    insert into pm.task_dependencies values ('${id(17)}','${id(1)}','FS',0)`);
  await db.query("begin");
  assert.equal(await remove(false), true);
  await db.query("rollback");
  await writer.query(`delete from pm.tasks where id='${id(17)}'`);
  assert.deepEqual(await tree(), original);
  console.log("ok - a link from another project does not block deletion");

  for (const keep of [true, false]) {
    await db.query("begin");
    assert.equal(await remove(keep), true);
    const rows = (await db.query("select id,parent_task_id from pm.tasks order by id")).rows;
    assert.deepEqual(rows.map(r => [r.id, r.parent_task_id]), keep
      ? [[id(2), null], [id(3), id(2)], [id(4), null]] : [[id(4), null]]);
    assert.equal((await db.query("select * from pm.task_comments")).rowCount, keep ? 1 : 0);
    await db.query(keep ? "rollback" : "commit");
    console.log("ok -", keep ? "keep children" : "cascade");
  }
}

const open = async database => {
  const client = new Client({ host, port, database, statement_timeout: 10000 });
  await client.connect();
  return client;
};
const name = "guard_" + randomUUID().replaceAll("-", "");
const admin = await open("postgres");
try {
  await admin.query(`create database ${name} template template0`);
  let db, writer;
  try {
    db = await open(name);
    writer = await open(name);
    await exercise(db, writer);
  } finally {
    await writer?.end();
    await db?.end();
    await admin.query(`drop database ${name}`);
  }
} finally {
  await admin.end();
}
