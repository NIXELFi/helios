import { useEffect, useMemo, useRef, useState } from "react";
import { IconDownload, IconPlus, IconSelector } from "@tabler/icons-react";
import { Button, Command, DataList, DateField, Empty, Icon, NO_SELECTION, SubteamGlyph, ToolButton, coldSelection, dateText, handSelection, moneyText, only, openMenu, openPopover, plural, type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../../kit";
import { ModuleBar, useFocusOnShow, useModuleKeys } from "../../shell";
import { saveCsv, toCsv } from "../../../modules/purchasing/finance/api";
import { allEvidence } from "../../../modules/purchasing/finance/compute";
import { anchoredRunning, isSpend, type Txn } from "../../../modules/purchasing/finance/ledger";
import { NO_LEDGER_FILTERS, filterLedger, ledgerRows, needsAttention, type LedgerFilters } from "../../../modules/purchasing/finance/txnForm";
import { whereLabel } from "../../../modules/purchasing/finance/views/shared";
import { accountName } from "../model/accounts";
import { today } from "../../../modules/purchasing/lib/dates";
import type { PageProps } from "../View";
import { filtersOfView } from "../place";
import { errText, say, useSaving } from "../act";
import { lineDraft, useDrafts } from "../drafts";
import { Frame } from "../parts/Frame";
import { NotSaved, Tile, Two } from "../parts/bits";
import { StepLine, StripHead, WeekBars, byWeek, type Point } from "../parts/charts";
import { signedMoney, txnIcon } from "../model/words";
import { NewLine, TxnPane, kindName } from "./TxnPane";

const weekOf = (d: string) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

/** Every statement line and hand entered one, by week, with the balance under it. */
export function LedgerPage({ a, place, go, cold, stale, shown, setShown }: PageProps) {
  const listRef = useRef<DataListHandle>(null);
  const saving = useSaving();
  const drafts = useDrafts();
  const [f, setF] = useState<LedgerFilters>(() => filtersOfView(place.view) ?? NO_LEDGER_FILTERS);
  const [adding, setAdding] = useState(false);
  const set = (p: Partial<LedgerFilters>) => setF((x) => ({ ...x, ...p }));
  // Sent from a budget line or a balance: its lines.
  useEffect(() => { const to = filtersOfView(place.view); if (to) setF(to); }, [place.view]);
  const { fin, pur } = a;
  const running = useMemo(() => anchoredRunning(fin.txns, fin.accounts, fin.balances), [fin.txns, fin.accounts, fin.balances]);
  const evidence = useMemo(() => allEvidence(fin, pur.items, whereLabel(pur)), [fin, pur]);
  const papers = useMemo(() => { const m = new Map<number, number>(); for (const e of evidence) if (e.txn_id !== null) m.set(e.txn_id, (m.get(e.txn_id) ?? 0) + 1); return m; }, [evidence]);
  const rows = useMemo(() => filterLedger(fin.txns, f), [fin.txns, f]);
  const groups = useMemo<ListGroup<Txn>[]>(() => {
    const by = new Map<string, Txn[]>();
    for (const t of rows) { const w = weekOf(t.date); by.set(w, [...(by.get(w) ?? []), t]); }
    const now = weekOf(today());
    return [...by].sort((x, y) => (x[0] < y[0] ? 1 : -1)).map(([w, items]) => {
      const s = items.filter((t) => t.kind !== "transfer").reduce((n, t) => n + t.amount_cents, 0);
      return { id: w, title: w === now ? "This week" : `Week of ${dateText(w, { column: true }).replace(/^(Monday)$/, "Monday")}`, items, command: <span className="nx-q nx-num nx-ag-w4">{signedMoney(s)}</span> };
    });
  }, [rows]);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  const lastSel = useRef(place.sel);
  useEffect(() => {
    if (place.sel === lastSel.current) return;
    lastSel.current = place.sel;
    if (!place.sel || only(sel) === place.sel) return;
    if (!rows.some((t) => String(t.id) === place.sel)) setF(NO_LEDGER_FILTERS);
    setSelRaw(handSelection(place.sel));
    setAdding(false);
    requestAnimationFrame(() => requestAnimationFrame(() => listRef.current?.reveal(place.sel!, "center")));
  }, [place.sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (place.sel) listRef.current?.reveal(place.sel, "center"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!adding && sel.ids.size === 0 && rows[0]) setSelRaw(coldSelection(String(rows[0].id))); }, [rows.length, adding]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const pick = (s: Selection) => { setSelRaw(s); setAdding(false); lastSel.current = only(s) ?? undefined; go({ at: "ledger", sel: only(s) ?? undefined }, { replace: true }); };
  const t = fin.txns.find((x) => String(x.id) === only(sel)) ?? null;
  useModuleKeys({ "Mod+N": () => setAdding(true) });
  const why = a.off ?? (a.can.editBooks ? null : "You can look at the books, not change them");

  const columns = useMemo<Column<Txn>[]>(() => [
    { id: "t", head: "", width: 40, cell: (x) => { const code = x.txn_allocations.length === 1 ? pur.subteams.find((s) => s.id === x.txn_allocations[0]!.subteam_id)?.code : undefined; return x.kind === "transfer" || !code ? <Tile icon={txnIcon(x)} /> : <Tile code={code} />; } },
    { id: "what", head: "What", width: "flex", min: 150, cell: (x) => <Two a={x.vendor || x.description || "No description"} b={drafts.has(lineDraft(x.id)) ? <NotSaved /> : [dateText(x.date), x.kind === "check" ? `check ${x.reference ?? ""}${x.cleared_date ? "" : ", not cashed"}`.trim() : x.kind !== "charge" ? kindName(x.kind).toLowerCase() : x.vendor && x.description !== x.vendor ? x.description : null, x.status === "expected" ? "expected" : null].filter(Boolean).join(", ")} /> },
    { id: "sub", head: "Subteam", width: 148, winWidth: 162, hideBelow: 560, cell: (x) => (x.txn_allocations.length > 1 ? <span className="nx-ag-sub">{x.txn_allocations.slice(0, 4).map((y, k) => <SubteamGlyph key={k} code={pur.subteams.find((s) => s.id === y.subteam_id)?.code} />)}<span className="nx-q">{plural(x.txn_allocations.length, "share")}</span></span> : x.txn_allocations[0] ? <span className="nx-cut">{pur.subteams.find((s) => s.id === x.txn_allocations[0]!.subteam_id)?.name}</span> : isSpend(x) && x.status === "posted" ? <span className="nx-b5">None yet</span> : null) },
    { id: "cat", head: "Category", width: 124, hideBelow: 780, cell: (x) => <span className={`nx-cut ${x.category === "Needs category" ? "nx-b5" : "nx-q"}`}>{x.category}</span> },
    { id: "acc", head: "Account", width: 120, hideBelow: 990, cell: (x) => <span className="nx-q nx-cut">{fin.accounts.find((y) => y.id === x.account_id)?.name}</span> },
    { id: "doc", head: "", headTip: "Papers and parts attached", width: 20, hideBelow: 640, align: "end", cell: (x) => <span className="nx-q nx-s12" data-tip={papers.get(x.id) ? plural(papers.get(x.id)!, "paper or part", "papers or parts") : undefined}>{papers.get(x.id) ?? ""}</span> },
    { id: "amt", head: "Amount", width: 104, winWidth: 114, align: "end", cell: (x) => (saving.has(`t:${x.id}`) ? <span className="nx-q">Saving</span> : <span className={`nx-num ${x.amount_cents > 0 && x.kind !== "transfer" ? "nx-okc" : ""}`}>{needsAttention(x) && <i className="nx-ag-dot" data-tip={x.needs_review ? `Flagged: ${x.review_note || "no reason"}` : "Needs a category or a subteam"} />}{signedMoney(x.amount_cents)}</span>) },
    { id: "bal", head: "Balance", headTip: "Its account after this line", width: 104, winWidth: 114, align: "end", hideBelow: 700, cell: (x) => <span className="nx-q nx-num">{moneyText(running.get(x.id))}</span> },
  ], [pur.subteams, fin.accounts, papers, running, saving, drafts]);

  const spend = rows.filter((x) => isSpend(x) || x.kind === "credit").reduce((s, x) => s - x.amount_cents, 0);
  const income = rows.filter((x) => x.kind === "deposit").reduce((s, x) => s + x.amount_cents, 0);
  const on = JSON.stringify({ ...f, q: "" }) !== JSON.stringify({ ...NO_LEDGER_FILTERS, q: "" });
  const head = (label: string, live: boolean, items: () => MenuItem[]) => <button type="button" className={`nx-cmd nx-ag-fc${live ? " nx-on" : ""}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, items(), { label })}>{label}<Icon as={IconSelector} size={12} /></button>;
  const opt = (k: "account" | "car" | "category", any: string, xs: [string, string][]): MenuItem[] => [{ label: any, checked: !f[k], run: () => set({ [k]: "" }) }, "-", ...xs.map(([v, l]): MenuItem => ({ label: l, checked: f[k] === v, run: () => set({ [k]: v }) }))];
  const exportCsv = async () => {
    const csv = toCsv(ledgerRows(rows, (id) => fin.accounts.find((x) => x.id === id)?.name ?? "", running, whereLabel(pur)));
    try { if (await saveCsv(`sdm-ledger-${today()}.csv`, csv)) say(`Saved ${plural(rows.length, "line")}.`); } catch (e) { say(`The file could not be saved. ${errText(e)}`, "error"); }
  };
  const dates = f.start || f.end ? `${f.start ? dateText(f.start) : "Start"} to ${f.end ? dateText(f.end) : "now"}` : "Any date";

  const one = f.account ? fin.accounts.find((x) => String(x.id) === f.account) : null;
  const first = fin.txns.reduce<string | null>((m, x) => (!m || x.date < m ? x.date : m), null) ?? today();
  const from = useMemo(() => { const d = new Date(); d.setDate(d.getDate() - 365); const y = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; return first > y ? first : y; }, [first]);
  const pts = useMemo<Point[]>(() => (one ? [...fin.txns].filter((x) => x.account_id === one.id && x.date >= from).sort((x, y) => (x.date === y.date ? x.id - y.id : x.date < y.date ? -1 : 1)).map((x): Point => [x.date, running.get(x.id) ?? 0]) : []), [one, fin.txns, running, from]);
  const weeks = useMemo(() => byWeek(rows.filter((x) => x.kind !== "transfer"), from, today()), [rows, from]);

  return (
    <>
      <ModuleBar title="Ledger" sub={stale ?? `${plural(rows.length, "line")}, ${moneyText(spend)} out, ${moneyText(income)} in`}
        commands={<><Button icon={IconPlus} testId="line-new" why={why} onClick={() => setAdding(true)}>New line...</Button><ToolButton icon={IconDownload} label="Save as CSV" why={rows.length ? null : "No lines to save"} onClick={() => void exportCsv()} /></>}
        filter={{ value: f.q, onChange: (q) => set({ q }), placeholder: "Filter lines", onLeave: () => listRef.current?.focus() }} inspector={{ shown: shown || adding, onChange: setShown }} />
      <Frame
        shown={shown || adding} stripId="chart" stripHeight={152}
        list={
          <div className="nx-ag-col">
            <div className="nx-ag-fb">
              {head(one ? accountName(one) : "All accounts", !!f.account, () => opt("account", "All accounts", fin.accounts.map((x) => [String(x.id), accountName(x)])))}
              {head(f.car === "team" ? "Whole team" : f.car === "unassigned" ? "No subteam yet" : pur.projects.find((p) => p.id === f.car)?.car_code ?? "Both cars", !!f.car, () => opt("car", "Both cars", [...pur.projects.map((p): [string, string] => [p.id, p.car_code]), ["team", "Whole team"], ["unassigned", "No subteam yet"]]))}
              {head(f.subteams.length > 1 ? plural(f.subteams.length, "subteam") : pur.subteams.find((s) => s.id === f.subteams[0])?.name ?? "All subteams", !!f.subteams.length, () => [{ label: "All subteams", checked: !f.subteams.length, run: () => set({ subteams: [] }) }, "-", ...pur.subteams.map((s): MenuItem => ({ label: s.name, checked: f.subteams.includes(s.id), run: () => set({ subteams: [s.id] }) }))])}
              {head(f.category || "All categories", !!f.category, () => opt("category", "All categories", fin.categories.map((c) => [c.name, c.name])))}
              <button type="button" className={`nx-cmd nx-ag-fc${f.start || f.end ? " nx-on" : ""}`} aria-haspopup="true" onClick={(e) => openPopover(e.currentTarget, () => <DatesPop start={f.start} end={f.end} onChange={(start, end) => set({ start, end })} />, { label: "Dates", width: 300, align: "start" })}>{dates}<Icon as={IconSelector} size={12} /></button>
              {head(f.attention ? "Needs something" : "Everything", f.attention, () => [{ label: "Everything", checked: !f.attention, run: () => set({ attention: false }) }, { label: "Needs something", checked: f.attention, run: () => set({ attention: true }) }])}
              {on && <Command onClick={() => setF({ ...NO_LEDGER_FILTERS, q: f.q })}>Show all</Command>}
            </div>
            <div className="nx-ag-listwrap">
              <DataList ref={listRef} help="agora.line" onOpen={() => setShown(true)} label="Ledger" groups={groups} getId={(x) => String(x.id)} getLabel={(x) => x.vendor || x.description} describe={(x) => `${dateText(x.date)}, ${signedMoney(x.amount_cents)}, ${x.category}`} columns={columns} rowHeight={44} multi={false} pad={4} selection={adding ? NO_SELECTION : sel} onSelect={pick}
                menu={(x) => [{ label: "Show this week only", run: () => set({ start: weekOf(x.date), end: new Date(Date.parse(`${weekOf(x.date)}T12:00:00`) + 6 * 864e5).toISOString().slice(0, 10) }) }, !!x.vendor && { label: `Show ${x.vendor} only`, run: () => set({ q: x.vendor! }) }, { label: "Show its account only", run: () => set({ account: String(x.account_id) }) }]}
                empty={fin.txns.length ? <Empty action={<Button onClick={() => setF(NO_LEDGER_FILTERS)}>Show all</Button>}>No line matches.</Empty> : <Empty action={<Button onClick={() => go({ at: "files" })}>Bring in files...</Button>}>The ledger is empty.</Empty>} />
            </div>
          </div>
        }
        insp={adding ? <NewLine a={a} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); setSelRaw(handSelection(String(id))); go({ at: "ledger", sel: String(id) }, { replace: true }); }} />
          : t ? <TxnPane key={t.id} a={a} t={t} evidence={evidence} hand={sel.hand} onGone={() => pick(NO_SELECTION)} go={{ part: (id) => go({ at: "all", sel: id }) }} />
          : undefined}
        strip={fin.txns.length ? (
          <div className="nx-ag-chart">
            <StripHead title={one ? one.name : "In and out, by week"} note={t ? (one ? `After ${t.vendor || t.description}, ${moneyText(running.get(t.id))}` : `${t.vendor || t.description}, ${dateText(t.date)}`) : on ? "Of the lines shown" : undefined} />
            {one ? <StepLine t0={from} t1={today()} pts={pts} today={today()} zero={one.kind !== "credit_card"} mark={t && t.account_id === one.id && t.date >= from ? [t.date, running.get(t.id) ?? 0] : null} />
              : <WeekBars weeks={weeks} sel={t ? weekOf(t.date) : null} onPick={(w) => { const x = rows.find((y) => weekOf(y.date) === w.start); if (x) { pick(handSelection(String(x.id))); listRef.current?.reveal(String(x.id), "center"); } }} />}
          </div>
        ) : undefined}
      />
    </>
  );
}

export function DatesPop({ start, end, onChange }: { start: string; end: string; onChange: (start: string, end: string) => void }) {
  const [s, setS] = useState(start);
  const [e, setE] = useState(end);
  return (
    <div className="nx-ag-fields nx-ag-dates">
      <label className="nx-ag-inl2"><span className="nx-q">From</span><DateField value={s || null} onCommit={(v) => { setS(v ?? ""); onChange(v ?? "", e); }} label="From" /></label>
      <label className="nx-ag-inl2"><span className="nx-q">To</span><DateField value={e || null} onCommit={(v) => { setE(v ?? ""); onChange(s, v ?? ""); }} label="To" /></label>
      <Command onClick={() => { setS(""); setE(""); onChange("", ""); }}>Any date</Command>
    </div>
  );
}
