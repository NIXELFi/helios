// A small in-memory Postgres lookalike: tables, PostgREST filters, embeds, writes, change events.
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
export const cloneRow = (r) => (r ? JSON.parse(JSON.stringify(r)) : r);
const one = (t, col, key = "id") => ({ t, col, key, many: false }), many = (t, col, key = "id") => ({ t, col, key, many: true });
const REL = {
  "pm.tasks": { subteams: one("pm.subteams", "subteam_id"), subsystems: one("pm.subsystems", "subsystem_id"), task_subteams: many("pm.task_subteams", "task_id"), task_owners: many("pm.task_owners", "task_id") },
  "pm.task_subteams": { subteams: one("pm.subteams", "subteam_id") },
  "pm.role_memberships": { roles: one("pm.roles", "role_id"), subteams: one("pm.subteams", "subteam_id") },
  "pdm.files": { versions: one("pdm.versions", "latest_version_id") },
  "pdm.versions": { files: one("pdm.files", "file_id") },
  "pdm.locks": { files: one("pdm.files", "file_id") },
  "purchasing.items": { item_allocations: many("purchasing.item_allocations", "item_id") },
  "purchasing.budget_lines": { budget_line_subteams: many("purchasing.budget_line_subteams", "budget_line_id") },
  "finance.transactions": { txn_allocations: many("finance.txn_allocations", "txn_id") },
  "finance.reimbursements": { reimbursement_receipts: many("finance.reimbursement_receipts", "reimbursement_id") },
};
const PK = { "pm.task_owners": ["task_id", "owner_id"], "pm.task_subteams": ["task_id", "subteam_id"], "pm.task_dependencies": ["predecessor_id", "successor_id"], "pm.build_records": ["task_id"], "pm.project_hidden_subteams": ["project_id", "subteam_id"], "pm.project_subteams": ["project_id", "subteam_id"], "pm.project_cars": ["project_id"], "purchasing.approvals": ["item_id", "user_id"], "finance.discrepancy_resolutions": ["key"], "sim.runs": ["run_id"] };
const SERIAL = new Set(["finance.transactions", "finance.txn_allocations", "finance.reimbursements", "finance.balance_entries", "finance.accounts", "purchasing.notifications", "finance.evidence", "finance.vendors"]);
export class PgError extends Error { constructor(message, code = "P0001", status = 400) { super(message); this.code = code; this.status = status; } }

export class Db {
  constructor() { this.t = new Map(); this.subs = new Set(); this.unknown = new Set(); }
  load(tables) { for (const [k, rows] of Object.entries(tables)) this.t.set(k, { rows, ix: new Map() }); }
  table(k) { let x = this.t.get(k); if (!x) { this.unknown.add(k); x = { rows: [], ix: new Map() }; this.t.set(k, x); } return x; }
  has(k) { return this.t.has(k); }
  rows(k) { return this.table(k).rows; }
  // lazily built equality index; any insert or delete (or an update of that column) drops it
  index(k, col) { const x = this.table(k); let m = x.ix.get(col); if (!m) { m = new Map(); for (const r of x.rows) { const v = r[col]; const l = m.get(v); if (l) l.push(r); else m.set(v, [r]); } x.ix.set(col, m); } return m; }
  by(k, col, v) { return this.index(k, col).get(v) ?? []; }
  byId(k, id) { return this.by(k, "id", id)[0] ?? null; }
  emit(table, type, rec, old) { for (const f of this.subs) f(table, type, rec && cloneRow(rec), old && cloneRow(old)); }
  insert(k, row) {
    const x = this.table(k); const r = { ...row };
    if (!PK[k] && r.id === undefined) r.id = SERIAL.has(k) ? Math.max(0, ...x.rows.map((y) => Number(y.id) || 0)) + 1 : uuid();
    if (r.created_at === undefined) r.created_at = now();
    this.before?.(k, "INSERT", r, null);
    const pk = PK[k]; if (pk && x.rows.some((y) => pk.every((c) => y[c] === r[c]))) throw new PgError(`duplicate key value violates unique constraint "${k.split(".")[1]}_pkey"`, "23505", 409);
    x.rows.push(r); x.ix.clear(); this.emit(k, "INSERT", r, null); this.after?.(k, "INSERT", r, null); return r;
  }
  update(k, row, patch) {
    const old = cloneRow(row); this.before?.(k, "UPDATE", { ...row, ...patch }, old);
    Object.assign(row, patch); if ("updated_at" in row) row.updated_at = now();
    const ix = this.table(k).ix; for (const c of Object.keys(patch)) ix.delete(c);
    this.emit(k, "UPDATE", row, old); this.after?.(k, "UPDATE", row, old); return row;
  }
  delete(k, row) { const x = this.table(k); this.before?.(k, "DELETE", null, row); const i = x.rows.indexOf(row); if (i >= 0) x.rows.splice(i, 1); x.ix.clear(); this.emit(k, "DELETE", null, row); this.after?.(k, "DELETE", null, row); }
  replace(k, rows) { const x = this.table(k); x.rows = rows; x.ix.clear(); }

  select(k, params, { single } = {}) {
    let rows = this.filter(k, params);
    const ord = params.get("order"); if (ord) { const keys = ord.split(",").map((o) => { const [c, ...f] = o.split("."); return { c, d: f.includes("desc") ? -1 : 1, nf: f.includes("nullsfirst") || (f.includes("desc") && !f.includes("nullslast")) }; }); rows = [...rows].sort((a, b) => { for (const { c, d, nf } of keys) { const x = a[c], y = b[c]; if (x === y) continue; if (x == null) return nf ? -1 : 1; if (y == null) return nf ? 1 : -1; return (x > y ? 1 : -1) * d; } return 0; }); }
    const total = rows.length, off = Number(params.get("offset") ?? 0), lim = Math.min(Number(params.get("limit") ?? 1000), 1000);
    rows = rows.slice(off, off + lim); const sel = params.get("select");
    return { total, off, rows: rows.map((r) => this.project(k, r, sel)) };
  }
  filter(k, params) {
    const conds = []; for (const [key, v] of params) { if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(key)) continue; conds.push([key, v]); }
    let rows = this.table(k).rows;
    const eq = conds.find(([c, v]) => !c.includes(".") && c !== "or" && c !== "and" && (v.startsWith("eq.") || v.startsWith("in.(")));
    if (eq) { const [c, v] = eq; const vals = v.startsWith("eq.") ? [v.slice(3)] : list(v.slice(3)); const sample = this.table(k).rows.find((r) => r[c] != null)?.[c]; const cast = typeof sample === "number" ? Number : typeof sample === "boolean" ? (x) => x === "true" : (x) => x; rows = [...new Set(vals)].flatMap((x) => this.by(k, c, cast(x))); }
    return rows.filter((r) => conds.every(([c, v]) => this.test(k, r, c, v)));
  }
  test(k, r, c, v) {
    if (c === "or" || c === "and") { const parts = splitTop(v.slice(1, -1)).map((p) => { const i = p.indexOf("."); return [p.slice(0, i), p.slice(i + 1)]; }); return c === "or" ? parts.some(([a, b]) => this.test(k, r, a, b)) : parts.every(([a, b]) => this.test(k, r, a, b)); }
    if (c.includes(".")) { const [rel, col] = c.split("."); const R = REL[k]?.[rel]; if (!R) return true; const hit = R.many ? this.by(R.t, R.col, r[R.key]) : [this.by(R.t, R.key, r[R.col])[0]].filter(Boolean); return hit.some((h) => this.test(R.t, h, col, v)); }
    const i = v.indexOf("."); let op = v.slice(0, i), a = v.slice(i + 1); if (op === "not") return !this.test(k, r, c, a);
    return cmp(r[c], op, a);
  }
  project(k, row, sel) {
    if (!sel || sel === "*") return cloneRow(row);
    const out = {};
    for (const part of splitTop(sel)) {
      const p = part.trim(), open = p.indexOf("(");
      if (open < 0) { if (p === "*") Object.assign(out, cloneRow(row)); else { const [al, col] = p.includes(":") && !p.includes("::") ? p.split(":") : [p.split("::")[0], p.split("::")[0]]; out[al] = cloneRow(row[col] === undefined ? null : row[col]); } continue; }
      let head = p.slice(0, open); const inner = p.slice(open + 1, -1); let alias = null; if (head.includes(":")) [alias, head] = head.split(":");
      const rel = head.split("!")[0], R = REL[k]?.[rel]; if (!R) { out[alias ?? rel] = null; continue; }
      if (R.many) out[alias ?? rel] = this.by(R.t, R.col, row[R.key]).map((x) => this.project(R.t, x, inner));
      else { const h = row[R.col] == null ? null : this.by(R.t, R.key, row[R.col])[0]; out[alias ?? rel] = h ? this.project(R.t, h, inner) : null; }
    }
    return out;
  }
}
const list = (a) => { const out = []; let s = a.slice(1, -1); const re = /"((?:[^"\\]|\\.)*)"|([^,]+)/g; let m; while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]); return out; };
const splitTop = (s) => { const out = []; let d = 0, cur = "", q = false; for (const ch of s) { if (ch === '"') q = !q; if (!q && ch === "(") d++; if (!q && ch === ")") d--; if (ch === "," && d === 0 && !q) { out.push(cur); cur = ""; } else cur += ch; } if (cur) out.push(cur); return out; };
const str = (x) => (x === null || x === undefined ? null : typeof x === "object" ? JSON.stringify(x) : String(x));
const like = (pat, i) => new RegExp("^" + pat.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, ".*").replace(/_/g, ".") + "$", i ? "is" : "s");
const ordv = (v, a) => (typeof v === "number" ? [v, Number(a)] : /^\d{4}-\d\d-\d\dT/.test(String(v)) && /^\d{4}-\d\d-\d\d/.test(a) ? [new Date(v).getTime(), new Date(a).getTime()] : [String(v), a]);
function cmp(v, op, a) {
  switch (op) {
    case "eq": return str(v) === a; case "neq": return v != null && str(v) !== a;
    case "is": return a === "null" ? v == null : String(v) === a;
    case "in": return list(a).includes(str(v));
    case "gt": case "gte": case "lt": case "lte": { if (v == null) return false; const [x, y] = ordv(v, a); return op === "gt" ? x > y : op === "gte" ? x >= y : op === "lt" ? x < y : x <= y; }
    case "like": return v != null && like(a, false).test(String(v)); case "ilike": return v != null && like(a, true).test(String(v));
    case "cs": return Array.isArray(v) && list(a).every((x) => v.map(String).includes(x));
    case "ov": return Array.isArray(v) && list(a).some((x) => v.map(String).includes(x));
    default: return true;
  }
}
export { PK };
