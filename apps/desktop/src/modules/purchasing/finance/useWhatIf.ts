import { useEffect, useMemo, useState } from "react";
import { dashboard } from "./compute";
import { remaining } from "../lib/queue";
import { today } from "../lib/dates";
import { runWhatIf, type PaidFrom, type WhatIfLine, type WhatIfStart } from "./whatif";
import { accountLabel, type FinanceProps } from "./views/shared";

// Scenarios are a scratchpad: kept in this computer's browser storage, never
// in the books, so trying ideas can't change anything.
const KEY = "helios:agora:whatif";
interface Saved { lines: WhatIfLine[]; cushion: number }
function load(): Saved {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "") as Saved; if (Array.isArray(s.lines)) return s; } catch { /* nothing saved */ }
  return { lines: [], cushion: 0 };
}
export const blankWhatIf = (): WhatIfLine => ({ id: Math.random().toString(36).slice(2), label: "", cents: 0, direction: "out", paidFrom: "checking", budgetLine: null, on: true });

/** The scratch list of possible expenses, and what each does to the money. */
export function useWhatIf({ fin, pur }: Pick<FinanceProps, "fin" | "pur">) {
  const [saved, setSaved] = useState<Saved>(load);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private mode */ } }, [saved]);
  const { lines, cushion } = saved;
  const setLines = (f: (ls: WhatIfLine[]) => WhatIfLine[]) => setSaved((s) => ({ ...s, lines: f(s.lines) }));
  const patch = (id: string, p: Partial<WhatIfLine>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));

  const asOf = today();
  const d = useMemo(() => dashboard(fin, asOf), [fin, asOf]);
  const start: WhatIfStart = useMemo(() => ({
    available: d.summary?.available_cents ?? null,
    cards: Object.fromEntries(d.cards.filter((c) => c.account.active && c.account.credit_limit_cents).map((c) => [c.account.id, { name: accountLabel(c.account), remaining: c.headroom.remaining_cents }])),
    accounts: Object.fromEntries(fin.accounts.filter((a) => a.active && a.kind !== "checking" && a.kind !== "credit_card")
      .map((a) => [a.id, { name: a.name, balance: d.funds.others.find((o) => o.account.id === a.id)?.balance_cents ?? null }])),
    budgets: Object.fromEntries(pur.budgets.filter((b) => b.budget_line_id).map((b) => [b.budget_line_id!, { name: `${b.project_code} ${b.name}`, remaining: remaining(b) }])),
  }), [d, fin, pur.budgets, asOf]);
  const steps = useMemo(() => runWhatIf(start, lines, cushion), [start, lines, cushion]);
  const stepOf = (id: string) => steps.find((s) => s.line.id === id);
  const last = [...steps].reverse().find((s) => !s.account);
  // every account together, as the Overview's Available to spend: each ticked line moves it by its amount
  const totalNow = d.funds.total_cents;
  const totalAfter = totalNow === null ? null : totalNow + steps.reduce((t, s) => t + (s.line.direction === "out" ? -1 : 1) * s.line.cents, 0);
  const sources: [PaidFrom, string][] = [
    ["checking", `${d.checking?.name ?? "Checking"} (cash or check)`],
    ...Object.entries(start.cards).map(([id, c]) => [`card:${id}`, c.name] as [PaidFrom, string]),
    ...Object.entries(start.accounts).map(([id, a]) => [`account:${id}`, a.name] as [PaidFrom, string]),
  ];
  function move(id: string, by: number) {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.id === id), j = i + by;
      if (j < 0 || j >= ls.length) return ls;
      const out = [...ls]; [out[i], out[j]] = [out[j]!, out[i]!]; return out;
    });
  }

  const setCushion = (c: number) => setSaved((s) => ({ ...s, cushion: Math.abs(c) }));
  return { lines, cushion, setCushion, setLines, patch, move, d, start, steps, stepOf, last, totalNow, totalAfter, sources };
}
