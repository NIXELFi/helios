import { setStatus, updateItem, type Approval, type Caps, type Item, type Status } from "../../modules/purchasing/lib/api";
import { VOTED_FIELDS, statusOptions, whyNotEdit } from "../../modules/purchasing/lib/partRules";
import { PRICED, movesTotal } from "../../modules/purchasing/lib/partCells";
import { countingVotes, type ApprovalRule } from "../../modules/purchasing/lib/queue";
import { fetchEvidence, fetchResolutions, fetchTransactions, linkEvidence, linkItem, reopenDiscrepancy, resolveDiscrepancy, setAllocations, updateTxn, type TxnFields } from "../../modules/purchasing/finance/api";
import type { Txn, TxnAllocation } from "../../modules/purchasing/finance/ledger";
import { STATUS_LABEL } from "../../modules/purchasing/lib/api";
import { moneyText, plural } from "../kit";
import { Refused, act, clearNote, say } from "./act";
import { agoraNow, type AgoraServices } from "./services";
import { setUi } from "./ui";
import { FIELD } from "./model/words";
import { needsLine } from "./model/reach";

/*
 * Undo puts back what this window wrote, and only while it still stands. Agora
 * has no realtime: what is on screen may be a minute old, so every undo reads
 * first, compares field by field with what was sent, leaves the rest alone and
 * says so. One that drops somebody's vote opens a line, like the edit does.
 */

export interface Change { item: Item; patch: Record<string, unknown> }
/** One part of an edit: the part as it was, what to put back, and what this window left there. */
export interface Back extends Change { wrote: Record<string, unknown> }

const blank = (v: unknown): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
/** Nothing and empty are the same to the server's text fields; 4 and "4.00" are one number. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return String(a).trim() === String(b).trim();
}

/** What an edit left behind: the server's own answer when it has the field (it tidies, and works the estimate out), else what was sent. */
export function wroteBy(patch: Record<string, unknown>, answer: unknown): Record<string, unknown> {
  const row = answer && typeof answer === "object" ? (answer as Record<string, unknown>) : {};
  const total = movesTotal(patch) && "total_estimate_cents" in row ? { total_estimate_cents: row.total_estimate_cents } : {};
  return { ...Object.fromEntries(Object.keys(patch).map((k) => [k, k in row ? row[k] : patch[k]])), ...total };
}

const field = (row: unknown, k: string): unknown => (row as Record<string, unknown>)[k];
/** The fields that still hold what was written, and the ones somebody changed since. One that holds the old value already is in neither. */
export function splitFields(now: unknown, wrote: Record<string, unknown>, back: Record<string, unknown>): { still: string[]; moved: string[] } {
  const still: string[] = [], moved: string[] = [];
  for (const k of Object.keys(back)) {
    if (sameValue(field(now, k), wrote[k])) still.push(k);
    else if (!sameValue(field(now, k), back[k])) moved.push(k);
  }
  return { still, moved };
}
const pick = (o: Record<string, unknown>, ks: readonly string[]): Record<string, unknown> => Object.fromEntries(ks.map((k) => [k, o[k]]));

const word = (k: string): string => (k === "unit_price_cents" ? "the price" : k === "total_estimate_cents" ? "the total" : (FIELD[k] ?? k.replace(/_/g, " ")).toLowerCase());

export interface Left { name: string; why: string }
/** Which part of an edit may still be put back, on what the server says now. */
export function planBack(back: readonly Back[], live: ReadonlyMap<string, Item>, caps: Caps | null): { changes: Change[]; left: Left[] } {
  const changes: Change[] = [];
  const left: Left[] = [];
  for (const b of back) {
    const now = live.get(b.item.id);
    if (!now) { left.push({ name: b.item.title, why: "is gone" }); continue; }
    let { still, moved } = splitFields(now, b.wrote, b.patch);
    // The estimate that came with a price goes back only together with the whole price. Otherwise the server works it out again.
    const priced = PRICED.filter((k) => k in b.patch);
    if (priced.length && "total_estimate_cents" in b.patch) {
      const rest = (ks: string[]) => ks.filter((k) => k !== "total_estimate_cents");
      const whole = "total_estimate_cents" in b.wrote && priced.some((k) => still.includes(k)) && !priced.some((k) => moved.includes(k));
      if (!whole) still = rest(still);
      moved = rest(moved);
    }
    if (moved.length) left.push({ name: now.title, why: `${moved.map(word).join(" and ")} changed since` });
    if (!still.length) continue;
    const no = whyNotEdit(caps, now);
    if (no) { left.push({ name: now.title, why: no.charAt(0).toLowerCase() + no.slice(1) }); continue; }
    changes.push({ item: now, patch: pick(b.patch, still) });
  }
  return { changes, left };
}
export const restartsOf = (changes: readonly Change[], approvals: readonly Approval[], rule: ApprovalRule): Change[] =>
  changes.filter((c) => c.item.status === "READY" && Object.keys(c.patch).some((k) => VOTED_FIELDS.has(k)) && countingVotes(c.item, approvals, rule).length > 0);

export function leftText(left: readonly Left[]): string {
  if (!left.length) return "";
  if (left.length === 1) return `${left[0]!.name} was left alone: ${left[0]!.why}.`;
  return `${left.length} were left alone: ${left.slice(0, 2).map((l) => `${l.name}, ${l.why}`).join("; ")}${left.length > 2 ? ` and ${left.length - 2} more` : ""}.`;
}

export const NOT_LOOKED = "Could not look first, so nothing was put back.";
export const LOOKING = "Looking first";
const LOOK_MS = 10_000;
/** A read that never answers must not hold the next Undo. */
export async function limited<T>(read: () => Promise<T>, ms = LOOK_MS): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read(), new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("timed out")), ms); })]);
  } finally { clearTimeout(t); }
}

/** Sends the changes and says which parts went. The first refusal stops the rest. */
export type Writer = (changes: readonly Change[]) => Promise<{ went: ReadonlySet<string>; error: string | null }>;

let busy: string | null = null;
/** `keep` gets what is still worth undoing; nothing is said to be put back but what went. */
export async function putBack(back: readonly Back[], write: Writer, keep: (rest: readonly Back[]) => void = () => {}, ok: ReadonlySet<string> = new Set()): Promise<void> {
  if (busy) { say(busy); return; }
  busy = "Still looking what stands. One Undo at a time.";
  try {
    const a = agoraNow();
    if (!a) return;
    say(LOOKING);
    let d;
    try { d = await limited(a.read); } catch {
      say(NOT_LOOKED, "error", { label: "Undo", run: () => void putBack(back, write, keep, ok) });
      return;
    }
    const { changes, left } = planBack(back, new Map(d.items.map((i) => [i.id, i])), d.caps);
    const drops = restartsOf(changes, d.approvals, a.rule);
    if (drops.some((c) => !ok.has(c.item.id))) {
      clearNote();
      setUi({ back: {
        rows: changes.map((c) => c.item.title),
        drops: drops.map((c) => ({ title: c.item.title, votes: countingVotes(c.item, d.approvals, a.rule).length })),
        left: leftText(left),
        run: () => void putBack(back, write, keep, new Set(drops.map((c) => c.item.id))),
      } });
      return;
    }
    if (!changes.length) { keep([]); say(leftText(left) || "It is as it was already.", left.length ? "error" : "plain"); return; }
    busy = "The last Undo is still being sent.";
    const { went, error } = await write(changes);
    keep(back.filter((b) => changes.some((c) => c.item.id === b.item.id) && !went.has(b.item.id)));
    const done = went.size ? `Put back ${plural(went.size, "row")}.` : "Nothing was put back.";
    if (error) say(`${went.size || changes.length > 1 ? `Put back ${went.size} of ${changes.length}, then ` : ""}${error}`, "error");
    else say([done, leftText(left)].filter(Boolean).join(" "), left.length ? "error" : "plain");
  } finally { busy = null; }
}

/** For one part, outside the sheet. */
export const writeParts: Writer = async (changes) => {
  const a = agoraNow();
  const went = new Set<string>();
  if (!a) return { went, error: "Nothing was put back." };
  const r = await act(changes.map((c) => c.item.id), async () => {
    for (const c of changes) { await updateItem(a.client, c.item.id, c.patch); went.add(c.item.id); }
  }, { quiet: true });
  return { went, error: r === true ? null : r };
};

/** The status a whole set was moved to, put back for those that are still there. */
export async function undoStatusNow(a: AgoraServices, xs: readonly Item[], to: Status, from: Status): Promise<void> {
  say(LOOKING);
  let d;
  try { d = await limited(a.read); } catch { say(NOT_LOOKED, "error", { label: "Undo", run: () => void undoStatusNow(a, xs, to, from) }); return; }
  const live = new Map(d.items.map((i) => [i.id, i]));
  const still: Item[] = [], left: Left[] = [];
  for (const x of xs) {
    const now = live.get(x.id);
    if (!now) left.push({ name: x.title, why: "is gone" });
    else if (now.status === from) continue;
    else if (now.status !== to) left.push({ name: now.title, why: `it is ${STATUS_LABEL[now.status].toLowerCase()} now` });
    else if (!statusOptions(d.caps, now).includes(from) || needsLine({ caps: d.caps }, [now], from)) left.push({ name: now.title, why: "your role cannot put that back" });
    else still.push(now);
  }
  if (!still.length) { say(leftText(left) || "It is as it was already.", left.length ? "error" : "plain"); return; }
  const r = await act(still.map((i) => i.id), () => setStatus(a.client, still.map((i) => i.id), from), { quiet: true });
  if (r !== true) say(r, "error");
  else say([`${still.length === 1 ? still[0]!.title : plural(still.length, "part")}: ${STATUS_LABEL[from].toLowerCase()} again.`, leftText(left)].filter(Boolean).join(" "), left.length ? "error" : "plain");
}

/* ---------- the books ---------- */

const SINCE = "It was changed since, so it was left alone.";
async function look<T>(read: () => Promise<T>): Promise<T> {
  try { return await limited(read); } catch { throw new Refused(NOT_LOOKED); }
}
/** Only the ones that could not be looked at or got no answer can be asked again. */
async function undo(key: string, fn: () => Promise<string | void>): Promise<void> {
  let more = "";
  const r = await act(key, async () => { more = (await fn()) ?? ""; }, { quiet: true });
  if (r === true) say(["Put back.", more].filter(Boolean).join(" "), more ? "error" : "plain");
  else say(r, "error", r === NOT_LOOKED ? { label: "Undo", run: () => void undo(key, fn) } : undefined);
}
const lineOf = async (a: AgoraServices, id: number): Promise<Txn> => {
  const t = (await look(() => fetchTransactions(a.client))).find((x) => x.id === id);
  if (!t) throw new Refused("The line is gone, so nothing was put back.");
  return t;
};
const abs = (t: Pick<Txn, "amount_cents">): number => Math.abs(t.amount_cents);
const total = (xs: readonly TxnAllocation[]): number => xs.reduce((s, x) => s + x.amount_cents, 0);

/** A ledger line's fields. */
export const undoTxn = (a: AgoraServices, t: Txn, wrote: TxnFields): Promise<void> => undo(`t:${t.id}`, async () => {
  const now = await lineOf(a, t.id);
  const back = pick(t as unknown as Record<string, unknown>, Object.keys(wrote));
  let { still, moved } = splitFields(now, wrote as Record<string, unknown>, back);
  // The kind carries the sign of the amount: the two go together or not at all.
  if (["amount_cents", "kind"].some((k) => moved.includes(k)) && "kind" in wrote) { const pair = (k: string) => k === "amount_cents" || k === "kind"; const both = still.filter(pair); still = still.filter((k) => !pair(k)); moved = [...moved, ...both]; }
  if (!still.length) { if (moved.length) throw new Refused(SINCE); return; }
  await updateTxn(a.client, t.id, pick(back, still));
  const split = total(now.txn_allocations);
  return [
    moved.length ? `${moved.map((k) => k.replace(/_cents$|_id$/, "").replace(/_/g, " ")).join(" and ")} changed since and was left alone.`.replace(/^./, (c) => c.toUpperCase()) : "",
    still.includes("amount_cents") && split && split !== abs(t) && now.kind !== "transfer" ? `The split adds up to ${moneyText(split)}. Fix it so the budgets match.` : "",
  ].filter(Boolean).join(" ") || undefined;
});

const key3 = (xs: readonly TxnAllocation[]): string => xs.map((x) => `${x.project_id ?? "team"}/${x.subteam_id}:${x.amount_cents}`).sort().join(" ");
export const sameSplit = (a: readonly TxnAllocation[], b: readonly TxnAllocation[]): boolean => key3(a) === key3(b);
/** A ledger line's split. Not put back over another one, nor on an amount it does not add up to. */
export const undoSplit = (a: AgoraServices, t: Txn, wrote: readonly TxnAllocation[], basis: string): Promise<void> => undo(`t:${t.id}`, async () => {
  const before = t.txn_allocations.map((x) => ({ project_id: x.project_id, subteam_id: x.subteam_id, amount_cents: x.amount_cents }));
  const now = await lineOf(a, t.id);
  if (sameSplit(now.txn_allocations, before)) return;
  if (!sameSplit(now.txn_allocations, wrote)) throw new Refused(SINCE);
  if (abs(now) !== abs(t)) throw new Refused("The amount changed since, so the split was left alone.");
  await setAllocations(a.client, t.id, before, basis);
});

/** Attached to a line, or taken off one. */
export const undoLink = (a: AgoraServices, key: string, e: { id: number; item_id?: string | null }, wrote: number | null, before: number | null): Promise<void> => undo(key, async () => {
  const now = e.item_id
    ? (await look(a.read)).items.find((i) => i.id === e.item_id)?.finance_txn_id
    : (await look(() => fetchEvidence(a.client))).find((x) => x.id === e.id)?.txn_id;
  if (now === undefined) throw new Refused("It is gone, so nothing was put back.");
  if (now === before) return;
  if (now !== wrote) throw new Refused(SINCE);
  await (e.item_id ? linkItem(a.client, e.item_id, before) : linkEvidence(a.client, e.id, before));
});

/** Things marked as fine: opened again only while the reason is the one written here. */
export const undoFine = (a: AgoraServices, key: string, keys: readonly string[], note: string): Promise<void> => undo(key, async () => {
  const rows = await look(() => fetchResolutions(a.client));
  let left = 0;
  for (const k of keys) {
    const r = rows.find((x) => x.key === k);
    if (!r) continue;
    if (!sameValue(r.note, note) || !sameValue(r.resolved_by_name, a.me)) { left++; continue; }
    await reopenDiscrepancy(a.client, k);
  }
  if (left && left === keys.length) throw new Refused(SINCE);
  return left ? `${plural(left, "reason")} changed since and ${left === 1 ? "was" : "were"} left alone.` : undefined;
});
/** Opened again: marked as fine once more, unless somebody gave another reason meanwhile. */
export const undoReopen = (a: AgoraServices, key: string, k: string, note: string, by: string): Promise<void> => undo(key, async () => {
  if ((await look(() => fetchResolutions(a.client))).some((x) => x.key === k)) throw new Refused(SINCE);
  await resolveDiscrepancy(a.client, k, note, by);
});
