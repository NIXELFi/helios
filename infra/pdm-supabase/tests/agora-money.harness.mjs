// The money rules of 20261222000000 (the total that goes with a price) and
// 20261222000100 (undoing an order puts its tax and shipping back), on the whole
// schema. Run it as full-schema.mjs says; UPTO=20261217000000 shows it before them.
import { readFileSync } from "node:fs";
import { check, done, fullSchema } from "./full-schema.mjs";

const db = await fullSchema({ upTo: process.env.UPTO });
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const EXEC = id(1), CFO = id(2), LEAD = id(3), CAR = id(11), TEAM = id(12);
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
await db.people(EXEC, CFO, LEAD);
await db.query("insert into pm.projects (id, name, car_year, car_code) values ($1, 'Test car', 2027, 'TST27')", [CAR]);
await db.query("insert into pm.subteams (id, name, code, slug) values ($1, 'Test team', 'TSTM', 'tstm')", [TEAM]);
const grant = (uid, role, subteam = null) => db.query("insert into pm.role_memberships (user_id, role_id, subteam_id) select $1, id, $3 from pm.roles where key = $2", [uid, role, subteam]);
await grant(EXEC, "executive"); await grant(CFO, "cfo"); await grant(LEAD, "lead", TEAM);

let n = 0;
/** A part as it stands, put there without the API: what is tested is what comes after. */
const part = async (p = {}) => {
  const r = { status: "PLANNED", quantity: 2, unit: 500, tax: null, total: null, approved: null, ...p };
  const i = await one(`insert into purchasing.items (title, status, quantity, unit_price_cents, tax_shipping_cents, total_estimate_cents, approved_at)
    values ($1, $2, $3, $4, $5, $6, $7) returning id`, [`Part ${++n}`, r.status, r.quantity, r.unit, r.tax, r.total, r.approved]);
  await db.query("insert into purchasing.item_allocations (item_id, project_id, subteam_id, percent) values ($1, $2, $3, 100)", [i.id, CAR, TEAM]);
  return i.id;
};
const now = (i) => one("select status, tax_shipping_cents::int tax, total_estimate_cents::int total, actual_total_cents::int paid from purchasing.items where id = $1", [i]);
const patch = (who, i, p) => db.as(who, "select purchasing.update_item($1, $2)", [i, JSON.stringify(p)]);

console.log("the total that goes with a price");
for (const c of JSON.parse(readFileSync(new URL("./price-total.fixture.json", import.meta.url), "utf8"))) {
  const i = await part(c.from);
  await patch(EXEC, i, c.patch);
  const got = (await now(i)).total;
  check(c.name, got === c.total, `total is ${got}, not ${c.total}`);
}
{
  const i = await part({ status: "READY", tax: 100, total: 1100 });
  await db.query("insert into purchasing.approvals (item_id, user_id, decision) values ($1, $2, 'approve')", [i, EXEC]);
  await patch(LEAD, i, { unit_price_cents: null });
  check("clearing a price on a waiting part still restarts its votes", (await one("select count(*)::int n from purchasing.approvals where item_id = $1", [i])).n === 0);
  await patch(LEAD, i, { unit_price_cents: 500, total_estimate_cents: 1100 });
  check("putting the price back puts the total back", (await now(i)).total === 1100);
}

console.log("undoing an order");
const order = (who, i, tax, paid = 2000) => db.as(who, "select purchasing.record_order_lines($1, 'A-1', 'SAE card')", [JSON.stringify([{ id: i, actual_total_cents: paid, tax_shipping_cents: tax }])]);
const undo = (i) => db.as(EXEC, "select purchasing.undo_order($1)", [[i]]);
const approved = (p) => part({ status: "APPROVED", approved: "2026-12-01", ...p });
{
  const i = await approved({ tax: 5 });
  await order(EXEC, i, 9);
  check("the order writes its own tax", (await now(i)).tax === 9);
  await undo(i);
  const x = await now(i);
  check("undo gives the old tax back", x.tax === 5 && x.status === "APPROVED" && x.paid === null, x);
}
{
  const i = await approved({ tax: null });
  await order(EXEC, i, 9); await undo(i);
  check("also when there was none", (await now(i)).tax === null, await now(i));
}
{
  const i = await approved({ tax: 5 });
  await order(EXEC, i, 9); await order(EXEC, i, 12); await undo(i);
  check("an order recorded twice gives the first one back", (await now(i)).tax === 5, await now(i));
}
{
  const i = await approved({ tax: 5 });
  await patch(EXEC, i, { tax_shipping_cents: 7 });
  await order(EXEC, i, 9); await undo(i);
  check("tax changed before the order stays changed", (await now(i)).tax === 7, await now(i));
  await order(EXEC, i, 11); await undo(i);
  check("ordered, undone and ordered again: the last order's", (await now(i)).tax === 7, await now(i));
}
{
  const i = await part({ status: "READY", tax: 5 });
  await order(CFO, i, 9); await undo(i);
  check("approved in person by the same order", (await now(i)).tax === 5, await now(i));
}
{
  const i = await approved({ tax: 5 });
  await db.as(EXEC, "select purchasing.record_order($1, 'A-2', 'SAE card')", [[i]]); await undo(i);
  check("an order that wrote no tax leaves it alone", (await now(i)).tax === 5, await now(i));
}
{
  const i = await part({ status: "ORDERED", tax: 5 });
  await undo(i);
  const x = await now(i);
  check("imported as ordered: nothing known, tax left alone", x.tax === 5 && x.status === "READY", x);
}
check("signed out nobody undoes an order", (await one("select has_function_privilege('anon', 'purchasing.undo_order(uuid[])', 'execute') y")).y === false);
check("members reach it, and it checks their role", (await one("select has_function_privilege('authenticated', 'purchasing.undo_order(uuid[])', 'execute') y")).y === true);
done();
