// How many of each part an assembly holds (20261222000400), on the whole schema. Run it
// as full-schema.mjs says; UPTO=20261222000300 shows the state before it.
import { check, done, fullSchema, refusal } from "./full-schema.mjs";

const db = await fullSchema({ upTo: process.env.UPTO });
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), EDITOR = id(2), OTHER = id(3), VAULT = id(10);
await db.people(ADMIN, EDITOR, OTHER);
await db.query("insert into pdm.vaults (id, name, created_by) values ($1, 'Test vault', $2)", [VAULT, ADMIN]);
for (const [u, r] of [[ADMIN, "admin"], [EDITOR, "editor"], [OTHER, "editor"]]) await db.query("insert into pdm.user_roles (user_id, role, vault_id) values ($1, $2, $3)", [u, r, VAULT]);

let n = 100;
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
const file = async (name) => { const i = id(++n); await db.query("insert into pdm.files (id, vault_id, name, created_by, published_at) values ($1, $2, $3, $4, now())", [i, VAULT, name, EDITOR]); return i; };
const checkIn = async (f, sha) => { await db.query("insert into pdm.locks (file_id, user_id) values ($1, $2)", [f, EDITOR]); return (await db.as(EDITOR, "select (pdm.pdm_check_in($1, $2, 1, null)).id", [f, sha.repeat(64)]))[0].id; };
const v1 = (u, v, names) => db.as(u, "select pdm.pdm_record_refs($1, $2)", [v, names]);
const v2 = (u, v, kids) => db.as(u, "select pdm.pdm_record_refs_v2($1, $2)", [v, JSON.stringify(kids)]);
const store = (v, status, kids = []) => db.query("select pdm.store_refs($1, $2, $3, '[]')", [v, status, JSON.stringify(kids)]);
const refs = async (v) => Object.fromEntries((await db.query("select child_path_hint h, quantity q, child_file_id f from pdm.refs where parent_version_id = $1 order by 1", [v])).rows.map((r) => [r.h, r]));
const read = (v) => one("select status, tries, counted_at is not null counted, virtual_parts v from pdm.ref_reads where version_id = $1", [v]);
const todo = async (fn) => (await db.query(`select version_id v from pdm.${fn}(50)`)).rows.map((r) => r.v);
const COUNTED = (v) => ({ counted: true, virtual_parts: v });

const bolt = await file("Bolt.SLDPRT"), hub = await file("Hub.SLDPRT"), asm = await file("Corner.SLDASM");
await checkIn(bolt, "a"); await checkIn(hub, "b");
const ver = await checkIn(asm, "c");

console.log("recorded at check-in");
check("a build that counts writes the counts", (await v2(EDITOR, ver, [{ name: "Bolt.SLDPRT", quantity: 4 }, { name: "Hub.SLDPRT", quantity: 0 }, { name: "Gone.SLDPRT", quantity: null }, COUNTED(2)]))[0].pdm_record_refs_v2 === 3);
let r = await refs(ver);
check("0 stays 0, not known stays not known", r["Bolt.SLDPRT"].q === 4 && r["Hub.SLDPRT"].q === 0 && r["Gone.SLDPRT"].q === null, r);
check("the files are found by name as before", r["Bolt.SLDPRT"].f === bolt && r["Gone.SLDPRT"].f === null);
check("the server still reads it", (await read(ver)).v === 2 && (await todo("next_ref_reads")).includes(ver) && !(await todo("next_ref_counts")).includes(ver), await read(ver));
await v1(EDITOR, ver, ["Bolt.SLDPRT", "Hub.SLDPRT"]);
r = await refs(ver);
check("an older build does not wipe them", r["Bolt.SLDPRT"].q === 4 && r["Hub.SLDPRT"].q === 0 && !("Gone.SLDPRT" in r), r);
check("only the author", /not authorized/.test(await refusal(v2(OTHER, ver, []))));
check("no negative count", (await refusal(v2(EDITOR, ver, [{ name: "Bolt.SLDPRT", quantity: -1 }]))) !== null && (await refs(ver))["Bolt.SLDPRT"].q === 4);

console.log("read on the server");
await store(ver, "ok", [{ name: "Bolt.SLDPRT", id: bolt }, { name: "Hub.SLDPRT", id: hub, quantity: null }]);
r = await refs(ver);
check("a reader that does not count erases nothing", r["Bolt.SLDPRT"].q === 4 && r["Hub.SLDPRT"].q === 0 && (await read(ver)).v === 2, r);
await store(ver, "ok", [{ name: "Bolt.SLDPRT", id: bolt, quantity: 6 }, { name: "Hub.SLDPRT", id: hub, quantity: 1 }, COUNTED(0)]);
r = await refs(ver);
check("one that does writes its own", r["Bolt.SLDPRT"].q === 6 && r["Hub.SLDPRT"].q === 1 && Object.keys(r).length === 2 && (await read(ver)).v === 0, r);

console.log("versions read before the counts");
const old = await checkIn(await file("Old.SLDASM"), "d");
await store(old, "ok", [{ name: "Bolt.SLDPRT", id: bolt }]);
check("it is asked for", (await todo("next_ref_counts")).join() === old && !(await todo("next_ref_reads")).includes(old));
const before = await read(old);
await store(old, "failed");
check("a try that failed leaves the reading as it was", (await read(old)).status === "ok" && (await read(old)).tries === before.tries + 1 && "Bolt.SLDPRT" in (await refs(old)), await read(old));
for (let i = 0; i < 6; i++) await store(old, "failed");
check("and is not tried without end", !(await todo("next_ref_counts")).includes(old));
await db.query("update pdm.files set name = 'Bolt M8.SLDPRT' where id = $1", [bolt]);
await store(old, "ok", [{ name: "Bolt.SLDPRT", id: null, quantity: 3 }, COUNTED(null)]);
r = await refs(old);
check("a part renamed since is still that part", r["Bolt.SLDPRT"].q === 3 && r["Bolt.SLDPRT"].f === bolt, r);
check("counted is counted", (await read(old)).counted);
check("a first reading does not take over a name somebody guessed", await (async () => { const x = await checkIn(await file("New.SLDASM"), "e"); await v1(EDITOR, x, ["Hub.SLDPRT"]); await store(x, "ok", [{ name: "Hub.SLDPRT", id: null }]); return (await refs(x))["Hub.SLDPRT"].f === null; })());

console.log("a version put back");
await checkIn(asm, "f");
await db.query("insert into pdm.locks (file_id, user_id) values ($1, $2)", [asm, EDITOR]);
const back = (await db.as(EDITOR, "select (pdm.pdm_restore_version($1, $2)).id", [asm, ver]))[0].id;
r = await refs(back);
check("takes its counts along", r["Bolt.SLDPRT"]?.q === 6 && r["Hub.SLDPRT"]?.q === 1 && (await read(back)).counted, r);
check("the owner of the file cannot call the server's functions", /permission denied/.test(await refusal(db.as(EDITOR, "select pdm.next_ref_counts(1)"))));
done();
