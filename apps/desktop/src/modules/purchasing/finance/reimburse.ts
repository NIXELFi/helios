// Reimbursements: who is owed what, and the rules for paying. Pure, used by both looks.

import { typedCents } from "../lib/money";
import type { ReimbursementWithReceipts } from "./api";
import type { PaidWith } from "./ledger";

export interface OwedPerson { person: string; rows: ReimbursementWithReceipts[]; owed: number; paid: number; unpaid: number }

/** Approved and paid ones per person, the most owed first. */
export function owedByPerson(all: readonly ReimbursementWithReceipts[]): OwedPerson[] {
  const m = new Map<string, ReimbursementWithReceipts[]>();
  for (const r of all) {
    if (r.status === "requested" || r.status === "denied") continue;
    const k = r.person_name.trim();
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return [...m.entries()].map(([person, rows]) => ({
    person, rows: rows.sort((a, b) => Number(a.status === "paid") - Number(b.status === "paid") || a.id - b.id),
    owed: rows.filter((r) => r.status === "owed").reduce((s, r) => s + (r.amount_cents ?? 0), 0),
    paid: rows.filter((r) => r.status === "paid").reduce((s, r) => s + (r.amount_cents ?? 0), 0),
    unpaid: rows.filter((r) => r.status === "owed").length,
  })).sort((a, b) => b.owed - a.owed || a.person.localeCompare(b.person));
}

export const samePerson = (rows: readonly { person_name: string }[]): boolean => new Set(rows.map((r) => r.person_name.trim().toLowerCase())).size === 1;

/** Does paying also write a line in the ledger? The cash box always does; one check pays one person. */
export function paysIntoLedger(method: PaidWith, onePerson: boolean, asked: boolean): boolean {
  return method === "cash_box" || (asked && (method !== "check" || onePerson));
}

/** A request before it is sent: the cents, or the sentence that says what is missing. */
export function reimbursementProblem(f: { amount: string; reason: string }): string | null {
  const cents = typedCents(f.amount);
  if (!cents || cents <= 0) return "Enter the amount you paid.";
  if (!f.reason.trim()) return "Say what it was for.";
  return null;
}

export const LEDGER_LABEL: Record<PaidWith, string> = {
  check: "Write the check into the ledger",
  cash_box: "Take it out of the Cash Box in the ledger",
  bank_cash: "Add the withdrawal to the ledger",
};
export const LEDGER_HINT: Record<PaidWith, string> = {
  check: "Adds the check to the ledger as uncashed, so Available stays right until it clears",
  cash_box: "Always added: the cash box has no statement, so this withdrawal on the Cash Box account (made if there isn't one) is its record",
  bank_cash: "Off by default: the statement's withdrawal line is the record. Tick it only if exactly this amount was withdrawn (an ATM usually gives $20s): then it's added to checking now and the statement's line of the same amount is matched to it, not added twice",
};
