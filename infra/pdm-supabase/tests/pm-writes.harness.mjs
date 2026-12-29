// Who may write what in PM (20261229000000, milestones 20261229030000), on the whole schema in PGlite. The same
// people and answers as pm-writes.test.ts, which CI runs against a real stack. Run it
// as full-schema.mjs says; UPTO=20261222000500 shows it before the migration.
import { readFileSync } from "node:fs";
import { check, done, fullSchema } from "./full-schema.mjs";

const PEOPLE = JSON.parse(readFileSync(new URL("./pm-writes.fixture.json", import.meta.url), "utf8"));
const db = await fullSchema({ upTo: process.env.UPTO });
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const CAR = id(1), OTHER_CAR = id(2), TEAM = id(3), AUTHOR = id(4);
const one = async (q, p = []) => (await db.query(q, p)).rows[0];

await db.people(AUTHOR);
for (const [p, code] of [[CAR, "TST1"], [OTHER_CAR, "TST2"]]) await db.query("insert into pm.projects (id, name, car_year, car_code) values ($1, $2, 2027, $2)", [p, code]);
await db.query("insert into pm.subteams (id, name, code, slug) values ($1, 'Test team', 'TSTM', 'tstm')", [TEAM]);
const TASK = (await one("insert into pm.tasks (project_id, subteam_id, title) values ($1, $2, 'A task') returning id", [CAR, TEAM])).id;
const PAGE = (await one("insert into pm.pages (project_id, title, order_key) values ($1, 'A page', 'a') returning id", [CAR])).id;

/** table: [its columns, their values, the column an update sets] */
const ROWS = {
  milestones: ["project_id, name, target_date, type", `'${CAR}', 'x', '2027-05-01', 'gate'`, "name"],
  pages: ["project_id, title, order_key", `'${CAR}', 'x', 'b'`, "title"],
  blocks: ["page_id, order_key, type", `'${PAGE}', 'x', 'text'`, "order_key"],
  vendors: ["project_id, name, category", `'${CAR}', 'x', 'machining'`, "name"],
  calendar_events: ["project_id, title, date", `'${CAR}', 'x', '2027-05-01'`, "title"],
};

let n = 100;
for (const who of PEOPLE) {
  const uid = who.anon ? null : id(++n);
  const role = who.anon ? "anon" : "authenticated";
  if (uid) await db.people(uid);
  if (who.org) await db.query("insert into pm.role_memberships (user_id, role_id, subteam_id) select $1, id, $3 from pm.roles where key = $2", [uid, who.org, who.subteam ? TEAM : null]);
  if (who.vault) await db.query("insert into pdm.user_roles (user_id, role) values ($1, $2)", [uid, who.vault]);
  if (who.legacy) await db.query("insert into pm.team_memberships (user_id, project_id, team_role) values ($1, $2, $3)", [uid, CAR, who.legacy]);
  if (who.legacyElsewhere) await db.query("insert into pm.team_memberships (user_id, project_id, team_role) values ($1, $2, $3)", [uid, OTHER_CAR, who.legacyElsewhere]);
  /** Rows changed; 0 when it was refused by permission. Anything else is a broken test. */
  const did = async (q) => {
    try { return (await db.as(uid, q, [], role)).length; } catch (e) {
      if (/row-level security|permission denied/.test(e.message)) return 0;
      throw e;
    }
  };
  console.log(who.name);
  for (const [table, [cols, vals, col]] of Object.entries(ROWS)) {
    const want = who.writes.includes(table) ? 1 : 0;
    const row = (await one(`insert into pm.${table} (${cols}) values (${vals}) returning id`)).id;
    const got = [
      await did(`insert into pm.${table} (${cols}) values (${vals}) returning id`),
      await did(`update pm.${table} set ${col} = 'y' where id = '${row}' returning id`),
      await did(`delete from pm.${table} where id = '${row}' returning id`),
    ];
    check(`${want ? "writes" : "cannot write"} ${table}`, got.every((x) => x === want), `insert, update, delete: ${got}`);
  }
  const comment = (author) => `insert into pm.task_comments (task_id, author_id, body) values ('${TASK}', '${author}', 'x') returning id`;
  check(who.comments ? "comments" : "cannot comment", (await did(comment(uid ?? AUTHOR))) === (who.comments ? 1 : 0));
  check("not as somebody else", (await did(comment(AUTHOR))) === 0);
  const theirs = (await one(comment(AUTHOR))).id;
  check("nor changes or deletes another's", (await did(`update pm.task_comments set body = 'y' where id = '${theirs}' returning id`)) + (await did(`delete from pm.task_comments where id = '${theirs}' returning id`)) === 0);
  if (who.comments) check("changes and deletes their own", (await did(`update pm.task_comments set body = 'y' where author_id = '${uid}' returning id`)) === 1 && (await did(`delete from pm.task_comments where author_id = '${uid}' returning id`)) === 1);
}
console.log("between projects");
{
  const uid = id(++n);
  await db.people(uid);
  await db.query("insert into pm.team_memberships (user_id, project_id, team_role) values ($1, $2, 'engineer')", [uid, CAR]);
  const page = (await one(`insert into pm.pages (${ROWS.pages[0]}) values (${ROWS.pages[1]}) returning id`)).id;
  let said = null;
  try { await db.as(uid, `update pm.pages set project_id = '${OTHER_CAR}' where id = '${page}'`); } catch (e) { said = e.message; }
  check("an engineer of one project does not move a page to another", /row-level security/.test(said ?? ""), said ?? "it moved");
}
done();
