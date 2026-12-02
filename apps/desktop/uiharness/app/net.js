// fetch stub. Nothing leaves the page: same origin assets load, the fake Supabase origin is answered here, the rest is 503.
import { db, uid } from "./backend.js";
import { PgError, PK, cloneRow } from "./db.js";
import { rpcs } from "./rpc.js";
import { net, matches } from "./net-state.js";
import { me, ME, iso } from "./seed/org.js";
import { subteams } from "./seed/org.js";
import { shaMeta } from "./seed/vault.js";
import { contentFor, shaOfUpload } from "./content.js";
export const URLB = "http://127.0.0.1:59999"; // nothing listens there
export const misses = (window.__misses = new Set());
export const log = (window.__net = []);
export const user = { id: ME, aud: "authenticated", role: "authenticated", email: me.email, user_metadata: { display_name: me.name, subteam: subteams.find((s) => s.id === me.subteam_ids[0]).name }, app_metadata: {}, created_at: iso(-200) };
export const session = () => { const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"); const exp = Math.floor(Date.now() / 1000) + 86400; return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: ME, exp, role: "authenticated" })}.x`, refresh_token: "r", expires_at: exp, expires_in: 86400, token_type: "bearer", user }; };
const J = (d, h = {}, s = 200) => new Response(s === 204 ? null : JSON.stringify(d), { status: s, headers: { "content-type": "application/json", ...h } });
const E = (e) => J({ code: e.code ?? "XX000", message: e.message, details: null, hint: null }, {}, e.status ?? 400);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Reads that decide who you are always answer, so the loading and error states show the module, not the splash.
const ALWAYS = new Set(["rpc:is_org_member", "rpc:my_capabilities", "rpc:pdm_has_vault_access", "pm.role_memberships", "pdm.user_roles", "pdm.vaults"]);
export function installNet() {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const r = new Request(input, init), u = new URL(r.url);
    if (u.origin === location.origin || u.protocol === "blob:" || u.protocol === "data:") return real(input, init);
    if (u.origin !== URLB) { misses.add("blocked " + u.origin); return J({}, {}, 503); }
    if (net.offline) { await wait(60); throw new TypeError("Failed to fetch"); }
    if (u.pathname.startsWith("/auth/v1")) return auth(u, r);
    if (u.pathname.startsWith("/storage/v1")) { if (matches(net.fail, "storage", r.method)) return J({ statusCode: "500", error: "Internal", message: "storage is unavailable" }, {}, 500); return storage(u, r); }
    if (u.pathname.startsWith("/functions/v1")) { misses.add(u.pathname); return J({}); }
    const m = u.pathname.match(/^\/rest\/v1\/(rpc\/)?(\w+)/); if (!m) { misses.add(u.pathname); return J([]); }
    const schema = r.headers.get("accept-profile") ?? r.headers.get("content-profile") ?? "pdm", key = m[1] ? `rpc:${m[2]}` : `${schema}.${m[2]}`;
    const body = ["POST", "PATCH", "PUT"].includes(r.method) ? JSON.parse((await r.text()) || "null") : null;
    log.push({ key, method: r.method, at: Math.round(performance.now()), q: u.search, body }); if (log.length > 4000) log.shift();
    if (net.expired) return J({ code: "PGRST301", message: "JWT expired", details: null, hint: null }, {}, 401);
    const gate = !ALWAYS.has(key);
    if ((gate && net.loading) || matches(net.hang, key, r.method)) return new Promise((_, no) => r.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
    if ((gate && net.error) || matches(net.fail, key, r.method)) { await wait(80); return J({ code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null }, {}, 500); }
    await wait(net.latency);
    try { return m[1] ? rpc(m[2], body ?? Object.fromEntries(u.searchParams), r, u) : table(key, r, u, body); }
    catch (e) { if (!(e instanceof PgError)) { console.error("[harness]", key, e); return E(new PgError(String(e.message ?? e))); } return E(e); }
  };
}
const wantsOne = (r) => (r.headers.get("accept") ?? "").includes("pgrst.object");
function rpc(name, args, r, u) {
  const f = rpcs[name]; if (!f) { misses.add("rpc " + name); return E(new PgError(`Could not find the function ${name} in the schema cache`, "PGRST202", 404)); }
  let d = f(args ?? {}); if (d === undefined) d = null; d = cloneRow(d);
  if (Array.isArray(d) && (u.searchParams.has("limit") || u.searchParams.has("offset"))) { const o = Number(u.searchParams.get("offset") ?? 0); d = d.slice(o, o + Math.min(1000, Number(u.searchParams.get("limit") ?? 1000))); }
  if (wantsOne(r) && Array.isArray(d)) d = d[0] ?? null; return J(d);
}
function table(key, r, u, body) {
  const p = u.searchParams, prefer = r.headers.get("prefer") ?? "", back = prefer.includes("return=representation");
  if (key === "pm.project_cars" && !db.has(key)) return E(new PgError("Could not find the table 'pm.project_cars' in the schema cache", "PGRST205", 404));
  if (!db.has(key)) misses.add("table " + key);
  const out = (rows, total = rows.length, off = 0, status = 200) => { const h = { "content-range": rows.length ? `${off}-${off + rows.length - 1}/${total}` : `*/${total}` }; if (r.method === "HEAD") return new Response(null, { status: 200, headers: h }); if (wantsOne(r)) return rows.length === 1 ? J(rows[0], h, status) : E(new PgError(`JSON object requested, multiple (or no) rows returned`, "PGRST116", 406)); return J(rows, h, status); };
  if (r.method === "GET" || r.method === "HEAD") { const s = db.select(key, p); return out(s.rows, s.total, s.off); }
  const shape = (rows) => rows.map((x) => db.project(key, x, p.get("select")));
  if (r.method === "POST") {
    const up = prefer.includes("resolution="), ign = prefer.includes("ignore-duplicates"), on = (p.get("on_conflict") ?? (PK[key] ?? ["id"]).join(",")).split(","); const made = [];
    for (const row of [body].flat()) { const ex = up ? db.rows(key).find((x) => on.every((c) => x[c] === row[c] && row[c] !== undefined)) : null; if (ex && ign) continue; made.push(ex ? db.update(key, ex, row) : db.insert(key, row)); }
    return back ? out(shape(made), made.length, 0, 201) : J(null, {}, 201);
  }
  const rows = [...db.filter(key, p)];
  if (r.method === "PATCH") { for (const x of rows) db.update(key, x, body); return back ? out(shape(rows)) : J(null, {}, 204); }
  if (r.method === "DELETE") { const was = shape(rows); for (const x of rows) db.delete(key, x); return back ? out(was) : J(null, {}, 204); }
  return J([]);
}
async function auth(u, r) {
  await wait(net.latency);
  if (u.pathname.endsWith("/user")) return J(user);
  if (u.pathname.endsWith("/token")) { if (u.searchParams.get("grant_type") === "password") { const b = JSON.parse(await r.text()); if (b.password === "wrong") return J({ code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }, {}, 400); } return J(session()); }
  if (u.pathname.endsWith("/logout")) return J(null, {}, 204);
  if (u.pathname.endsWith("/signup")) return J({ ...user, identities: [{}] });
  return J({});
}
async function storage(u, r) {
  const path = decodeURIComponent(u.pathname.replace("/storage/v1", "")); await wait(net.latency);
  if (/^\/object\/sign\//.test(path) && r.method === "POST") { const b = JSON.parse((await r.text()) || "{}"); return J(b.paths ? b.paths.map((p) => ({ path: p, signedURL: "/object/x?" + p, error: null })) : { signedURL: "/object/x" }); }
  if (/^\/object\/list\//.test(path)) return J([]);
  const sha = path.match(/([0-9a-f]{64})$/)?.[1];
  if (r.method === "GET") { if (!sha || !shaMeta.has(sha)) return J({ statusCode: "404", error: "not_found", message: "Object not found" }, {}, 400); return new Response(contentFor(sha), { status: 200, headers: { "content-type": "application/octet-stream" } }); }
  if (r.method === "POST" || r.method === "PUT") { if (sha) { const m = shaMeta.get(sha) ?? { name: "upload", size: (await r.arrayBuffer()).byteLength }; m.edited = false; shaMeta.set(sha, m); } await wait(250); return J({ Key: path, Id: crypto.randomUUID() }); }
  if (r.method === "DELETE") return J([]);
  return J({});
}
