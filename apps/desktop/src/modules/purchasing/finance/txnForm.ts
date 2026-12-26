// Editing a ledger line: what the form holds, which fields changed, and the
// sign its amount keeps. Pure, used by both looks.

import type { SupabaseClient } from "@helios/auth";
import { deleteTxn, insertTxn, setAllocations, type TxnFields } from "./api";
import { centsToInput, typedCents } from "../lib/money";
import type { Txn, TxnAllocation, TxnKind } from "./ledger";
import { isSpend } from "./ledger";

export const formOfTxn = (x: Txn) => ({
  date: x.date, amount: centsToInput(Math.abs(x.amount_cents)), kind: x.kind, account_id: x.account_id, description: x.description,
  vendor: x.vendor ?? "", category: x.category, reference: x.reference ?? "", cleared_date: x.cleared_date ?? "", status: x.status,
  notes: x.notes, needs_review: x.needs_review, review_note: x.review_note,
});
export type TxnForm = ReturnType<typeof formOfTxn>;

export const splitOfTxn = (x: Txn): TxnAllocation[] => x.txn_allocations.map((a) => ({ project_id: a.project_id, subteam_id: a.subteam_id, amount_cents: a.amount_cents }));

export const needsAttention = (t: Txn) => t.needs_review || t.category === "Needs category" || (isSpend(t) && t.status === "posted" && !t.txn_allocations.length);

function signed(kind: TxnKind, cents: number) {
  return kind === "transfer" ? cents : kind === "deposit" || kind === "credit" ? Math.abs(cents) : -Math.abs(cents);
}

/** The fields that changed since `base`, ready for updateTxn. Throws when the amount is not one. */
export function changedTxnFields(t: Txn, base: TxnForm, form: TxnForm): TxnFields {
  const cents = typedCents(form.amount);
  if (cents === null) throw new Error("Amount not understood.");
  // Keep the line's sign unless its type changed: a fee reversal or a
  // returned charge is positive and must stay that way on an unrelated edit.
  const amount = form.kind === t.kind && t.amount_cents !== 0
    ? Math.sign(t.amount_cents) * Math.abs(cents)
    : signed(form.kind, form.kind === "transfer" && t.amount_cents < 0 ? -Math.abs(cents) : cents);
  const all: TxnFields = {
    date: form.date, amount_cents: amount,
    kind: form.kind, account_id: Number(form.account_id), description: form.description, vendor: form.vendor || null,
    category: form.category, reference: form.reference || null, cleared_date: form.cleared_date || null, status: form.status,
    notes: form.notes, needs_review: form.needs_review, review_note: form.review_note,
  };
  const changed = (k: keyof TxnForm) => String(form[k]) !== String(base[k]);
  const fields: TxnFields = {};
  if (changed("amount") || changed("kind")) { fields.amount_cents = all.amount_cents; fields.kind = all.kind; }
  for (const k of ["date", "account_id", "description", "vendor", "category", "reference", "cleared_date", "status", "notes", "needs_review", "review_note"] as const) {
    if (changed(k)) Object.assign(fields, { [k]: all[k] });
  }
  // The bank's own date was the same day: it goes along, or the balance stays on the old one.
  if (changed("date") && t.post_date === base.date) fields.post_date = all.date;
  return fields;
}

export interface NewTxnForm {
  kind: TxnKind; account_id: number; date: string; amount: string; description: string; vendor: string; category: string;
  reference: string; cleared_date: string; project_id: string; subteam_id: string;
}
/** Add a hand-entered line with its split, or neither. */
export async function addTxn(client: SupabaseClient, form: NewTxnForm): Promise<number> {
  const cents = typedCents(form.amount);
  if (!cents) throw new Error("Enter the amount.");
  const abs = Math.abs(cents);
  const id = await insertTxn(client, {
    account_id: Number(form.account_id), kind: form.kind, date: form.date,
    post_date: form.kind === "check" ? null : form.date,
    cleared_date: form.cleared_date || (form.kind === "check" ? null : form.date),
    amount_cents: form.kind === "deposit" || form.kind === "credit" ? abs : -abs,
    description: form.description, vendor: form.vendor || null, category: form.category, reference: form.reference || null, status: "posted",
  });
  if (form.subteam_id) {
    // all or nothing: a line without its split would be added again on the next try
    try { await setAllocations(client, id, [{ project_id: form.project_id || null, subteam_id: form.subteam_id, amount_cents: abs }]); }
    catch (e) { await deleteTxn(client, id).catch(() => {}); throw e; }
  }
  return id;
}

/** What a split must be before it can be saved, or null. */
export function splitProblem(split: readonly TxnAllocation[], abs: number): string | null {
  if (split.some((a) => a.amount_cents <= 0)) return "Give every share an amount, or remove it";
  if (split.some((a) => !a.subteam_id)) return "Pick a subteam for each share";
  if (split.length > 0 && split.reduce((s, a) => s + a.amount_cents, 0) !== abs) return "The shares do not add up yet";
  return null;
}

export interface LedgerFilters { account: string; car: string; /** Any of these; none is all of them. */ subteams: readonly string[]; category: string; start: string; end: string; attention: boolean; q: string }
export const NO_LEDGER_FILTERS: LedgerFilters = { account: "", car: "", subteams: [], category: "", start: "", end: "", attention: false, q: "" };

/** The lines a filter shows, newest first. */
export function filterLedger(txns: readonly Txn[], f: LedgerFilters): Txn[] {
  const q = f.q.trim().toLowerCase();
  return txns.filter((t) =>
    (!f.account || String(t.account_id) === f.account)
    && (!f.car || (f.car === "unassigned" ? !t.txn_allocations.length : t.txn_allocations.some((a) => (a.project_id ?? "team") === f.car)))
    && (!f.subteams.length || t.txn_allocations.some((a) => !!a.subteam_id && f.subteams.includes(a.subteam_id)))
    && (!f.category || t.category === f.category)
    && (!f.start || t.date >= f.start) && (!f.end || t.date <= f.end)
    && (!f.attention || needsAttention(t))
    && (!q || `${t.description} ${t.vendor ?? ""} ${t.notes} ${t.reference ?? ""}`.toLowerCase().includes(q)),
  ).sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

/** The ledger as CSV rows, oldest first. */
export function ledgerRows(rows: readonly Txn[], accountName: (id: number) => string, running: ReadonlyMap<number, number>, where: (p: string | null, s: string | null) => string): Record<string, unknown>[] {
  return [...rows].reverse().map((t) => ({
    id: t.id, date: t.date, account: accountName(t.account_id), kind: t.kind, status: t.status,
    description: t.description, vendor: t.vendor ?? "", category: t.category, reference: t.reference ?? "",
    amount: (t.amount_cents / 100).toFixed(2), running_balance: ((running.get(t.id) ?? 0) / 100).toFixed(2),
    split: t.txn_allocations.map((a) => `${where(a.project_id, a.subteam_id)} ${(a.amount_cents / 100).toFixed(2)}`).join("; "),
    cleared: t.cleared_date ?? "", needs_review: t.needs_review ? "yes" : "", notes: t.notes,
  }));
}
