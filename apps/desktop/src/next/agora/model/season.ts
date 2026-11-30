import type { BudgetRow, Subteam } from "../../../modules/purchasing/lib/api";
import type { Txn } from "../../../modules/purchasing/finance/ledger";
import { dashboard } from "../../../modules/purchasing/finance/compute";
import type { FinanceData } from "../../../modules/purchasing/finance/useFinance";
import type { Point } from "../parts/charts";

/** Deposits this season by category, biggest first. The smallest are put together. */
export function incomeBy(txns: readonly Txn[], from: string | null, to: string, max = 6): { name: string; cents: number }[] {
  const m = new Map<string, number>();
  for (const t of txns) if (t.kind === "deposit" && t.status === "posted" && t.date <= to && (!from || t.date >= from) && t.amount_cents > 0) m.set(t.category, (m.get(t.category) ?? 0) + t.amount_cents);
  const xs = [...m].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents);
  if (xs.length <= max) return xs;
  const rest = xs.slice(max - 1);
  return [...xs.slice(0, max - 1), { name: `${rest.length} more`, cents: rest.reduce((s, x) => s + x.cents, 0) }];
}

export interface FlowNode { key: string; y: number; h: number; hy: number; cents: number }
export interface FlowLayout {
  left: (FlowNode & { name: string; ghost: boolean })[];
  hub: { x: number; y: number; h: number; cents: number };
  right: (FlowNode & { slot: number; line: BudgetRow | null })[];
  k: number; lx: number; rx: number;
}

/**
 * Money in on the left, budget lines on the right, one scale through the middle.
 * When more is budgeted than has come in, the rest of the left is a ghost; when
 * less is, the rest of the right is. `labels` is the room the budgets' names take.
 */
export function flowLayout(W: number, H: number, income: readonly { name: string; cents: number }[], lines: readonly BudgetRow[], labels = 182): FlowLayout | null {
  const inn = income.reduce((s, x) => s + x.cents, 0);
  const given = lines.reduce((s, b) => s + Math.max(0, b.budget_cents), 0);
  const total = Math.max(inn, given);
  if (total <= 0 || W < 420 || H < 160) return null;
  const budgets = lines.filter((b) => b.budget_cents > 0).sort((a, b) => b.budget_cents - a.budget_cents);
  const rightRaw: { key: string; cents: number; line: BudgetRow | null }[] = budgets.map((b) => ({ key: b.budget_line_id ?? b.name, cents: b.budget_cents, line: b }));
  if (inn > given) rightRaw.push({ key: "free", cents: inn - given, line: null });
  const leftRaw = [...income.map((x) => ({ name: x.name, cents: x.cents, ghost: false })), ...(given > inn ? [{ name: "Not in yet", cents: given - inn, ghost: true }] : [])];
  const minR = Math.max(16, Math.min(26, ((H - 26) / Math.max(1, rightRaw.length)) * 0.74));
  let lo = 0, hi = H / total;
  for (let i = 0; i < 40; i++) {
    const k = (lo + hi) / 2;
    const r = rightRaw.reduce((s, x) => s + Math.max(minR, x.cents * k), 0) + rightRaw.length * 3;
    const l = leftRaw.reduce((s, x) => s + Math.max(26, x.cents * k), 0);
    if (r > H - 20 || l > H - 20 || total * k > H - 52) hi = k; else lo = k;
  }
  const k = lo;
  const hubH = total * k;
  const hx = W * 0.37, hy = Math.max(44, (H - hubH) / 2);
  const lx = Math.min(176, W * 0.2), rx = W - Math.min(54 + labels, W * 0.48);
  // left
  const lSlots = leftRaw.map((x) => Math.max(26, x.cents * k));
  const lGap = Math.min(22, Math.max(2, (H - 20 - lSlots.reduce((s, x) => s + x, 0)) / Math.max(1, leftRaw.length)));
  let y = (H - lSlots.reduce((s, x) => s + x, 0) - lGap * (leftRaw.length - 1)) / 2, at = hy;
  const left = leftRaw.map((x, i) => { const h = x.cents * k; const n = { key: x.name, name: x.name, ghost: x.ghost, cents: x.cents, h, y: y + (lSlots[i]! - h) / 2, hy: at }; y += lSlots[i]! + lGap; at += h; return n; });
  // right
  const rSlots = rightRaw.map((x) => Math.max(minR, x.cents * k));
  const rGap = (H - 20 - rSlots.reduce((s, x) => s + x, 0)) / Math.max(1, rightRaw.length - 1 || 1);
  const gap = Math.max(1, Math.min(26, rGap));
  y = (H - rSlots.reduce((s, x) => s + x, 0) - gap * (rightRaw.length - 1)) / 2;
  at = hy;
  const right = rightRaw.map((x, i) => { const h = x.cents * k; const n = { key: x.key, line: x.line, cents: x.cents, h, slot: rSlots[i]!, y: y + (rSlots[i]! - h) / 2, hy: at }; y += rSlots[i]! + gap; at += h; return n; });
  return { left, hub: { x: hx, y: hy, h: hubH, cents: inn }, right, k, lx, rx };
}

export const ribbon = (x0: number, y0: number, h0: number, x1: number, y1: number, h1: number): string => {
  const c = (x0 + x1) / 2;
  const n = (v: number) => v.toFixed(1);
  return `M${n(x0)} ${n(y0)}C${n(c)} ${n(y0)} ${n(c)} ${n(y1)} ${n(x1)} ${n(y1)}V${n(y1 + h1)}C${n(c)} ${n(y1 + h1)} ${n(c)} ${n(y0 + h0)} ${n(x0)} ${n(y0 + h0)}Z`;
};

/** What was free to spend at the end of each week, only where the books can tell. */
export function freeSeries(fin: FinanceData, from: string, to: string): Point[] {
  const out: Point[] = [];
  const end = new Date(`${to}T12:00:00`);
  for (let d = new Date(`${from}T12:00:00`), i = 0; d <= end && i < 80; d.setDate(d.getDate() + 7), i++) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const v = dashboard(fin, iso).funds.total_cents;
    if (v !== null) out.push([iso, v]);
  }
  const last = dashboard(fin, to).funds.total_cents;
  if (last !== null && out.at(-1)?.[0] !== to) out.push([to, last]);
  return out;
}

export const teamOfLine = (b: BudgetRow, subteams: readonly Subteam[]): Subteam | undefined => subteams.find((s) => s.id === b.subteam_ids[0]);
