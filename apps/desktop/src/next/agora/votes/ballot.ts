import { useSyncExternalStore } from "react";
import { decide, itemCost, type Approval, type BudgetRow, type Item } from "../../../modules/purchasing/lib/api";
import { lineFor, remaining } from "../../../modules/purchasing/lib/queue";
import type { SupabaseClient } from "@helios/auth";
import { moneyText } from "../../kit";
import { isLost, writeText } from "../act";
import { agoraNow } from "../services";

/**
 * A vote is a ballot. Marks touch nobody and live in this window only; Send
 * runs `decide` one request at a time and prints what the server said on each.
 * There is no undo after Send: the server has none.
 */
export type Mark = "yes" | "no";
export interface Result { ok: boolean; decision: Mark; text: string; status?: string; /** No answer: it may have been counted. */ lost?: boolean }
/** What the hand saw when it marked: the price, who pays, and what each of their lines had left. */
export interface Seen { cost: number; pays: string; left: ReadonlyMap<string, number> }
export interface Ballot {
  marks: ReadonlyMap<string, Mark>;
  seen: ReadonlyMap<string, Seen>;
  /** Marked ones that stopped waiting while they were marked, with words. */
  lifted: ReadonlyMap<string, string>;
  results: ReadonlyMap<string, Result>;
  /** Rows sent in this visit stay where they are: nothing moves under the hand. */
  kept: ReadonlyMap<string, Item>;
  sending: boolean;
}
const EMPTY: Ballot = { marks: new Map(), seen: new Map(), lifted: new Map(), results: new Map(), kept: new Map(), sending: false };
let state: Ballot = EMPTY;
const subs = new Set<() => void>();
const put = (p: Partial<Ballot>) => {
  state = { ...state, ...p };
  for (const s of subs) s();
};
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
export const useBallot = (): Ballot => useSyncExternalStore(sub, () => state, () => state);
export const ballotNow = (): Ballot => state;
export const marksCount = (b: Ballot): number => b.marks.size;
/** One more each time the ballot is thrown away (sign out): a Send that was on its way stops. */
let gen = 0;
export const resetBallot = (): void => { gen++; put(EMPTY); };

export function setMark(id: string, m: Mark | null): void {
  if (state.sending || state.results.has(id)) return;
  const marks = new Map(state.marks);
  const seen = new Map(state.seen);
  const now = agoraNow();
  const i = now?.byId.get(id);
  if (m === null) { marks.delete(id); seen.delete(id); }
  else { marks.set(id, m); if (now && i) seen.set(id, seenOf(i, now.pur.budgets)); else seen.delete(id); }
  const lifted = new Map(state.lifted);
  lifted.delete(id);
  put({ marks, seen, lifted });
}
const paysOf = (i: Item): string => i.item_allocations.map((x) => `${x.project_id}/${x.subteam_id}:${x.percent}`).sort().join(" ");
const linesOf = (i: Item, budgets: readonly BudgetRow[]): BudgetRow[] => [...new Set(i.item_allocations.map((x) => lineFor(budgets, x.project_id, x.subteam_id)).filter((l): l is BudgetRow => !!l))];
export function seenOf(i: Item, budgets: readonly BudgetRow[]): Seen {
  return { cost: itemCost(i), pays: paysOf(i), left: new Map(linesOf(i, budgets).map((l) => [lineKey(l), remaining(l)])) };
}
/**
 * Why a mark no longer stands, or null. It was made for a price, for who pays and
 * for what their budget had left: when one of them is worse the vote is asked again.
 * A no does not depend on the budget.
 */
export function whyLifted(m: Mark, seen: Seen | undefined, i: Item | undefined, budgets: readonly BudgetRow[]): string | null {
  if (!i) return "It is gone";
  if (i.status !== "READY") return "It stopped waiting, so your mark is gone";
  if (!seen) return null;
  const now = seenOf(i, budgets);
  if (m === "yes" ? now.cost > seen.cost : now.cost !== seen.cost) return `The price changed from ${moneyText(seen.cost)} to ${moneyText(now.cost)}`;
  if (now.pays !== seen.pays) return "Who pays for it changed";
  if (m === "no") return null;
  for (const [k, was] of seen.left) {
    const is = now.left.get(k);
    if (is === undefined) return "Its budget line is gone";
    if (is < was) return `Left ${is < 0 ? "dropped to" : "is down to"} ${moneyText(is)}, it was ${moneyText(was)}`;
  }
  return null;
}
/** Space or a press on the ring: nothing, approve, decline, nothing. */
export const cycleMark = (id: string): void => setMark(id, state.marks.get(id) === undefined ? "yes" : state.marks.get(id) === "yes" ? "no" : null);
export const clearMarks = (): void => { if (!state.sending) put({ marks: new Map(), seen: new Map(), lifted: new Map() }); };

/** A mark whose request left the queue, or got worse since, is taken off and says so. */
export function pruneMarks(items: readonly Item[], budgets: readonly BudgetRow[] = []): void {
  if (state.sending || !state.marks.size) return;
  for (const [id, m] of state.marks) {
    const why = whyLifted(m, state.seen.get(id), items.find((x) => x.id === id), budgets);
    if (why) lift(id, why);
  }
}
function lift(id: string, why: string): void {
  const marks = new Map(state.marks);
  const seen = new Map(state.seen);
  const lifted = new Map(state.lifted);
  marks.delete(id);
  seen.delete(id);
  lifted.set(id, why);
  put({ marks, seen, lifted });
}
/** Leaving Votes lets the sent rows go. */
export const letGo = (): void => { if (!state.sending && (state.kept.size || state.results.size || state.lifted.size)) put({ kept: new Map(), results: new Map(), lifted: new Map() }); };

/** Why this person's vote would not count or is not possible, or null. */
export function whyNotVote(i: Item, uid: string | null, selfCounts: boolean): string | null {
  return i.requester_id !== null && i.requester_id === uid && !selfCounts ? "Someone else votes on your own request" : null;
}

/** What the server answered just now. */
export interface Fresh { items: readonly Item[]; budgets: readonly BudgetRow[]; approvals?: readonly Approval[] }
export const NOT_READ = "Could not look again, so nothing was sent. Your marks are kept.";

/** Null or empty when the ballot went through (each row says how it went), or the sentence why not all of it was sent. */
export async function sendBallot(client: SupabaseClient, items: readonly Item[], notes: ReadonlyMap<string, string>, after: () => Promise<void>, fresh?: () => Promise<Fresh>): Promise<string | null> {
  const list = [...state.marks];
  if (!list.length || state.sending) return null;
  // Whose votes these are. Another person, or nobody, and the rest stays unsent.
  const g = gen, who = agoraNow();
  const mine = (): boolean => {
    const now = agoraNow();
    return g === gen && (who === null || (now !== null && now.uid === who.uid));
  };
  const before = state.kept;
  const kept = new Map(state.kept);
  for (const [id] of list) { const i = items.find((x) => x.id === id); if (i) kept.set(id, i); }
  put({ sending: true, kept });
  // Read once more first. What is compared is what that read answered, not the list on
  // screen: React may not have taken it yet, and when the read failed there is nothing to
  // compare with, so nothing goes. A vote is never sent on a number nobody saw.
  let read: Fresh | null = null;
  if (fresh) {
    try { read = await fresh(); } catch {
      if (g !== gen) return null;
      put({ sending: false, kept: before });
      return NOT_READ;
    }
  }
  /** Reset: nothing of it is left to write to. Signed out but not reset yet: nothing more goes. */
  const stopped = (): null => { if (g === gen) put({ sending: false }); return null; };
  const readById = read && new Map(read.items.map((i) => [i.id, i]));
  let lost: string | null = null;
  for (const [id, m] of list) {
    // Nobody knows about the one before: the rest wait, their marks are kept.
    if (lost) break;
    if (!mine()) return stopped();
    // The list on screen goes on living while the votes go out: whichever of the two is worse counts.
    const now = agoraNow();
    const seen = state.seen.get(id);
    const item = readById?.get(id) ?? now?.byId.get(id);
    const why = (read && readById ? whyLifted(m, seen, readById.get(id), read.budgets) : null) ?? (now && seen ? whyLifted(m, seen, now.byId.get(id), now.pur.budgets) : null);
    if (why) { lift(id, why); continue; }
    let r: Result;
    try {
      const st = await decide(client, id, m === "yes" ? "approve" : "deny", notes.get(id) ?? "");
      r = { ok: true, decision: m, status: st, text: st === "APPROVED" ? "Approved" : st === "DENIED" ? "Declined" : "Voted" };
    } catch (e) {
      r = { ok: false, decision: m, text: writeText(e), lost: isLost(e) };
      if (r.lost) lost = id;
    }
    if (g !== gen) return null;
    const results = new Map(state.results);
    results.set(id, r);
    const marks = new Map(state.marks);
    const left = new Map(state.seen);
    if (r.ok) {
      marks.delete(id);
      left.delete(id);
      // What this ballot itself just spent is not news to the marks after it.
      const budgets = read?.budgets ?? now?.pur.budgets;
      if (r.status === "APPROVED" && item && budgets) for (const [k, s] of left) left.set(k, spent(s, item, budgets));
    }
    put({ results, marks, seen: left });
  }
  if (!mine()) return stopped();
  await after();
  if (g !== gen) return null;
  if (lost) return await foundVote(lost, read, fresh, items, g);
  // A refused one can be tried again: its sentence stays until it is marked anew.
  put({ sending: false });
  return null;
}
/** A vote with no answer: read once more and look whether it is counted. The server has one vote per person and part. */
async function foundVote(id: string, read: Fresh | null, fresh: (() => Promise<Fresh>) | undefined, items: readonly Item[], g: number): Promise<string | null> {
  const uid = agoraNow()?.uid ?? null;
  const r = state.results.get(id)!;
  const mine = (f: Fresh | null) => f?.approvals?.find((x) => x.item_id === id && x.user_id === uid);
  const name = items.find((x) => x.id === id)?.title ?? "that one";
  const rest = state.marks.size - 1;
  const kept = rest > 0 ? ` ${rest} more ${rest === 1 ? "was" : "were"} not sent.` : "";
  let now: Fresh | null = null;
  try { now = fresh ? await fresh() : null; } catch { /* still no answer */ }
  if (g !== gen) return null;
  const vote = mine(now), old = mine(read);
  if (vote && vote.decision === (r.decision === "yes" ? "approve" : "deny") && vote.at !== old?.at) {
    const status = now!.items.find((x) => x.id === id)?.status;
    const marks = new Map(state.marks), seen = new Map(state.seen), results = new Map(state.results);
    marks.delete(id);
    seen.delete(id);
    results.set(id, { ok: true, decision: r.decision, status, text: status === "APPROVED" ? "Approved" : status === "DENIED" ? "Declined" : "Voted" });
    put({ results, marks, seen, sending: false });
    return rest > 0 ? `The server stopped answering after ${name}, which is counted.${kept}` : "";
  }
  put({ sending: false });
  return `No answer on ${name}. It may or may not be counted${now ? ", and it is not on the list" : ""}.${kept}`;
}
function spent(s: Seen, i: Item, budgets: readonly BudgetRow[]): Seen {
  const left = new Map(s.left);
  for (const l of linesOf(i, budgets)) { const k = lineKey(l); if (left.has(k)) left.set(k, left.get(k)! - shareOf(i, l, budgets)); }
  return { ...s, left };
}
const shareOf = (x: Item, line: BudgetRow, budgets: readonly BudgetRow[]): number => x.item_allocations.reduce((s, y) => (lineFor(budgets, y.project_id, y.subteam_id) === line ? s + Math.round(itemCost(x) * y.percent / 100) : s), 0);
export function retryMark(id: string): void {
  const results = new Map(state.results);
  results.delete(id);
  put({ results });
}

/* ---------- what the marks do to the budgets (pure) ---------- */

export const lineKey = (b: BudgetRow): string => b.budget_line_id ?? `${b.project_id ?? "team"}:${b.name}`;

/**
 * Left after this part on its first budget line. Marked yes: after the marked
 * ones above it and itself. Otherwise: after every marked one on the line, and itself.
 */
export function afterOf(i: Item, order: readonly Item[], marks: ReadonlyMap<string, Mark>, budgets: readonly BudgetRow[]): { line: BudgetRow | undefined; left: number; after: number } | null {
  const a = i.item_allocations[0];
  if (!a) return null;
  const line = lineFor(budgets, a.project_id, a.subteam_id);
  if (!line) return { line: undefined, left: 0, after: 0 };
  const left = remaining(line);
  const share = (x: Item) => shareOf(x, line, budgets);
  let used = 0;
  let reached = false;
  for (const x of order) {
    const on = marks.get(x.id) === "yes";
    if (x.id === i.id) { reached = true; used += share(x); if (on) break; continue; }
    if (on) used += share(x);
  }
  if (!reached) used += share(i);
  return { line, left, after: left - used };
}

/** The segments a line's bar shows: the marked parts in order, and the selected one if it is not marked. */
export function segmentsOf(line: BudgetRow, order: readonly Item[], marks: ReadonlyMap<string, Mark>, budgets: readonly BudgetRow[], selected: string | null): { id: string; label: string; cents: number; on: boolean }[] {
  const out: { id: string; label: string; cents: number; on: boolean }[] = [];
  for (const x of order) {
    const on = marks.get(x.id) === "yes";
    if (!on && x.id !== selected) continue;
    const cents = shareOf(x, line, budgets);
    if (cents > 0) out.push({ id: x.id, label: x.title, cents, on });
  }
  return out;
}
