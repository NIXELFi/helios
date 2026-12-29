// 20261229010000_pm_role_checks.sql over the whole schema.
//   node tests/pm-role-checks.harness.mjs            # needs PGlite, see full-schema.mjs
//   UPTO=20261229005959 node tests/pm-role-checks.harness.mjs   # before the fix: fails
import { fullSchema } from "./full-schema.mjs";

const db = await fullSchema({ upTo: process.env.UPTO });
const [nobody, owner, viewer, orgOnly] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
await db.people(nobody, owner, viewer, orgOnly);
await db.exec(`insert into pdm.user_roles (user_id, role) values ('${owner}', 'owner'), ('${viewer}', 'viewer');
  insert into pm.projects (name, car_year, car_code, created_by) values ('S', 2027, 'S27', '${owner}');`);
const project = (await db.query("select id from pm.projects")).rows[0].id;
await db.exec(`insert into pm.role_memberships (user_id, role_id) select '${orgOnly}', id from pm.roles limit 1`);

let passed = 0, failed = 0;
const check = (name, ok) => { ok ? passed++ : failed++; console.log(`  ${ok ? "ok  " : "FAIL"} ${name}`); };
const refused = async (who, sql) => { try { await db.as(who, sql); return false; } catch (e) { return /permission denied|only project admins/.test(e.message); } };
const count = async (sql) => Number((await db.query(sql)).rows[0].n);

const before = await count("select count(*) n from pm.projects");
for (const [name, who] of [["no role", nobody], ["a viewer", viewer], ["the owner", owner]])
  for (const source of ["null", `'${project}'`])
    check(`${name} cannot clone ${source === "null" ? "nothing" : "a project"}`, await refused(who, `select pm.clone_project_as_template(${source}, 'x', 2099, 'X99')`));
check("no project was made", (await count("select count(*) n from pm.projects")) === before);
check("nobody became an admin", (await count(`select count(*) n from pm.team_memberships where team_role = 'admin' and user_id in ('${nobody}', '${viewer}')`)) === 0);

// The function's own test, for when a client is allowed to run it again.
await db.exec("grant execute on function pm.clone_project_as_template(uuid, text, integer, text) to authenticated");
check("its own test refuses no role, without a source", await refused(nobody, "select pm.clone_project_as_template(null, 'x', 2099, 'X99')"));
check("its own test refuses no role, with a source", await refused(nobody, `select pm.clone_project_as_template('${project}', 'x', 2099, 'X99')`));

const names = async (who) => { const r = await db.as(who, "select id from pm.list_directory()"); return (r.rows ?? r).length; };
check("no role gets no names", (await names(nobody)) === 0);
for (const [name, who] of [["the owner", owner], ["a viewer", viewer], ["somebody with only an Org & Access role", orgOnly]])
  check(`${name} gets everybody`, (await names(who)) === 4);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
