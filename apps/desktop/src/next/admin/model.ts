import type { Capability, CanFn, Person, PersonRole, RoleWithCaps, Subteam } from "../../modules/org/data/useOrgData";
import { grantableCapsPayload } from "../../modules/org/data/useOrgData";
import type { OpsPerson } from "../../modules/org/pulse/types";

/** Text written for the shipped look, in ours: no long dashes, no curly quotes, no arrows. */
export function plain(text: string): string {
  return text
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, "...")
    .replace(/\s*\u2192\s*/g, " to ")
    .replace(/\u2194/g, "to")
    .replace(/\s*\u00b7\s*/g, ", ");
}

/** What the server said, as a sentence. A network failure says so instead of `Failed to fetch`. */
export function say(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "";
  if (/failed to fetch|load failed|networkerror|network request failed|service unavailable|timed? ?out/i.test(m)) return "The server cannot be reached.";
  const t = plain(m.trim());
  if (!t) return "The server refused it and did not say why.";
  const s = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/* ---------- people ---------- */

export function personName(p: Pick<Person, "display_name" | "email">): string {
  return p.display_name?.trim() || p.email?.split("@")[0]?.trim() || "No name";
}

export interface AdminPerson extends Person {
  name: string;
  /** Subteams they hold a rank in, in the order the server lists them. */
  teamIds: string[];
  /** Where they stand on the wall: their ranks, else the subteam they signed up with. */
  home: string | null;
  /** No role at all: they can open nothing that has data. */
  waiting: boolean;
  ops: OpsPerson | null;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function toAdminPeople(people: readonly Person[], subteams: readonly Subteam[], ops: readonly OpsPerson[] | null): AdminPerson[] {
  const byName = new Map(subteams.map((s) => [norm(s.name), s.id]));
  const opsOf = new Map((ops ?? []).map((o) => [o.user_id, o]));
  return people.map((p) => {
    const teamIds = [...new Set(p.roles.map((r) => r.subteam_id).filter((x): x is string => !!x))];
    return { ...p, name: personName(p), teamIds, home: teamIds[0] ?? byName.get(norm(p.signup_subteam)) ?? null, waiting: p.roles.length === 0, ops: opsOf.get(p.user_id) ?? null };
  });
}

export function matchPerson(p: AdminPerson, q: string, subteamName: (id: string) => string): boolean {
  const s = norm(q);
  if (!s) return true;
  return [p.name, p.email, p.signup_subteam, ...p.roles.map((r) => `${r.label} ${r.subteam_id ? subteamName(r.subteam_id) : ""}`)].some((f) => norm(f).includes(s));
}

/** Leads first, then by the order the roles sort in, then by name. */
export function rankIn(p: AdminPerson, subteamId: string | null, order: ReadonlyMap<string, number>): number {
  const rs = p.roles.filter((r) => (subteamId ? r.subteam_id === subteamId : r.subteam_id === null));
  const pool = rs.length ? rs : p.roles;
  return Math.min(999, ...pool.map((r) => (r.role === "lead" && r.subteam_id === subteamId ? -1 : (order.get(r.role) ?? 500))));
}

export interface WallTeam {
  id: string;
  subteam: Subteam | null;
  title: string;
  people: AdminPerson[];
}

/** One block per subteam, then whole team roles with no subteam, then nobody's. Waiting people are not on the wall. */
export function wall(people: readonly AdminPerson[], subteams: readonly Subteam[], roles: readonly RoleWithCaps[]): WallTeam[] {
  const order = new Map(roles.map((r, i) => [r.key, r.sort_order * 1000 + i]));
  const sort = (l: AdminPerson[], id: string | null) => l.sort((a, b) => rankIn(a, id, order) - rankIn(b, id, order) || a.name.localeCompare(b.name));
  const live = people.filter((p) => !p.waiting);
  const known = new Set(subteams.map((s) => s.id));
  const out: WallTeam[] = subteams.map((s) => ({
    id: s.id, subteam: s, title: s.name,
    people: sort(live.filter((p) => p.teamIds.includes(s.id) || (!p.teamIds.some((t) => known.has(t)) && p.home === s.id)), s.id),
  }));
  const placed = new Set(out.flatMap((t) => t.people.map((p) => p.user_id)));
  const rest = live.filter((p) => !placed.has(p.user_id));
  if (rest.length) out.push({ id: "-", subteam: null, title: "No subteam", people: sort(rest, null) });
  return out;
}

export const leadsOf = (people: readonly AdminPerson[], subteamId: string): AdminPerson[] => people.filter((p) => p.roles.some((r) => r.role === "lead" && r.subteam_id === subteamId));

export const PROGRAM: Record<"ic" | "ev", string> = { ic: "combustion car", ev: "electric car" };

export function roleText(r: Pick<PersonRole, "label" | "scope" | "subteam_id">, subteamName: (id: string) => string): string {
  return r.subteam_id ? `${r.label}, ${subteamName(r.subteam_id)}` : `${r.label}, whole team`;
}

/* ---------- capabilities ---------- */

const GROUPS: [string, string[]][] = [
  ["Vault", ["vault"]], ["Projects", ["pm"]], ["Agora", ["purchasing", "finance"]], ["People", ["org"]], ["Plugins", ["marketplace"]],
];

export interface CapGroup {
  id: string;
  title: string;
  caps: Capability[];
}

/** By the part of Helios they open. A prefix nobody has named yet gets its own heading. */
export function capGroups(caps: readonly Capability[]): CapGroup[] {
  const left = new Map<string, Capability[]>();
  for (const c of caps) {
    const pre = c.key.split(".")[0]!;
    left.set(pre, [...(left.get(pre) ?? []), c]);
  }
  const out: CapGroup[] = [];
  for (const [title, pres] of GROUPS) {
    const l = pres.flatMap((p) => left.get(p) ?? []);
    for (const p of pres) left.delete(p);
    if (l.length) out.push({ id: pres[0]!, title, caps: l });
  }
  for (const [pre, l] of left) out.push({ id: pre, title: pre.charAt(0).toUpperCase() + pre.slice(1), caps: l });
  return out;
}

/** `Vault: edit` under the heading Vault is `Edit`. */
export function capLabel(c: Capability, group?: string): string {
  const t = plain(c.label);
  const i = t.indexOf(": ");
  const s = i > 0 && (!group || norm(t.slice(0, i)) === norm(group) || ["vault", "purchasing", "finance", "marketplace"].includes(norm(t.slice(0, i)))) ? t.slice(i + 2) : t;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What a set of roles lets someone do: whole team wins over one subteam. */
export function effectiveCaps(held: readonly PersonRole[], roles: readonly RoleWithCaps[]): Map<string, "team" | string[]> {
  const out = new Map<string, "team" | string[]>();
  for (const h of held) {
    const caps = roles.find((r) => r.key === h.role)?.capabilities ?? [];
    for (const c of caps) {
      const now = out.get(c);
      if (h.subteam_id === null) out.set(c, "team");
      else if (now !== "team") out.set(c, [...new Set([...(now ?? []), h.subteam_id])]);
    }
  }
  return out;
}

/** A sentence part: `edit tasks, view projects and 3 more`. */
export function listText(words: readonly string[], max = 6): string {
  if (!words.length) return "";
  const low = words.map((w) => (/^[A-Z][a-z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w));
  if (low.length <= max) return low.length === 1 ? low[0]! : `${low.slice(0, -1).join(", ")} and ${low[low.length - 1]}`;
  return `${low.slice(0, max).join(", ")} and ${low.length - max} more`;
}

/* ---------- undo of grants and revokes ---------- */

export type Step =
  | { do: "grant"; role: string; subteamId: string | null }
  | { do: "revoke"; role: string; subteamId: string | null }
  | { do: "program"; role: string; subteamId: string; program: "ic" | "ev" | null };

const back = (r: Pick<PersonRole, "role" | "subteam_id" | "program">): Step[] => [
  { do: "grant", role: r.role, subteamId: r.subteam_id },
  // Granting writes a fresh row, so the car tag has to be put back too.
  ...(r.subteam_id && r.program ? [{ do: "program", role: r.role, subteamId: r.subteam_id, program: r.program } as const] : []),
];

/** The rank a grant in this subteam would replace: one rank per subteam. */
export const replacedBy = (person: Pick<Person, "roles">, subteamId: string | null): PersonRole | null => (subteamId ? (person.roles.find((r) => r.subteam_id === subteamId) ?? null) : null);

export function undoGrant(role: string, subteamId: string | null, replaced: PersonRole | null): Step[] {
  return replaced ? back(replaced) : [{ do: "revoke", role, subteamId }];
}
export const undoRevoke = (r: PersonRole): Step[] => back(r);

/* ---------- role edits ---------- */

/** `role:capability` to what it should become. */
export type Draft = Readonly<Record<string, boolean>>;
export interface RoleDrafts {
  want: Draft;
  /** The capabilities each touched role had when its first box was pressed. */
  base: Readonly<Record<string, readonly string[]>>;
}
export const NO_DRAFTS: RoleDrafts = { want: {}, base: {} };
const key = (role: string, cap: string) => `${role}:${cap}`;

export function hasCap(d: RoleDrafts, r: RoleWithCaps, cap: string): boolean {
  return d.want[key(r.key, cap)] ?? r.capabilities.includes(cap);
}
export const isDrafted = (d: RoleDrafts, role: string, cap: string): boolean => key(role, cap) in d.want;

export function toggleCap(d: RoleDrafts, r: RoleWithCaps, cap: string): RoleDrafts {
  const k = key(r.key, cap);
  const base = d.base[r.key] ?? r.capabilities;
  const next = !hasCap(d, r, cap);
  const want = { ...d.want };
  if (base.includes(cap) === next) delete want[k];
  else want[k] = next;
  const bases = { ...d.base, [r.key]: base };
  if (!Object.keys(want).some((x) => x.startsWith(`${r.key}:`))) delete (bases as Record<string, unknown>)[r.key];
  return { want, base: bases };
}

export function dropRole(d: RoleDrafts, role: string): RoleDrafts {
  return {
    want: Object.fromEntries(Object.entries(d.want).filter(([k]) => !k.startsWith(`${role}:`))),
    base: Object.fromEntries(Object.entries(d.base).filter(([k]) => k !== role)),
  };
}

export interface RoleChange {
  role: RoleWithCaps;
  add: string[];
  remove: string[];
  next: string[];
}

/** What Save would send, per touched role. A role that is gone is left out. */
export function roleChanges(d: RoleDrafts, roles: readonly RoleWithCaps[]): RoleChange[] {
  return Object.keys(d.base).flatMap((rk) => {
    const role = roles.find((r) => r.key === rk);
    if (!role) return [];
    const base = d.base[rk]!;
    const caps = Object.entries(d.want).filter(([k]) => k.startsWith(`${rk}:`)).map(([k, v]) => [k.slice(rk.length + 1), v] as const);
    const add = caps.filter(([, v]) => v).map(([c]) => c);
    const remove = caps.filter(([, v]) => !v).map(([c]) => c);
    return add.length + remove.length ? [{ role, add, remove, next: [...base.filter((c) => !remove.includes(c)), ...add] }] : [];
  });
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * Save replaces a role's whole set, so it is refused when the server's set is
 * not the one the person was looking at. Returns the sets to send, or why not.
 */
export function checkSave(change: RoleChange, base: readonly string[], fresh: readonly RoleWithCaps[], can: CanFn): { ok: true; role: RoleWithCaps; caps: string[] } | { ok: false; why: string } {
  const now = fresh.find((r) => r.key === change.role.key);
  if (!now) return { ok: false, why: `${change.role.label} is gone. Someone deleted it.` };
  if (now.is_system) return { ok: false, why: `${now.label} is protected.` };
  if (!same(now.capabilities, base)) return { ok: false, why: `Someone else changed ${now.label} since you started. Look at it again, then save.` };
  const caps = grantableCapsPayload(change.next, can);
  if (!same(caps, change.next)) return { ok: false, why: `${now.label} can do something you cannot, so you cannot save it.` };
  return { ok: true, role: now, caps };
}

/** Why this person cannot change this role, or null. */
export function whyLocked(r: RoleWithCaps, canManage: boolean, can: CanFn): string | null {
  if (r.is_system) return `${r.label} is protected. Nobody changes it here.`;
  if (!canManage) return "Only someone who manages roles can change this.";
  const lacking = r.capabilities.filter((c) => !can(c)).length;
  if (lacking) return `${r.label} can do ${lacking === 1 ? "a thing" : `${lacking} things`} you cannot, so you cannot change it.`;
  return null;
}

export const roleSlug = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/**
 * Saving under a key that exists would replace that role's set. The shipped
 * editor does it silently; here it is refused.
 */
export function whyNotNewRole(label: string, roles: readonly RoleWithCaps[]): string | null {
  const k = roleSlug(label);
  if (!k) return "Give it a name.";
  const hit = roles.find((r) => r.key === k || norm(r.label) === norm(label));
  return hit ? `There is a role called ${hit.label}.` : null;
}

/* ---------- time ---------- */

export interface JoinDot {
  id: string;
  name: string;
  team: string | null;
  at: string;
}

/** Local calendar day of a moment. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Two weeks without a sign of them, of people who have been here. */
export const isQuiet = (o: Pick<OpsPerson, "online" | "last_active">, now: number): boolean => !o.online && !!o.last_active && now - Date.parse(o.last_active) > 14 * 864e5;
