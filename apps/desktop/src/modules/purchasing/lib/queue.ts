// The approvals queue: who waits, how long, how many votes, and what a vote
// does to the budget line. Pure, used by both looks.

import { itemCost, type Approval, type BudgetRow, type Item } from "./api";
import type { Waiter } from "./approvalFilter";

/** The approval rule is a setting (the server's decide() reads the same ones). */
export interface ApprovalRule { required: number; selfCounts: boolean }

/** The budget line covering an item's (car, subteam). */
export function lineFor(budgets: readonly BudgetRow[], projectId: string, subteamId: string): BudgetRow | undefined {
  return budgets.find((b) => b.project_id === projectId && b.subteam_ids.includes(subteamId));
}

export function remaining(b: Pick<BudgetRow, "budget_cents" | "spent_cents" | "committed_cents">): number {
  return b.budget_cents - b.spent_cents - b.committed_cents;
}

export interface QueueEntry extends Waiter { mine: Approval | undefined; flag: "" | "nudge" | "stale" }

export function waitingQueue(items: readonly Item[], approvals: readonly Approval[], userId: string | null, now: number): QueueEntry[] {
  return items
    .filter((i) => i.status === "READY")
    .map((i) => {
      const mine = approvals.find((a) => a.item_id === i.id && a.user_id === userId);
      const hours = i.ready_at ? (now - new Date(i.ready_at).getTime()) / 3_600_000 : 0;
      const flag = hours > 14 * 24 ? "stale" : (i.priority === "HIGH" && hours > 24) || hours > 72 ? "nudge" : "";
      return { i, mine, voted: !!mine, hours, flag };
    });
}

/** The approvals that count toward the rule. */
export function countingVotes(i: Item, approvals: readonly Approval[], rule: ApprovalRule): Approval[] {
  return approvals.filter((a) => a.item_id === i.id && a.decision === "approve" && (rule.selfCounts || a.user_id !== i.requester_id));
}

/** Each budget line a part touches, and its share. A part whose subteam has no line gives `line: undefined`. */
export function budgetShares(i: Item, budgets: readonly BudgetRow[]): { projectId: string; subteamId: string; line: BudgetRow | undefined; cents: number }[] {
  return i.item_allocations.map((a) => ({
    projectId: a.project_id, subteamId: a.subteam_id, line: lineFor(budgets, a.project_id, a.subteam_id), cents: Math.round(itemCost(i) * a.percent / 100),
  }));
}
