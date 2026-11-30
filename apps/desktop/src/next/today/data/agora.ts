import { remaining } from "../../../modules/purchasing/lib/queue";
import { itemCost, ON_THE_WAY, type BudgetRow, type Item } from "../../../modules/purchasing/lib/api";
import type { PurchasingData } from "../../../modules/purchasing/lib/usePurchasing";
import { dateText, dayDiff, moneyText, plural } from "../../kit";
import type { Fact } from "../model/tasks";

/** What Today says about purchasing, from the one Agora load. Pure. */

export interface AgoraRow { id: string; title: string; facts: Fact[]; cents: number | null; teamId: string | null }

const teamOf = (i: Item): string | null => i.item_allocations[0]?.subteam_id ?? null;
const readyDays = (i: Item, now: Date): number => (i.ready_at ? Math.max(0, -dayDiff(i.ready_at, now)) : 0);

/** Ready, and not voted on by me. Longest waiting first. */
export function toVote(d: PurchasingData, uid: string, now: Date): AgoraRow[] {
  const voted = new Set(d.approvals.filter((a) => a.user_id === uid).map((a) => a.item_id));
  return d.items
    .filter((i) => i.status === "READY" && !voted.has(i.id))
    .sort((a, b) => readyDays(b, now) - readyDays(a, now) || a.code.localeCompare(b.code))
    .map((i) => {
      const n = readyDays(i, now);
      return { id: i.id, title: i.title, facts: [{ text: i.requester_name }, { text: n ? plural(n, "day") : "today" }], cents: itemCost(i) || null, teamId: teamOf(i) };
    });
}

export function toOrder(d: PurchasingData, now: Date): AgoraRow[] {
  return d.items
    .filter((i) => i.status === "APPROVED")
    .sort((a, b) => (a.needed_by ?? "9").localeCompare(b.needed_by ?? "9") || a.code.localeCompare(b.code))
    .map((i) => ({ id: i.id, title: i.title, facts: [...(i.needed_by ? [dayDiff(i.needed_by, now) < 0 ? { text: `Needed ${plural(-dayDiff(i.needed_by, now), "day")} ago`, strong: true } : { text: `Needed ${dayDiff(i.needed_by, now) === 0 ? "today" : dateText(i.needed_by, { column: true, now })}` }] : []), { text: i.vendor ?? "No vendor" }], cents: itemCost(i) || null, teamId: teamOf(i) }));
}

/** My own requests that moved: declined, arrived, or on the way. */
export function mineMoved(d: PurchasingData, uid: string, now: Date): AgoraRow[] {
  const out: (AgoraRow & { w: number })[] = [];
  for (const i of d.items) {
    if (i.requester_id !== uid) continue;
    const x = i as Item & { denied_reason?: string | null; delivered_at?: string | null };
    const base = { id: i.id, title: i.title, cents: null, teamId: teamOf(i) };
    if (i.status === "DENIED") out.push({ ...base, w: 0, facts: [{ text: "Declined", strong: true }, ...(x.denied_reason ? [{ text: x.denied_reason }] : [])] });
    else if (i.status === "DELIVERED") out.push({ ...base, w: 1, facts: [{ text: x.delivered_at ? `Arrived ${dateText(x.delivered_at, { now })}` : "Arrived" }] });
    else if (i.status === "SHIPPED" && i.est_delivery && dayDiff(i.est_delivery, now) <= 3) out.push({ ...base, w: 2, facts: [{ text: `Arrives ${dayDiff(i.est_delivery, now) === 0 ? "today" : dateText(i.est_delivery, { column: true, now })}` }] });
  }
  return out.sort((a, b) => a.w - b.w || a.title.localeCompare(b.title)).map(({ w: _w, ...r }) => r);
}

/** The next two on the way for my subteams that have a date. More would crowd the work out. */
export function arriving(d: PurchasingData, uid: string, teams: ReadonlySet<string>, now: Date): { id: string; title: string; eta: string }[] {
  return d.items
    .filter((i) => ON_THE_WAY.has(i.status) && i.status !== "DELIVERED" && i.est_delivery && (i.requester_id === uid || i.item_allocations.some((a) => teams.has(a.subteam_id))))
    .map((i) => ({ id: i.id, title: i.title, eta: i.est_delivery!.slice(0, 10) }))
    .filter((x) => dayDiff(x.eta, now) >= 0)
    .sort((a, b) => a.eta.localeCompare(b.eta))
    .slice(0, 2);
}

/** Asked for by my subteams since then, not by me. */
export function askedSince(d: PurchasingData, uid: string, teams: ReadonlySet<string> | null, from: Date): { id: string; title: string; who: string; cents: number | null; at: string }[] {
  const t0 = from.getTime();
  return d.items
    .filter((i) => i.requester_id !== uid && i.ready_at && new Date(i.ready_at).getTime() >= t0 && (!teams || i.item_allocations.some((a) => teams.has(a.subteam_id))))
    .sort((a, b) => b.ready_at!.localeCompare(a.ready_at!))
    .map((i) => ({ id: i.id, title: i.title, who: i.requester_name, cents: itemCost(i) || null, at: i.ready_at! }));
}

/** `Suspension has $1,184.20 left`, only when one budget line is mine. */
export function budgetLeft(d: PurchasingData, teams: ReadonlySet<string>, projectId: string | null): string | null {
  const rows = d.budgets.filter((b: BudgetRow) => b.budget_line_id && (!projectId || b.project_id === projectId) && b.subteam_ids.some((s) => teams.has(s)));
  if (rows.length !== 1) return null;
  const b = rows[0]!;
  // The same figure the request form and Budgets print: what is only on the list is not spent.
  const left = remaining(b);
  return left >= 0 ? `${b.name} has ${moneyText(left)} left` : `${b.name} is ${moneyText(-left)} over`;
}
