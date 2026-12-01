// Loads the seed into the db, and enforces the rules the hosted database enforces (roles, one lock per file, refusals).
import { Db, PgError, cloneRow } from "./db.js";
import { opt } from "./query.js";
import * as org from "./seed/org.js";
import * as vault from "./seed/vault.js";
import * as pm from "./seed/pm.js";
import * as agora from "./seed/agora.js";
import { gameTables } from "./seed/misc.js";
import { carProjects, projectCars } from "./seed/cars.js";
export const db = new Db();
const { ME } = org;
const user_roles = org.people.flatMap((p) => { const caps = capsOf(p.id); if (!caps.length) return []; const keys = new Set(caps.map((c) => c.capability_key)); return [{ user_id: p.id, role: keys.has("org.manage_admins") ? "owner" : keys.has("vault.admin") ? "admin" : keys.has("vault.edit") ? "editor" : "viewer", vault_id: null, granted_at: org.iso(-90) }]; });
export function capsOf(uid) { const out = new Map(); for (const m of org.role_memberships) if (m.user_id === uid) { const r = org.roles.find((x) => x.id === m.role_id); for (const k of org.ROLE_CAPS[r.key] ?? []) out.set(k + "|" + (m.subteam_id ?? ""), { capability_key: k, subteam_id: m.subteam_id }); } return [...out.values()]; }
db.load({
  "pm.projects": [...org.projects, ...carProjects], ...(projectCars ? { "pm.project_cars": projectCars } : {}), "pm.subteams": org.subteams, "pm.capabilities": org.capabilities, "pm.roles": org.roles, "pm.role_capabilities": org.role_capabilities, "pm.role_memberships": org.role_memberships,
  "pm.subsystems": pm.subsystems, "pm.tasks": pm.tasks, "pm.task_owners": pm.task_owners, "pm.task_subteams": pm.task_subteams, "pm.task_dependencies": pm.task_dependencies, "pm.milestones": pm.milestones, "pm.calendar_events": pm.calendar_events, "pm.activity": pm.activity, "pm.build_records": pm.build_records, "pm.task_comments": pm.task_comments, "pm.task_links": pm.task_links, "pm.vendors": pm.vendors, "pm.project_subteams": pm.project_subteams, "pm.project_hidden_subteams": [], "pm.pages": [], "pm.blocks": [], "pm.dashboard_layouts": [], "pm.dashboard_photos": [], "pm.gcal_events": [],
  "purchasing.items": agora.items, "purchasing.item_allocations": agora.item_allocations, "purchasing.approvals": agora.approvals, "purchasing.notifications": agora.notifications, "purchasing.seasons": agora.seasons, "purchasing.budget_lines": agora.budget_lines, "purchasing.budget_line_subteams": agora.budget_line_subteams, "purchasing.settings": agora.settings, "purchasing.views": [], "purchasing.events": [],
  "finance.accounts": agora.accounts, "finance.categories": agora.categories, "finance.transactions": agora.transactions, "finance.txn_allocations": agora.txn_allocations, "finance.balance_entries": agora.balance_entries, "finance.reimbursements": agora.reimbursements, "finance.reimbursement_receipts": [], "finance.statements": [], "finance.imports": [], "finance.vendors": [], "finance.evidence": [], "finance.discrepancy_resolutions": [], "finance.receipts": [], "finance.events": [],
  "pdm.vaults": vault.vaults, "pdm.folders": vault.folders, "pdm.files": vault.files, "pdm.versions": vault.versions, "pdm.locks": vault.locks, "pdm.refs": vault.refs, "pdm.user_roles": user_roles, "pdm.subteams": org.subteams.map((x) => ({ ...x })), "pdm.audit_log": [],
  "sim.runs": [], "support.reports": [["bug", "Vault list jumped when someone checked in", "open"], ["feature", "Show mass next to the part name", "triaged"]].map(([kind, title, status], i) => ({ id: org.uid("98", i).slice(1), kind, severity: "normal", title, description: title, status, reporter_id: org.people[5 + i].id, reporter_name: org.people[5 + i].name, app_version: "6.7.2", os: i ? "windows" : "macos", module: "vault", breadcrumbs: [], screenshot_path: null, created_at: org.iso(-i - 0.4) })),
  ...gameTables,
});
const EMPTY = { empty: ["pm.tasks", "pm.task_owners", "pm.task_subteams", "pm.task_dependencies", "pm.task_comments", "pm.task_links", "pm.build_records", "pm.milestones", "pm.calendar_events", "pm.activity", "pm.vendors", "purchasing.items", "purchasing.item_allocations", "purchasing.approvals", "purchasing.notifications", "purchasing.budget_lines", "purchasing.budget_line_subteams", "finance.transactions", "finance.txn_allocations", "finance.balance_entries", "finance.reimbursements", "finance.accounts", "pdm.files", "pdm.versions", "pdm.locks", "pdm.refs", "pdm.folders", "support.reports", ...Object.keys(gameTables)] };
EMPTY.blank = [...EMPTY.empty, "pm.projects", "pm.subsystems", "pm.project_subteams", "pdm.vaults", "purchasing.seasons"];
for (const k of EMPTY[opt.state] ?? []) db.replace(k, []);
if (opt.state === "empty" || opt.state === "blank") { vault.disk.length = 0; vault.openInSw.length = 0; }

// ---- who may do what
let actor = ME; // __harness.other.* acts as someone else for one call
let free = false; // the control panel may act for people whatever their role
export const asUser = (id, f) => { const was = actor; actor = id; free = true; try { return f(); } finally { actor = was; free = false; } };
export const uid = () => actor;
export const has = (key, stid) => capsOf(actor).some((c) => c.capability_key === key && (c.subteam_id === null || !stid || c.subteam_id === stid));
export const hasOrg = (key) => capsOf(actor).some((c) => c.capability_key === key && c.subteam_id === null);
export const isAdmin = () => hasOrg("vault.admin");
export const canEdit = () => capsOf(actor).some((c) => c.capability_key === "vault.edit");
export const isExec = () => hasOrg("purchasing.approve");
export const deny = (m) => { throw new PgError(m, "42501", 403); };
export const raise = (m, code = "P0001") => { throw new PgError(m, code, code === "42501" ? 403 : 400); };
export const name = (id) => org.people.find((p) => p.id === id)?.name ?? "Someone";
// pm.can_edit_task: the capability in any of its subteams, or an owner, or the creator
export const canEditTask = (t) => !!t && (has("pm.edit_tasks", t.subteam_id) || t.owner_id === actor || t.created_by === actor || (t.id && (db.by("pm.task_owners", "task_id", t.id).some((o) => o.owner_id === actor) || db.by("pm.task_subteams", "task_id", t.id).some((o) => has("pm.edit_tasks", o.subteam_id)))));
const PM_WRITE = new Set(["pm.tasks", "pm.task_owners", "pm.task_subteams", "pm.task_dependencies", "pm.task_links", "pm.task_comments", "pm.build_records", "pm.milestones", "pm.calendar_events"]);
db.before = (k, type, r, old) => {
  if (free && k !== "pdm.locks") return;
  if (k === "pdm.locks" && type === "INSERT") {
    if (!free && !canEdit()) deny('new row violates row-level security policy for table "locks"');
    const f = db.byId("pdm.files", r.file_id); if (!f || f.deleted_at) raise("file not found");
    if (db.by("pdm.locks", "file_id", r.file_id).some((l) => !l.released_at)) throw new PgError('duplicate key value violates unique constraint "locks_one_active_per_file"', "23505", 409);
    r.acquired_at ??= new Date().toISOString(); r.released_at ??= null; r.force_released_by ??= null; r.id ??= crypto.randomUUID();
  }
  // a trigger or a cascade runs as the table owner, after the row that asked for it was checked
  if (PM_WRITE.has(k) && depth === 0) { const t = k === "pm.tasks" ? r ?? old : db.byId("pm.tasks", (r ?? old).task_id ?? (r ?? old).successor_id); if (!canEditTask(t)) deny(`new row violates row-level security policy for table "${k.slice(3)}"`); }
  if (k === "pm.tasks" && type === "INSERT") { r.created_by ??= actor; r.updated_at ??= new Date().toISOString(); r.on_critical_path ??= false; for (const c of ["subsystem_id", "parent_task_id", "description", "owner_id", "start_date", "due_date", "estimate_days", "mrl"]) r[c] ??= null; }
  if (k === "pdm.vaults" && type !== "UPDATE" && !isAdmin()) deny("permission denied");
};
// The triggers the app relies on: owner and subteam membership rows, and the activity feed.
let depth = 0; // pg_trigger_depth() = 0 guard
db.after = (k, type, r, old) => {
  if (depth) return; depth++; try { triggers(k, type, r, old); } finally { depth--; }
};
function triggers(k, type, r, old) {
  if (k === "pm.task_owners") { const t = db.byId("pm.tasks", (r ?? old).task_id), prim = db.by("pm.task_owners", "task_id", (r ?? old).task_id).find((o) => o.is_primary)?.owner_id ?? null; if (t && t.owner_id !== prim) db.update("pm.tasks", t, { owner_id: prim }); }
  const act = (action, t, payload = {}) => db.insert("pm.activity", { project_id: t.project_id, actor_id: actor, action, target_type: "task", target_id: t.id, target_name: t.title, subteam_ids: [t.subteam_id], payload });
  if (k === "pm.tasks" && type === "INSERT") { db.insert("pm.task_subteams", { task_id: r.id, subteam_id: r.subteam_id, is_primary: true }); if (r.owner_id) db.insert("pm.task_owners", { task_id: r.id, owner_id: r.owner_id, is_primary: true }); act("created", r); }
  if (k === "pm.tasks" && type === "UPDATE") {
    if (r.status !== old.status) act(r.status === "done" ? "completed" : "status_changed", r, { from: old.status, to: r.status });
    if (r.owner_id !== old.owner_id) { for (const o of [...db.by("pm.task_owners", "task_id", r.id)]) if (o.is_primary) db.delete("pm.task_owners", o); if (r.owner_id) { const ex = db.by("pm.task_owners", "task_id", r.id).find((o) => o.owner_id === r.owner_id); ex ? db.update("pm.task_owners", ex, { is_primary: true }) : db.insert("pm.task_owners", { task_id: r.id, owner_id: r.owner_id, is_primary: true }); } }
    if (r.subteam_id !== old.subteam_id) { for (const o of [...db.by("pm.task_subteams", "task_id", r.id)]) if (o.is_primary) db.delete("pm.task_subteams", o); if (!db.by("pm.task_subteams", "task_id", r.id).some((o) => o.subteam_id === r.subteam_id)) db.insert("pm.task_subteams", { task_id: r.id, subteam_id: r.subteam_id, is_primary: true }); }
  }
  if (k === "pm.tasks" && type === "DELETE") for (const [t, c] of [["pm.task_owners", "task_id"], ["pm.task_subteams", "task_id"], ["pm.task_comments", "task_id"], ["pm.task_links", "task_id"], ["pm.task_dependencies", "predecessor_id"], ["pm.task_dependencies", "successor_id"]]) for (const o of [...db.by(t, c, old.id)]) db.delete(t, o);
}
