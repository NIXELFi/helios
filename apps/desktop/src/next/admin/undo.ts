import type { Person, PersonRole } from "../../modules/org/data/useOrgData";
import { say, type Step } from "./model";

/*
 * Undo in Admin is a new act, and its note stays for minutes. So each one reads
 * the server first and goes on only where what this window wrote still stands.
 * There is no realtime here and the server has no compare and swap: between the
 * look and the write a moment is left (SERVER-NEEDS AM-S11).
 */

export const CHANGED = "Their roles changed since, so nothing was put back.";
export const NOT_LOOKED = "Could not look first, so nothing was put back.";
/** Null: all of it went back. A string: none of it, and why. `part`: some of it, in a sentence of its own. */
export type UndoEnd = null | string | { part: string };

type Ranked = Pick<PersonRole, "role" | "subteam_id" | "program">;
const rankKey = (r: Pick<PersonRole, "role" | "program">): string => `${r.role}:${r.program ?? ""}`;
/** What someone holds in one subteam, or for the whole team. */
export const scopeRoles = (p: { roles: readonly Ranked[] } | undefined, subteamId: string | null): string[] => (p?.roles ?? []).filter((r) => (r.subteam_id ?? null) === subteamId).map(rankKey).sort();
/** After a grant: one rank per subteam (pm.grant_role drops the others), one more for the whole team. */
export const afterGrant = (p: { roles: readonly Ranked[] }, role: string, subteamId: string | null): string[] => (subteamId ? [`${role}:`] : [...new Set([...scopeRoles(p, null), `${role}:`])].sort());
export const afterRevoke = (p: { roles: readonly Ranked[] }, role: string, subteamId: string | null): string[] => scopeRoles({ roles: p.roles.filter((r) => r.role !== role || (r.subteam_id ?? null) !== subteamId) }, subteamId);
export const afterProgram = (p: { roles: readonly Ranked[] }, role: string, subteamId: string, program: "ic" | "ev" | null): string[] => scopeRoles({ roles: p.roles.map((r) => (r.role === role && r.subteam_id === subteamId ? { ...r, program } : r)) }, subteamId);
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export interface RoleIo { people: () => Promise<Person[]>; step: (userId: string, s: Step) => Promise<string | null> }
export interface RoleUndo {
  userId: string;
  name: string;
  /** What the act left there. */
  stood: readonly { subteamId: string | null; roles: readonly string[] }[];
  steps: readonly Step[];
}

/** Puts ranks back where nothing changed since: all of these people or nobody, or (`each`) whoever still stands. */
export async function putRolesBack(io: RoleIo, jobs: readonly RoleUndo[], mode: "all" | "each" = "all"): Promise<UndoEnd> {
  let people: Person[];
  try { people = await io.people(); } catch { return NOT_LOOKED; }
  const stands = (j: RoleUndo) => {
    const p = people.find((x) => x.user_id === j.userId);
    return !!p && j.stood.every((s) => same(scopeRoles(p, s.subteamId), [...s.roles].sort()));
  };
  const go = jobs.filter(stands);
  const left = jobs.filter((j) => !go.includes(j));
  if (!go.length || (mode === "all" && left.length)) return CHANGED;
  let sent = 0, whole = 0;
  for (const j of go) {
    for (const s of j.steps) {
      const no = await io.step(j.userId, s);
      if (no) return sent ? { part: mode === "each" ? `${whole} put back, then ${j.name}: ${no}` : `Only part of it was put back. ${no}` } : no;
      sent++;
    }
    whole++;
  }
  if (!left.length) return null;
  const names = left.slice(0, 3).map((j) => j.name).join(", ") + (left.length > 3 ? ` and ${left.length - 3} more` : "");
  return { part: `${whole} put back. ${names} ${left.length === 1 ? "was" : "were"} left alone: their roles changed since.` };
}

const blank = (v: unknown) => v === null || v === undefined || v === "";
export const sameField = (a: unknown, b: unknown): boolean => (blank(a) || blank(b) ? blank(a) && blank(b) : a === b);
/** Puts the fields back that still hold what was written. `write` answers why not, or null. */
export async function putFieldsBack<T extends Record<string, unknown>>(look: () => Promise<Record<string, unknown> | null>, wrote: T, was: T, write: (patch: Partial<T>, now: Record<string, unknown>) => Promise<string | null>, words: (k: string) => string = (k) => k.replace(/_/g, " ")): Promise<UndoEnd> {
  let now: Record<string, unknown> | null;
  try { now = await look(); } catch { return NOT_LOOKED; }
  if (!now) return "It is gone.";
  const row = now;
  const keys = Object.keys(wrote);
  const still = keys.filter((k) => sameField(row[k], wrote[k]));
  const moved = keys.filter((k) => !still.includes(k) && !sameField(row[k], was[k]));
  if (!still.length) return moved.length ? "It was changed since, so nothing was put back." : "It is as it was already.";
  let no: string | null;
  try { no = await write(Object.fromEntries(still.map((k) => [k, was[k]])) as Partial<T>, row); } catch (e) { no = say(e); }
  if (no) return no;
  return moved.length ? { part: `Put back, but not the ${moved.map(words).join(" and the ")}: ${moved.length > 1 ? "they were" : "it was"} changed since.` } : null;
}
