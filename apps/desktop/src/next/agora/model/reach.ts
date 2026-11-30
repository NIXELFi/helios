import type { Caps, Item, Status } from "../../../modules/purchasing/lib/api";
import { approvesInPerson } from "../../../modules/purchasing/lib/partRules";

/** A status change that tells somebody, or counts as the CFO's word, opens a line first. */
export function needsLine(a: { caps: Caps | null }, xs: readonly Item[], to: Status): boolean {
  return to === "READY" || to === "DELIVERED" || to === "DENIED" || to === "CANCELLED" || xs.some((i) => approvesInPerson(a.caps, i, to));
}
