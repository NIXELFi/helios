// Invented org: people, subteams, projects, roles. No real names.
import FX from "./fx.js";
import { opt } from "../query.js";
let s = 7; export const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
export const pick = (a) => a[Math.floor(rnd() * a.length)];
export const uid = (p, n) => `${p}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const DAY = 864e5; const t0 = Date.now();
export const iso = (d) => new Date(t0 + d * DAY).toISOString();
export const day = (d) => { const x = new Date(t0 + d * DAY); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
export const local = (str) => new Date(str).toISOString(); // "2026-11-29T13:52" local wall time

const COLOR = { AED: "#3B8FC4", AEM: "#5B7FB0", BAT: "#6E9A3C", BRK: "#C4574A", CHA: "#7C6BB8", DAQ: "#2F9A93", DRI: "#B8628F", DRV: "#BC7A36", ENG: "#A88B2C", HV: "#C0577F", LV: "#8A8F3A", OPS: "#7B8794", PER: "#4C86A8", SUS: "#3F8F6B" };
export const subteams = FX.subteams.map((x, i) => ({ id: uid("b", i + 1), name: x.name, code: x.code, slug: x.name.toLowerCase().replace(/ /g, "-"), color: COLOR[x.code], icon: null, sort_order: i, created_at: iso(-300), updated_at: iso(-300) }));
export const st = (code) => subteams.find((x) => x.code === code);

const EXTRA = [["Wes Tanaka", "LV"], ["Lucia Ferro", "AED"], ["Owen Pryce", "BRK"], ["Tess Holloway", "AEM"], ["Arjun Nair", "BAT"], ["Quinn Delacroix", "DAQ"], ["Ines Duarte", "HV"], ["Dev Anand", "ENG"], ["Sol Whitaker", "CHA"], ["Ana Beltran", "SUS"], ["Kit Larsen", "DRV"], ["Jae Moreno", "PER"], ["Bea Lindgren", "CHA"], ["Omar Siddiq", "OPS"], ["Alexandria Vandermeer-Constantinopoulos", "AEM"]];
export const people = [...FX.people.map((p) => [p.name, p.team, p.role, p.at]), ...EXTRA.map(([n, t], i) => [n, t, i % 4 ? "Engineer" : "Lead", i < 13 ? ["Projects", "Vault", "Logs", "Agora"][i % 4] : null])]
  .map(([name, team, title, at], i) => ({ id: uid("a", i + 1), name, email: name.toLowerCase().replace(/[^a-z]+/g, ".") + "@example.edu", team, title, at, subteam_ids: [st(team).id] }));
export const person = (name) => people.find((p) => p.name === name) ?? null;
const P = { owner: "Maya Okafor", maya: "Maya Okafor", lead: "Maya Okafor", engineer: "Hana Ishikawa", freshman: "Theo Lindqvist", theo: "Theo Lindqvist", viewer: "Wren Adeyemi", cfo: "Marcus Webb", chief: "Hannah Voss", daq: "Jonah Beck", finance: "Amara Nwosu", none: "Theo Lindqvist" };
export const me = person(P[opt.as]) ?? people.find((p) => p.name.toLowerCase().replace(/[^a-z]+/g, "-") === opt.as) ?? people[0];
export const ME = me.id;

export const projects = [
  { id: uid("c", 1), name: "SDM27 IC", description: "2027 combustion car", car_code: "SDM27", status: "active", program: "ic", created_at: iso(-200), updated_at: iso(-200) },
  { id: uid("c", 2), name: "SDM27 EV", description: "2027 electric car", car_code: "SDM27e", status: "active", program: "ev", created_at: iso(-200), updated_at: iso(-200) },
];
const C = (key, label, scope) => ({ key, label, scope, description: label });
export const capabilities = [C("org.grant_roles", "Grant org roles", "org"), C("org.manage_admins", "Manage owners and executives", "org"), C("org.manage_roles", "Edit role definitions", "org"), C("org.manage_structure", "Edit org structure", "org"), C("pm.view", "View projects", "subteam"), C("pm.edit_tasks", "Edit tasks", "subteam"), C("pm.manage_subsystems", "Manage subsystems", "subteam"), C("pm.manage_dashboard", "Manage dashboards", "subteam"), C("pm.manage_project_subteams", "Manage project subteams", "subteam"), C("pm.grant_subteam_roles", "Grant subteam roles", "subteam"), C("pm.set_subteam_icon", "Set subteam icon", "subteam"), C("vault.view", "View vault", "org"), C("vault.edit", "Check files in and out", "org"), C("vault.admin", "Administer vault", "org"), C("purchasing.view", "View purchasing", "subteam"), C("purchasing.request", "Request parts", "subteam"), C("purchasing.approve", "Approve purchases", "org"), C("purchasing.order", "Record orders", "org"), C("purchasing.override", "Approve alone", "org"), C("finance.view", "View the books", "org"), C("finance.edit", "Edit the books", "org"), C("marketplace.publish", "Publish plugins", "subteam"), C("marketplace.review", "Review plugins", "subteam"), C("marketplace.approve_own", "Approve own plugins", "org")];
// Mirrors the seeded grants in infra/pdm-supabase/supabase/migrations (rbac phase 1, purchasing, cfo override, finance team).
const LEAD = ["pm.view", "pm.edit_tasks", "pm.manage_subsystems", "pm.manage_dashboard", "pm.grant_subteam_roles", "pm.set_subteam_icon", "vault.view", "vault.edit", "purchasing.view", "purchasing.request", "marketplace.publish"];
const EXEC = capabilities.map((c) => c.key).filter((k) => !["org.manage_admins", "purchasing.override", "marketplace.review", "marketplace.approve_own"].includes(k));
export const ROLE_CAPS = { owner: capabilities.map((c) => c.key).filter((k) => k !== "purchasing.override"), president: EXEC, cfo: [...EXEC, "purchasing.override"], chief_engineer: EXEC, executive: EXEC, finance_team: ["finance.view", "finance.edit", "purchasing.view", "purchasing.order"], lead: LEAD, vp: LEAD, engineer: ["pm.view", "pm.edit_tasks", "vault.view", "vault.edit", "purchasing.view", "purchasing.request", "marketplace.publish"], viewer: ["pm.view", "vault.view", "purchasing.view"] };
export const roles = [["owner", "Owner", "#FFC627", "org", 0], ["president", "President", "#FFC627", "org", 2], ["cfo", "CFO", "#FFC627", "org", 4], ["chief_engineer", "Chief Engineer", "#FFC627", "org", 5], ["executive", "Executive", "#FFC627", "org", 10], ["finance_team", "Finance Team", "#34D399", "org", 15], ["lead", "Lead", "#34D399", "subteam", 20], ["vp", "VP", "#22D3EE", "subteam", 21], ["engineer", "Engineer", "#94A3B8", "subteam", 30], ["viewer", "Viewer", "#6B7280", "subteam", 40]].map(([key, label, tag, scope, sort_order], i) => ({ id: uid("7", i + 1), key, label, tag, scope, sort_order, is_system: key === "owner" }));
export const role = (key) => roles.find((r) => r.key === key);
export const role_capabilities = roles.flatMap((r) => ROLE_CAPS[r.key].map((k) => ({ role_id: r.id, capability_key: k })));

const gave = (p) => {
  if (p.title === "CFO") return [["cfo", null]];
  if (p.title === "Chief Engineer") return [["chief_engineer", null]];
  if (p.title === "Finance") return [["finance_team", null], ["engineer", p.subteam_ids[0]]];
  if (p.title === "Lead") return [["lead", p.subteam_ids[0]]];
  return [["engineer", p.subteam_ids[0]]];
};
// Two people signed up and are still waiting for a role.
export const waiting = new Set(people.slice(-2).map((p) => p.id));
export const role_memberships = people.flatMap((p) => {
  if (waiting.has(p.id)) return [];
  let g = gave(p);
  if (p.id === ME) g = opt.state === "noaccess" || opt.as === "none" ? [] : opt.as === "owner" ? [["owner", null], ["lead", p.subteam_ids[0]]] : opt.as === "viewer" ? [["viewer", p.subteam_ids[0]]] : g;
  else if (opt.as !== "owner" && p.name === "Priya Raman") g = [["owner", null], ...g];
  return g.map(([k, subteam_id], i) => ({ id: uid("77", people.indexOf(p) * 4 + i).slice(1), user_id: p.id, role_id: role(k).id, subteam_id, program: null, granted_by: people[0].id, granted_at: iso(-90) }));
});
