// Putting one folder of a delete back (20261222000200), and a folder delete that is
// checked against what was agreed to (20261222000300), on the whole schema. Run it as
// full-schema.mjs says; UPTO=20261217000000 shows the state before them.
import { check, done, fullSchema, refusal } from "./full-schema.mjs";

const db = await fullSchema({ upTo: process.env.UPTO });
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), EDITOR = id(2), OTHER = id(3), VAULT = id(10);
await db.people(ADMIN, EDITOR, OTHER);
await db.query("insert into pdm.vaults (id, name, created_by) values ($1, 'Test vault', $2)", [VAULT, ADMIN]);
for (const [u, r] of [[ADMIN, "admin"], [EDITOR, "editor"], [OTHER, "editor"]]) await db.query("insert into pdm.user_roles (user_id, role, vault_id) values ($1, $2, $3)", [u, r, VAULT]);

let n = 100;
const folder = async (name, parent = null) => { const i = id(++n); await db.query("insert into pdm.folders (id, vault_id, parent_id, name) values ($1, $2, $3, $4)", [i, VAULT, parent, name]); return i; };
const file = async (name, folderId, o = {}) => { const i = id(++n); await db.query("insert into pdm.files (id, vault_id, folder_id, name, created_by, published_at) values ($1, $2, $3, $4, $5, $6)", [i, VAULT, folderId, name, o.by ?? ADMIN, o.draft ? null : "2026-12-01"]); return i; };
const lock = (f, u) => db.query("insert into pdm.locks (file_id, user_id) values ($1, $2)", [f, u]);
const live = async (...ids) => (await db.query("select id from pdm.files where id = any($1) and deleted_at is null union select id from pdm.folders where id = any($1) and deleted_at is null", [ids])).rows.length;
const del = (u, f) => db.as(u, "select pdm.pdm_delete_folder($1)", [f]);
const back = (u, f) => db.as(u, "select pdm.pdm_restore_folder_only($1)", [f]);
const reviewed = (u, f, files, held = []) => db.as(u, "select pdm.pdm_delete_reviewed_folder($1, $2, $3)", [f, files, held]);

/** Top / (Left / Deep, Right), a file in each, and one in Left deleted before all that. */
const tree = async () => {
  const top = await folder(`Top ${n}`), left = await folder("Left", top), deep = await folder("Deep", left), right = await folder("Right", top);
  const t = { top, left, deep, right, fTop: await file("t.SLDPRT", top), fLeft: await file("l.SLDPRT", left), fDeep: await file("d.SLDPRT", deep), fRight: await file("r.SLDPRT", right), before: await file("old.SLDPRT", left) };
  await db.query("update pdm.files set deleted_at = now(), deleted_by = $2 where id = $1", [t.before, ADMIN]);
  return t;
};

console.log("putting one folder back");
{
  const t = await tree();
  await del(ADMIN, t.top);
  check("the delete took everything", (await live(...Object.values(t))) === 0);
  await back(ADMIN, t.left);
  check("the folder and what is below it are back", (await live(t.left, t.deep, t.fLeft, t.fDeep)) === 4);
  check("the folder above is back, as a folder", (await live(t.top)) === 1 && (await live(t.fTop)) === 0);
  check("the one beside it is not", (await live(t.right, t.fRight)) === 0);
  check("a file deleted on its own before stays deleted", (await live(t.before)) === 0);
  const a = (await db.query("select payload from pdm.audit_log where action = 'restore' and target_id = $1", [t.left])).rows[0]?.payload;
  check("it is in the audit log", a?.only === true && a?.files === 2 && a?.folders === 2, a);
  await back(ADMIN, t.left);
  check("asked twice it changes nothing", (await live(t.right, t.fRight, t.fTop)) === 0);
  await db.as(ADMIN, "select pdm.pdm_restore_folder($1)", [t.right]);
  check("the rest of the delete still comes back together", (await live(t.right, t.fRight, t.fTop)) === 3 && (await live(t.before)) === 0);
}
{
  const t = await tree();
  await del(ADMIN, t.top);
  check("somebody else may not", /only the person who deleted it/.test(await refusal(back(EDITOR, t.left))) && (await live(t.left)) === 0);
  const e = await folder("Empty of editor"), sub = await folder("Inside", e);
  await del(EDITOR, e);
  await back(EDITOR, sub);
  check("whoever deleted it may", (await live(e, sub)) === 2);
}

console.log("deleting what was agreed to");
{
  const t = await tree();
  const all = [t.fTop, t.fLeft, t.fDeep, t.fRight];
  const late = await file("late.SLDPRT", t.deep);
  check("a file added since refuses it", /1 file\(s\) added/.test(await refusal(reviewed(ADMIN, t.top, all))) && (await live(t.top, late, ...all)) === 6);
  const code = await reviewed(ADMIN, t.top, all).then(() => null, (e) => e.code);
  check("with a code of its own", code === "PT409", code);
  await lock(t.fRight, OTHER);
  check("a check out made since refuses it", /1 checked out/.test(await refusal(reviewed(ADMIN, t.top, [...all, late]))));
  check("and stands", (await db.query("select 1 from pdm.locks where file_id = $1 and released_at is null", [t.fRight])).rows.length === 1);
  await reviewed(ADMIN, t.top, [...all, late], [t.fRight]);
  check("agreed to, it goes and ends the check out", (await live(t.top, late, ...all)) === 0 && (await db.query("select force_released_by f from pdm.locks where file_id = $1", [t.fRight])).rows[0].f === ADMIN);
}
{
  const t = await tree();
  await lock(t.fTop, ADMIN);
  await db.query("update pdm.files set deleted_at = now(), deleted_by = $2 where id = $1", [t.fRight, ADMIN]);
  await reviewed(ADMIN, t.top, [t.fTop, t.fLeft, t.fDeep, t.fRight]);
  check("a file that went away, or my own check out, is no reason to refuse", (await live(t.top)) === 0);
}
{
  const t = await tree();
  const hidden = await file("draft.SLDPRT", t.top, { draft: true, by: OTHER });
  await reviewed(ADMIN, t.top, [t.fTop, t.fLeft, t.fDeep, t.fRight]);
  check("a draft that cannot be shown does not refuse it for ever", (await live(t.top, hidden)) === 0);
}
{
  const t = await tree();
  check("an editor still cannot delete a folder with files", /only a vault admin/.test(await refusal(reviewed(EDITOR, t.top, [t.fTop, t.fLeft, t.fDeep, t.fRight]))));
}
done();
