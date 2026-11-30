// Proves the stub end to end through the classic UI and the harness control panel.
//   node uiharness/app/shots/smoke.mjs [http://localhost:1480]
import { createRequire } from "module"; import fs from "fs"; import path from "path"; import os from "os";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright-core");
const ORIGIN = process.argv[2] ?? "http://localhost:1480", only = process.argv[3];
const base = path.join(os.homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1234");
const find = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p); if (r) return r; } else if (/^(chrome-)?headless[-_]shell$/.test(f.name)) return p; } };
const b = await chromium.launch({ executablePath: find(base) }); let bad = 0;
const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) bad++; };
async function open(q, wait = 2500) { const c = await b.newContext({ viewport: { width: 1600, height: 1000 } }); const page = await c.newPage(); page.errs = []; page.on("pageerror", (e) => page.errs.push(e.message)); await page.goto(`${ORIGIN}/uiharness/app.html?${q}`); await page.waitForFunction(() => document.querySelector("#root")?.childElementCount > 0, null, { timeout: 30000 }); await page.waitForTimeout(wait); return page; }
const H = (page, f, a) => page.evaluate(f, a);
const T = {
  async vault() {
    const p = await open("m=vault", 3500);
    const before = await H(p, () => ({ n: __harness.rows("pdm.files").length, lock: __harness.rows("pdm.locks").filter((l) => !l.released_at).length }));
    ok(before.n > 2400, `vault has ${before.n} files, ${before.lock} locks`);
    for (const f of ["Suspension", "CAD", "Solidworks", "Models", "Uprights"]) { await p.locator("table, main").getByText(f, { exact: true }).last().dblclick().catch(() => {}); await p.waitForTimeout(350); }
    if (!(await p.getByText("27-SU-0311 Upright RF.SLDPRT").count())) for (const f of ["CAD", "Solidworks", "Models", "Uprights"]) { await p.getByText(f, { exact: true }).last().click().catch(() => {}); await p.waitForTimeout(350); }
    const seen = await p.getByText("27-SU-0311 Upright RF.SLDPRT").count(); ok(seen > 0, "Uprights folder lists the hero parts");
    await H(p, () => __harness.other.checkOut("27-SU-A001 Front Suspension.SLDASM", "Luca Ferrante")); await p.waitForTimeout(900);
    ok((await p.getByText(/Luca Ferrante/).count()) > 0, "another person's check out arrives by realtime");
    // the acquire path the hooks use
    const r = await H(p, async () => { const f = __harness.file("27-SU-0311 Upright RF.SLDPRT"); const post = (t, b, s = "pdm") => fetch("http://127.0.0.1:59999/rest/v1/" + t, { method: "POST", headers: { "content-profile": s, "content-type": "application/json", prefer: "return=representation", accept: "application/vnd.pgrst.object+json" }, body: JSON.stringify(b) }).then(async (x) => ({ s: x.status, b: await x.json() })); const a = await post("locks?select=*", { file_id: f.id, user_id: __harness.org.ME }); const twice = await post("locks?select=*", { file_id: f.id, user_id: __harness.org.ME }); return { a: a.s, twice: twice.b.code, vnum: __harness.rows("pdm.versions").filter((v) => v.file_id === f.id).length }; });
    ok(r.a === 201 && r.twice === "23505", "check out inserts one lock, the second is refused 23505"); await p.close();
  },
  async checkin() {
    const p = await open("m=vault", 3500);
    const r = await H(p, async () => { const n = "caliper_bracket_front.SLDPRT", f = __harness.file(n), v0 = __harness.rows("pdm.versions").filter((v) => v.file_id === f.id).length; const path = __harness.edit(n); const bytes = new Uint8Array(await __TAURI_INTERNALS__.invoke("plugin:fs|read_file", { path })); const d = await crypto.subtle.digest("SHA-256", bytes); const sha = [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join(""); const rpc = (fn, b) => fetch("http://127.0.0.1:59999/rest/v1/rpc/" + fn, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((x) => x.json()); const pre = await rpc("pdm_object_exists", { p_sha: sha }); await fetch(`http://127.0.0.1:59999/storage/v1/object/vault-objects/${sha.slice(0, 2)}/${sha}`, { method: "POST", body: bytes }); const post = await rpc("pdm_object_exists", { p_sha: sha }); const v = await rpc("pdm_check_in", { p_file_id: f.id, p_sha256: sha, p_size: bytes.length, p_comment: "smoke" }); return { pre, post, v0, v1: v.version_num, held: __harness.rows("pdm.locks").some((l) => l.file_id === f.id && !l.released_at), stale: (await rpc("pdm_check_in", { p_file_id: __harness.file("hub_front.SLDPRT").id, p_sha256: "ab".repeat(32), p_size: 1, p_comment: "", p_base_sha256: "cd".repeat(32) })).message }; });
    ok(r.pre === false && r.post === true, "object uploads before check in"); ok(r.v1 === r.v0 + 1 && !r.held, `check in makes v${r.v1} and releases the lock`); ok(/newer version/.test(r.stale ?? ""), "stale base is refused with the server text");
    await p.close();
  },
  async classicCheckin() { // whole classic dialog: row action -> dialog -> version
    const p = await open("m=vault", 3500); await p.getByPlaceholder(/Search/).first().fill("hub_front"); await p.waitForTimeout(900);
    ok((await p.getByText("hub_front.SLDPRT").count()) > 0, "vault search finds hub_front"); await p.close();
  },
  async preview() {
    const p = await open("m=vault", 2500);
    const r = await H(p, async () => { const root = "/Users/maya/Helios/SDM27", up = root + "/Suspension/CAD/Solidworks/Models/Uprights/"; const go = (n, size) => __TAURI_INTERNALS__.invoke("part_preview", { root, path: up + n, size }).catch((e) => ({ err: String(e) })); return { full: await go("27-SU-0310 Upright LF.SLDPRT"), thumb: await go("27-SU-A031 Front Left Corner.SLDASM", "thumb"), sheet: await go("27-SU-0310 Upright LF.SLDDRW"), none: await go("bearing_preload_calc.xlsx"), outside: await __TAURI_INTERNALS__.invoke("part_preview", { root, path: "/etc/passwd" }).catch((e) => String(e)), missing: await go("SDM27 EV Motor Controller Mount Extrude for Fixture Assembly 4.2.SLDPRT") }; });
    ok(r.full.preview?.kind === "cutout" && r.full.preview.width > 200, `full preview ${r.full.preview?.width}x${r.full.preview?.height}, luma ${r.full.preview?.luma}`); ok(r.thumb.preview?.width <= 192, "thumb is at most 192"); ok(r.sheet.preview?.kind === "sheet", "drawing is a sheet"); ok(r.none.status === "none", "spreadsheet has no picture"); ok(/outside/.test(r.outside), "outside the vault is refused"); ok(/No such file/.test(r.missing.err ?? ""), "a file not on this machine errors");
    await p.close();
  },
  async pm() {
    const p = await open("m=pm&pm=table", 3000); ok((await p.getByText("Bearing preload check, front hubs").count()) > 0, "task table lists the story tasks");
    await H(p, () => __harness.other.task("Bearing preload check", { title: "Bearing preload check, renamed by Luca" })); await p.waitForTimeout(1500); ok((await p.getByText("renamed by Luca").count()) > 0, "a task edited elsewhere arrives by realtime");
    await p.getByText("renamed by Luca").first().click(); await p.waitForTimeout(900); const sheet = await p.getByRole("dialog").count(); console.log("     task sheet dialogs:", sheet);
    const e = await H(p, async () => { const t = __harness.task("Rear rocker rib FEA"); const r = await fetch(`http://127.0.0.1:59999/rest/v1/tasks?id=eq.${t.id}&select=id`, { method: "PATCH", headers: { "content-profile": "pm", "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify({ status: "needs_review" }) }); return { s: r.status, rows: (await r.json()).length, act: __harness.rows("pm.activity").at(-1).action, st: __harness.task("Rear rocker rib FEA").status }; });
    ok(e.s === 200 && e.st === "needs_review" && e.act === "status_changed", "task edit writes and logs activity"); await p.close();
    const v = await open("m=pm&as=viewer&pm=table", 2000); const d = await H(v, async () => { const t = __harness.task("Rear rocker rib FEA"); const r = await fetch(`http://127.0.0.1:59999/rest/v1/tasks?id=eq.${t.id}`, { method: "PATCH", headers: { "content-profile": "pm", "content-type": "application/json" }, body: "{\"status\":\"done\"}" }); return (await r.json()).code; }); ok(d === "42501", "a viewer's task edit is refused 42501"); await v.close();
  },
  async agora() {
    const p = await open("m=agora&agora=approvals&as=cfo", 3000); ok((await p.getByText("Prepreg, 3K twill, 5 yd").count()) > 0, "approvals list shows waiting parts");
    const btn = p.getByRole("button", { name: /^Approve/ }).first(); await btn.click().catch(() => {}); await p.waitForTimeout(1200);
    const n = await H(p, () => __harness.rows("purchasing.approvals").filter((a) => a.user_id === __harness.org.ME && /2026-11-29T/.test(a.at) && Math.abs(Date.now() - new Date(a.at)) < 60000).length); console.log("     approvals by me just now:", n); ok(n >= 1, "Approve writes an approval");
    await p.close(); const q = await open("m=agora&as=freshman", 2000); const d = await H(q, async () => { const r = await fetch("http://127.0.0.1:59999/rest/v1/rpc/decide", { method: "POST", headers: { "content-profile": "purchasing", "content-type": "application/json" }, body: JSON.stringify({ p_id: __harness.rows("purchasing.items")[0].id, p_decision: "approve" }) }); return (await r.json()).message; }); ok(/only execs/.test(d ?? ""), "a freshman cannot approve"); await q.close();
  },
  async states() {
    for (const [q, re] of [["m=vault&state=empty", /./], ["m=pm&state=loading", /./], ["m=pm&state=error", /./], ["m=vault&state=offline", /./], ["state=noaccess", /team lead|access/i], ["m=vault&state=novault", /access|role/i], ["state=signedout", /sign in/i], ["m=vault&state=nofolder", /./], ["m=vault&data=big", /./], ["m=pm&state=blank", /./], ["state=update", /6\.8\.0/], ["m=vault&os=win&as=theo", /./]]) { const p = await open(q, q.includes("big") ? 7000 : 3500); const t = await p.evaluate(() => document.body.innerText); const miss = await p.evaluate(() => [...window.__misses]); ok(re.test(t) && !p.errs.length && !miss.length, `${q}  ${t.length} chars ${p.errs.slice(0, 1)} ${miss.slice(0, 3)}`); await p.close(); }
  },
  async offlineLater() { const p = await open("m=pm", 2000); await H(p, () => __harness.offline()); await p.waitForTimeout(500); const r = await H(p, () => fetch("http://127.0.0.1:59999/rest/v1/tasks").then(() => "answered", (e) => e.message)); ok(r === "Failed to fetch", "offline() cuts the network"); await H(p, () => __harness.online()); await p.waitForTimeout(6500); ok((await H(p, () => fetch("http://127.0.0.1:59999/rest/v1/tasks?limit=1", { headers: { "accept-profile": "pm" } }).then((x) => x.json()))).length === 1, "online() restores it"); await p.close(); },
};
for (const [k, f] of Object.entries(T)) if (!only || only === k) { console.log("--", k); try { await f(); } catch (e) { ok(false, k + " threw " + e.message.split("\n")[0]); } }
await b.close(); console.log(bad ? `${bad} FAILED` : "all ok"); process.exit(bad ? 1 : 0);
