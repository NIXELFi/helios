// The receipts of a withdrawn reimbursement (20261222000500), on the whole schema.
// Run it as full-schema.mjs says; UPTO=20261222000400 shows it before the migration.
import { check, done, fullSchema, refusal } from "./full-schema.mjs";

const db = await fullSchema({ upTo: process.env.UPTO });
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const EXEC = id(1), ME = id(2), OTHER = id(3), TEAM = id(12);
await db.people(EXEC, ME, OTHER);
await db.query("insert into pm.subteams (id, name, code, slug) values ($1, 'Test team', 'TSTM', 'tstm')", [TEAM]);
const grant = (uid, role, subteam = null) => db.query("insert into pm.role_memberships (user_id, role_id, subteam_id) select $1, id, $3 from pm.roles where key = $2", [uid, role, subteam]);
await grant(EXEC, "executive"); await grant(ME, "lead", TEAM); await grant(OTHER, "lead", TEAM);

const ask = async () => {
  const r = Number((await db.as(ME, "select finance.request_reimbursement(1000, 'Bolts') id"))[0].id);
  const path = `${r}/ab-one.png`;
  await db.as(ME, "insert into storage.objects (bucket_id, name, owner_id) values ('receipts', $1, $2)", [path, ME]);
  return { r, path };
};
const seen = async (who, path) => (await db.as(who, "select 1 from storage.objects where name = $1", [path])).length;
const remove = async (who, path) => (await db.as(who, "delete from storage.objects where name = $1 returning 1", [path])).length;

const a = await ask();
check("another member neither sees nor removes a receipt of a request", (await seen(OTHER, a.path)) + (await remove(OTHER, a.path)) === 0);
await db.as(ME, "select finance.withdraw_reimbursement($1)", [a.r]);
check("once it is withdrawn, still nobody else does", (await seen(OTHER, a.path)) + (await remove(OTHER, a.path)) === 0);
check("who uploaded it can remove it", (await remove(ME, a.path)) === 1);

const b = await ask();
await db.as(EXEC, "select finance.decide_reimbursement($1, 'approve')", [b.r]);
check("an approved one is not withdrawn", /before an exec has looked/.test(await refusal(db.as(ME, "select finance.withdraw_reimbursement($1)", [b.r]))));
check("and its receipt stays", (await remove(ME, b.path)) === 0);
await db.query("insert into storage.objects (bucket_id, name, owner_id) values ('receipts', 'odd/name.png', $1)", [ME]);
check("a file of another shape is not left over", (await remove(ME, "odd/name.png")) === 0);
done();
