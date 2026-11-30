// What a person may do to a part, as the server would answer it
// (purchasing.update_item, set_status, delete_items). The client only decides
// what to offer. Pure, used by both looks.

import { ORDERED_STATUSES, REQUESTER_MOVES, STATUSES, can, type Caps, type Item, type Status } from "./api";

/** May this person ask for parts in a subteam this part belongs to? */
export const canRequestItem = (caps: Caps | null, i: Item): boolean =>
  i.item_allocations.some((a) => can(caps, "purchasing.request", a.subteam_id));

export function canEditPart(caps: Caps | null, i: Item): boolean {
  return can(caps, "purchasing.approve") || ((i.status === "PLANNED" || i.status === "READY") && canRequestItem(caps, i));
}

/** Why a part can't be edited, or null when it can. */
export function whyNotEdit(caps: Caps | null, i: Item): string | null {
  if (canEditPart(caps, i)) return null;
  if (!canRequestItem(caps, i)) return "It belongs to another subteam";
  return "Only execs change a part once it is approved";
}

/** The statuses this person may set, the current one included. */
export function statusOptions(caps: Caps | null, i: Item): Status[] {
  // the CFO: any status (approvals given in person)
  if (can(caps, "purchasing.override")) return STATUSES;
  // Execs may set any status the server allows: APPROVED only comes from two
  // approvals, and nothing unapproved can jump to ordered/shipped/received.
  if (can(caps, "purchasing.approve")) {
    const approved = ORDERED_STATUSES.has(i.status) || i.status === "APPROVED";
    return STATUSES.filter((s) => s === i.status || (s !== "APPROVED" && (approved || !ORDERED_STATUSES.has(s))));
  }
  if (!canRequestItem(caps, i)) return [i.status];
  return [i.status, ...(REQUESTER_MOVES[i.status] ?? [])];
}

const DELETABLE: ReadonlySet<Status> = new Set<Status>(["PLANNED", "READY", "DENIED", "CANCELLED", "HAVE"]);

/** Why a part can't be deleted, or null when the server should take it. */
export function whyNotDelete(caps: Caps | null, i: Item): string | null {
  if (!can(caps, "purchasing.approve") && !can(caps, "purchasing.override")) return "Only execs delete parts";
  if (i.finance_txn_id != null) return "It is matched to a charge in the ledger";
  if (can(caps, "purchasing.override")) return null;
  return DELETABLE.has(i.status) ? null : "Approved and ordered parts count toward the budget. Cancel it, or undo the order, first";
}

/** Will this status change count as the CFO's approval in person? */
export function approvesInPerson(caps: Caps | null, i: Item, to: Status): boolean {
  return can(caps, "purchasing.override") && i.status !== "APPROVED" && !ORDERED_STATUSES.has(i.status) && (to === "APPROVED" || ORDERED_STATUSES.has(to));
}

/** The fields whose change restarts approval on a part that is waiting for votes (update_item). */
export const VOTED_FIELDS: ReadonlySet<string> = new Set(["title", "vendor", "product_url", "part_number", "quantity", "unit_price_cents", "tax_shipping_cents", "total_estimate_cents"]);
