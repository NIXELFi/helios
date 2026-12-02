import { useEffect, useMemo, useRef, useState } from "react";
import { IconAlertTriangle, IconDownload, IconListCheck, IconSelector } from "@tabler/icons-react";
import { Button, Command, ConfirmDialog, DataList, Empty, Icon, Inspector, NO_SELECTION, Popup, Section, Stage, TextArea, TextField, ToolButton, coldSelection, cx, dateText, handSelection, moneyText, only, openMenu, plural, type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../../kit";
import { ModuleBar, useBusy, useFocusOnShow } from "../../shell";
import { RECEIPT_TYPES, attachDocument, linkEvidence, linkItem, reopenDiscrepancy, resolveDiscrepancy, saveCsv, setAllocations, toCsv, updateTxn, type TxnFields } from "../../../modules/purchasing/finance/api";
import { allEvidence, discrepancies, discrepancyRows } from "../../../modules/purchasing/finance/compute";
import { REQUEST_KINDS, type Discrepancy, type Evidence } from "../../../modules/purchasing/finance/discrepancies";
import { GAPS, GAP_LABEL, canWaiveAll, candidatesFor, gapCounts, looseEnds, waivableKeys, type Gap, type GapInfo, type LooseEnd } from "../../../modules/purchasing/finance/looseEnds";
import { whereLabel } from "../../../modules/purchasing/finance/views/shared";
import { accountName } from "../model/accounts";
import { today } from "../../../modules/purchasing/lib/dates";
import { subteamsOfCar } from "../../../modules/purchasing/lib/api";
import type { PageProps } from "../View";
import type { AgoraServices } from "../services";
import { act, errText, say, useSaving } from "../act";
import { Frame } from "../parts/Frame";
import { Slip, Tile, Two } from "../parts/bits";
import { BudgetPick } from "../parts/fields";
import { signedMoney, txnIcon } from "../model/words";
import { undoFine, undoLink, undoReopen, undoSplit, undoTxn } from "../undo";
import { EvidenceRow } from "./Evidence";
import { txnSlip } from "./TxnPane";

type Sort = "newest" | "oldest" | "biggest";
const SORT: Record<Sort, string> = { newest: "Newest first", oldest: "Oldest first", biggest: "Biggest first" };
const FIX: ReadonlySet<Gap> = new Set<Gap>(["category", "split"]);

/** Two lists that always agree: lines with something missing, and things that do not add up. */
export function LoosePage(p: PageProps) {
  const { a, place, go } = p;
  const evidence = useMemo(() => allEvidence(a.fin, a.pur.items, whereLabel(a.pur)), [a.fin, a.pur]);
  const resolved = useMemo(() => new Set(a.fin.resolutions.map((r) => r.key)), [a.fin.resolutions]);
  const ends = useMemo(() => looseEnds(a.fin.txns, evidence, resolved), [a.fin.txns, evidence, resolved]);
  const disc = useMemo(() => discrepancies(a.fin, evidence), [a.fin, evidence]);
  const views = { items: [{ id: "lines" as const, label: `Lines ${ends.length}`, icon: IconListCheck }, { id: "flags" as const, label: `Does not add up ${disc.open.length}`, icon: IconAlertTriangle }], value: place.view === "flags" ? ("flags" as const) : ("lines" as const), onChange: (v: "lines" | "flags") => go({ at: "loose", view: v }) };
  return place.view === "flags" ? <Flags {...p} disc={disc} evidence={evidence} views={views} /> : <Lines {...p} ends={ends} evidence={evidence} views={views} />;
}
type Views = { items: { id: "lines" | "flags"; label: string; icon: typeof IconListCheck }[]; value: "lines" | "flags"; onChange: (v: "lines" | "flags") => void };

function Lines({ a, place, go, cold, stale, shown, setShown, ends, evidence, views }: PageProps & { ends: LooseEnd[]; evidence: Evidence[]; views: Views }) {
  const listRef = useRef<DataListHandle>(null);
  const saving = useSaving();
  const [gap, setGap] = useState<Gap | "">("");
  const [account, setAccount] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [q, setQ] = useState("");
  const counts = gapCounts(ends);
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    const xs = ends.filter((e) => (!gap || e.gaps.some((g) => g.gap === gap)) && (!account || String(e.txn.account_id) === account) && (!n || `${e.txn.description} ${e.txn.vendor ?? ""} ${e.txn.notes} ${e.txn.reference ?? ""}`.toLowerCase().includes(n)));
    if (sort === "oldest") xs.reverse();
    if (sort === "biggest") xs.sort((x, y) => Math.abs(y.txn.amount_cents) - Math.abs(x.txn.amount_cents));
    return xs;
  }, [ends, gap, account, q, sort]);
  const groups = useMemo<ListGroup<LooseEnd>[]>(() => {
    const must = rows.filter((e) => e.gaps.some((g) => FIX.has(g.gap)));
    const rest = rows.filter((e) => !e.gaps.some((g) => FIX.has(g.gap)));
    return [{ id: "must", title: "Has to be fixed", items: must }, { id: "rest", title: "Papers missing", items: rest }].filter((g) => g.items.length);
  }, [rows]);
  const order = groups.flatMap((g) => g.items);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  useEffect(() => { if (sel.ids.size === 0 && order[0]) setSelRaw(coldSelection(String(order[0].txn.id))); }, [order.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  // A fixed line leaves the list: the next one is shown, and nothing is armed on it until it is picked.
  const last = useRef<number>(0);
  const cur = order.findIndex((e) => String(e.txn.id) === only(sel));
  if (cur >= 0) last.current = cur;
  useEffect(() => { if (only(sel) && cur < 0 && order.length) { const n = order[Math.min(last.current, order.length - 1)]!; setSelRaw(coldSelection(String(n.txn.id))); } }, [cur, order.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = order[cur] ?? null;
  const columns = useMemo<Column<LooseEnd>[]>(() => [
    { id: "t", head: "", width: 40, cell: (e) => { const code = e.txn.txn_allocations.length === 1 ? a.pur.subteams.find((s) => s.id === e.txn.txn_allocations[0]!.subteam_id)?.code : undefined; return code ? <Tile code={code} /> : <Tile icon={txnIcon(e.txn)} />; } },
    { id: "what", head: "What", width: "flex", min: 150, cell: (e) => <Two a={e.txn.vendor || e.txn.description || "No description"} b={[dateText(e.txn.date), a.fin.accounts.find((x) => x.id === e.txn.account_id)?.name].filter(Boolean).join(", ")} /> },
    { id: "gaps", head: "Missing", width: 300, winWidth: 320, hideBelow: 600, cell: (e) => <span className="nx-ag-gaps">{e.gaps.map((g) => <span key={g.gap} className={FIX.has(g.gap) ? "nx-b6" : "nx-q"}>{GAP_LABEL[g.gap]}</span>)}</span> },
    { id: "amt", head: "Amount", width: 104, winWidth: 114, align: "end", cell: (e) => (saving.has(`t:${e.txn.id}`) ? <span className="nx-q">Saving</span> : <span className="nx-num">{signedMoney(e.txn.amount_cents)}</span>) },
  ], [a.fin.accounts, a.pur.subteams, saving]);
  const head = (label: string, live: boolean, items: () => MenuItem[]) => <button type="button" className={`nx-cmd nx-ag-fc${live ? " nx-on" : ""}`} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, items(), { label })}>{label}<Icon as={IconSelector} size={12} /></button>;
  return (
    <>
      <ModuleBar title="Loose ends" sub={stale ?? (ends.length ? `${plural(rows.length, "line")}, ${moneyText(rows.reduce((s, e) => s + Math.abs(e.txn.amount_cents), 0))}` : "Every line is squared away")} views={views} filter={{ value: q, onChange: setQ, placeholder: "Filter lines", onLeave: () => listRef.current?.focus() }} inspector={{ shown, onChange: setShown }} />
      <Frame
        shown={shown}
        list={
          <div className="nx-ag-col">
            <div className="nx-ag-fb nx-ag-gapbar" role="group" aria-label="What is missing">
              <button type="button" className={cx("nx-ag-gapb", !gap && "nx-on")} aria-pressed={!gap} onClick={() => setGap("")}>Everything <span className="nx-q">{ends.length}</span></button>
              {GAPS.filter((g) => counts[g] > 0).map((g) => <button type="button" key={g} className={cx("nx-ag-gapb", gap === g && "nx-on")} aria-pressed={gap === g} onClick={() => setGap(gap === g ? "" : g)}>{GAP_LABEL[g]} <span className="nx-q">{counts[g]}</span></button>)}
              <span className="nx-ag-tweak">{head(a.fin.accounts.find((x) => String(x.id) === account)?.name ?? "All accounts", !!account, () => [{ label: "All accounts", checked: !account, run: () => setAccount("") }, "-", ...a.fin.accounts.map((x): MenuItem => ({ label: accountName(x), checked: String(x.id) === account, run: () => setAccount(String(x.id)) }))])}{head(SORT[sort], sort !== "newest", () => (Object.keys(SORT) as Sort[]).map((s): MenuItem => ({ label: SORT[s], checked: s === sort, run: () => setSort(s) })))}</span>
            </div>
            <div className="nx-ag-listwrap">
              <DataList ref={listRef} label="Loose ends" groups={groups} getId={(e) => String(e.txn.id)} getLabel={(e) => e.txn.vendor || e.txn.description} describe={(e) => `${e.gaps.map((g) => GAP_LABEL[g.gap]).join(", ")}, ${moneyText(Math.abs(e.txn.amount_cents))}`} columns={columns} rowHeight={44} multi={false} pad={4} selection={sel} onSelect={(s) => { setSelRaw(s); go({ ...place, sel: only(s) ?? undefined }, { replace: true }); }} onOpen={(e) => (shown ? go({ at: "ledger", sel: String(e.txn.id) }) : setShown(true))} menu={(e) => [{ label: "Open in the ledger", run: () => go({ at: "ledger", sel: String(e.txn.id) }) }]}
                empty={ends.length ? <Empty action={<Button onClick={() => { setGap(""); setAccount(""); setQ(""); }}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty>Every ledger line is squared away.</Empty>} />
            </div>
          </div>
        }
        insp={end ? <Fixes key={end.txn.id} a={a} end={end} evidence={evidence} hand={sel.hand} openTxn={() => go({ at: "ledger", sel: String(end.txn.id) })} openPart={(id) => go({ at: "all", sel: id })} /> : undefined}
      />
    </>
  );
}

/** Everything one line is missing, each with its own fix. */
function Fixes({ a, end, evidence, hand, openTxn, openPart }: { a: AgoraServices; end: LooseEnd; evidence: Evidence[]; hand: boolean; openTxn: () => void; openPart: (id: string) => void }) {
  const t = end.txn;
  const saving = useSaving();
  const key = `t:${t.id}`;
  const busy = saving.has(key);
  const why = a.off ?? (a.can.editBooks ? null : "You can look at the books, not change them") ?? (hand ? null : "Pick it in the list first");
  const abs = Math.abs(t.amount_cents);
  const [car, setCar] = useState<string | null>(t.txn_allocations[0]?.project_id ?? a.pur.projects[0]?.id ?? null);
  const [team, setTeam] = useState<string | null>(t.txn_allocations[0]?.subteam_id ?? null);
  const [reason, setReason] = useState("");
  const [check, setCheck] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useBusy(`agora:loose:${t.id}`, check.trim() ? "A reason is not saved" : null);
  const run = (fn: () => Promise<unknown>, done: string, undo?: () => void) => void act(key, fn, { done, undo: undo ? { label: "Undo", run: undo } : undefined });
  const write = (fields: TxnFields, done: string) => run(() => updateTxn(a.client, t.id, fields), done, () => void undoTxn(a, t, fields));
  const waive = (keys: string[], note: string) => run(async () => { for (const k of keys) await resolveDiscrepancy(a.client, k, note, a.me); }, "Marked as fine.", () => void undoFine(a, key, keys, note));
  const fine = (g: GapInfo, label: string) => <Button small busy={busy} why={why} onClick={() => waive(g.keys, reason.trim() || label)}>{label}</Button>;
  const attach = (e: Evidence) => run(() => (e.item_id ? linkItem(a.client, e.item_id, t.id) : linkEvidence(a.client, e.id, t.id)), "Attached.", () => void undoLink(a, key, e, t.id, null));
  const body = (g: GapInfo) => {
    switch (g.gap) {
      case "category": return <Popup label="Category" value={null} placeholder="Pick a category" width="100%" why={why} options={a.fin.categories.filter((c) => c.name !== "Needs category").map((c) => ({ id: c.name, label: c.name }))} onChange={(category) => write({ category }, `Category is ${category}.`)} />;
      case "split": return t.txn_allocations.length > 1
        ? <><p className="nx-q">Split {t.txn_allocations.length} ways already. Fix the amounts in the ledger.</p><Button small onClick={openTxn}>Open in the ledger</Button></>
        : <><BudgetPick pur={a.pur} car={car} team={team} teams={subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, car)} withTeamWide onCar={setCar} onTeam={setTeam} /><div className="nx-actions"><Button small busy={busy} why={why ?? (team ? null : "Pick the subteam")} onClick={() => { const to = [{ project_id: car, subteam_id: team!, amount_cents: abs }]; run(() => setAllocations(a.client, t.id, to), "Saved.", () => void undoSplit(a, t, to, t.allocation_basis || "manual")); }}>All {moneyText(abs)} to it</Button><Command onClick={openTxn}>Share it in the ledger</Command></div></>;
      case "receipt": return (
        <>
          {candidatesFor(t, evidence, (e) => e.kind === "invoice" || e.kind === "email").map((e) => <EvidenceRow key={e.id} e={e} label="Attach" why={why} onAct={() => attach(e)} />)}
          <input ref={file} type="file" hidden accept={RECEIPT_TYPES.join(",")} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run(() => attachDocument(a.client, t, f), `Attached ${f.name}.`); }} />
          <div className="nx-actions"><Button small busy={busy} why={why} onClick={() => file.current?.click()}>Attach a file...</Button>{fine(g, "No receipt needed")}</div>
        </>
      );
      case "part": {
        const xs = candidatesFor(t, evidence, (e) => REQUEST_KINDS.has(e.kind));
        return <>{xs.length ? xs.map((e) => <EvidenceRow key={e.id} e={e} label="Match" why={why} onOpen={e.item_id ? () => openPart(e.item_id!) : undefined} onAct={() => attach(e)} />) : <p className="nx-q">No unmatched part with this vendor or amount.</p>}<div className="nx-actions">{fine(g, "No part needed")}</div></>;
      }
      case "amount": return <div className="nx-actions">{fine(g, "The difference is fine")}</div>;
      case "review": return <div className="nx-actions"><Button small busy={busy} why={why} onClick={() => write({ needs_review: false }, "Flag taken off.")}>It is a team purchase</Button>{fine(g, "Checked, keep the note")}</div>;
      case "reason": return <div className="nx-ag-whyrow"><TextField value={check} onChange={setCheck} placeholder="What the check was for" /><Button busy={busy} why={why ?? (check.trim() ? null : "Say what it was for")} onClick={() => write({ notes: check.trim() }, "Saved.")}>Save</Button></div>;
    }
  };
  const anyFine = end.gaps.some((g) => g.keys.length > 0);
  return (
    <Inspector label={t.vendor || t.description}>
      <Stage className="nx-ag-stage" label="Line"><Slip d={txnSlip(t, a)} /></Stage>
      <div className="nx-ag-head"><h2 className="nx-h-obj nx-seltext">{t.vendor || t.description || "No description"}</h2><p className="nx-q">{signedMoney(t.amount_cents)}, {dateText(t.date)}.</p><div className="nx-actions"><Button onClick={openTxn}>Open in the ledger</Button>{canWaiveAll(end) && end.gaps.length > 1 && <Button busy={busy} why={why} onClick={() => waive(waivableKeys(end), reason.trim() || "Squared away as it is")}>All of it is fine</Button>}</div></div>
      <div className="nx-ag-body">
        {end.gaps.map((g) => <Section key={g.gap} title={GAP_LABEL[g.gap]} className="nx-ag-sec nx-ag-fix">{g.detail && <p className="nx-q">{g.detail[0]!.toUpperCase() + g.detail.slice(1)}.</p>}{body(g)}</Section>)}
        {anyFine && <Section title="Reason for what you mark as fine" className="nx-ag-sec"><TextArea value={reason} onChange={setReason} placeholder="Optional" label="Reason" rows={2} /></Section>}
      </div>
    </Inspector>
  );
}

function Flags({ a, place, go, cold, stale, shown, setShown, disc, evidence, views }: PageProps & { disc: ReturnType<typeof discrepancies>; evidence: Evidence[]; views: Views }) {
  const listRef = useRef<DataListHandle>(null);
  const [q, setQ] = useState("");
  const [showOld, setShowOld] = useState(false);
  type Row = { d: Discrepancy; note?: string; by?: string; at?: string };
  const n = q.trim().toLowerCase();
  const rows: Row[] = useMemo(() => [...disc.open.map((d) => ({ d })), ...disc.resolved].filter((r) => !n || `${r.d.message} ${r.d.kind}`.toLowerCase().includes(n)), [disc, n]);
  const groups = useMemo<ListGroup<Row>[]>(() => {
    const name = { high: "First", medium: "Then", low: "Small" } as const;
    const by = new Map<string, Row[]>();
    for (const r of rows.filter((x) => x.by === undefined && x.at === undefined)) by.set(`${r.d.severity}|${r.d.kind}`, [...(by.get(`${r.d.severity}|${r.d.kind}`) ?? []), r]);
    const out: ListGroup<Row>[] = [...by].map(([k, items]) => ({ id: k, title: items[0]!.d.kind, items, command: <span className="nx-q nx-ag-w4">{name[items[0]!.d.severity]}</span> }));
    const old = rows.filter((x) => x.at !== undefined);
    if (old.length) out.push({ id: "old", title: "Marked as fine", items: old, collapsed: !showOld && !n });
    return out;
  }, [rows, showOld, n]);
  const order = groups.flatMap((g) => g.items);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  useEffect(() => { if (sel.ids.size === 0 && order[0]) setSelRaw(coldSelection(order[0].d.key)); }, [order.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const r = order.find((x) => x.d.key === only(sel)) ?? null;
  const ev = useMemo(() => new Map(evidence.map((e) => [e.id, e])), [evidence]);
  const columns = useMemo<Column<Row>[]>(() => [
    { id: "t", head: "", width: 40, cell: (x) => { const t = a.fin.txns.find((y) => y.id === x.d.txn_ids[0]); return <Tile icon={t ? txnIcon(t) : IconAlertTriangle} />; } },
    { id: "m", head: "What", width: "flex", min: 200, cell: (x) => { const t = x.d.txn_ids.length === 1 ? a.fin.txns.find((y) => y.id === x.d.txn_ids[0]) : undefined; return t ? <Two a={t.vendor || t.description} b={`${dateText(t.date)}, ${says(x.d.message)}`} /> : <Two a={says(x.d.message)} b={x.d.txn_ids.length ? plural(x.d.txn_ids.length, "line") : x.d.evidence_ids.length ? plural(x.d.evidence_ids.length, "paper or part", "papers or parts") : undefined} />; } },
    { id: "a", head: "Amount", width: 104, winWidth: 112, align: "end", cell: (x) => <span className="nx-num">{moneyText(x.d.amount_cents)}</span> },
  ], [a.fin.txns]);
  const save = async () => { try { if (await saveCsv(`sdm-discrepancies-${today()}.csv`, toCsv(discrepancyRows(disc)))) say("Saved."); } catch (e) { say(`The file could not be saved. ${errText(e)}`, "error"); } };
  return (
    <>
      <ModuleBar title="Loose ends" sub={stale ?? (disc.open.length ? `${plural(disc.open.length, "thing")} to explain` : "Everything ties out")} views={views} commands={<ToolButton icon={IconDownload} label="Save as CSV" why={disc.open.length + disc.resolved.length ? null : "Nothing to save"} onClick={() => void save()} />} filter={{ value: q, onChange: setQ, placeholder: "Filter", onLeave: () => listRef.current?.focus() }} inspector={{ shown, onChange: setShown }} />
      <Frame
        shown={shown}
        list={<div className="nx-ag-listwrap"><DataList ref={listRef} onOpen={() => setShown(true)} label="Does not add up" groups={groups} getId={(x) => x.d.key} getLabel={(x) => x.d.message} columns={columns} multi={false} pad={6} rowHeight={44} selection={sel} onSelect={(s) => { setSelRaw(s); go({ ...place, sel: only(s) ?? undefined }, { replace: true }); }} onToggleGroup={(id, c) => id === "old" && setShowOld(!c)} menu={(x) => x.d.txn_ids.slice(0, 8).map((id): MenuItem => ({ label: `Open ${a.fin.txns.find((t) => t.id === id)?.vendor ?? `line ${id}`}`, run: () => go({ at: "ledger", sel: String(id) }) }))} empty={q ? <Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty>Everything ties out.</Empty>} /></div>}
        insp={r ? <FlagPane key={r.d.key} a={a} r={r} ev={ev} hand={sel.hand} openTxn={(id) => go({ at: "ledger", sel: String(id) })} openPart={(id) => go({ at: "all", sel: id })} /> : undefined}
      />
    </>
  );
}

/** Dates in the checker's sentences, written the way the rest of the window does. */
export const says = (m: string): string => m.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => dateText(d));

function FlagPane({ a, r, ev, hand, openTxn, openPart }: { a: AgoraServices; r: { d: Discrepancy; note?: string; by?: string; at?: string }; ev: Map<number, Evidence>; hand: boolean; openTxn: (id: number) => void; openPart: (id: string) => void }) {
  const saving = useSaving();
  const key = `d:${r.d.key}`;
  const [note, setNote] = useState("");
  const [all, setAll] = useState(false);
  const [sure, setSure] = useState(false);
  const why = a.off ?? (a.can.editBooks ? null : "You can look at the books, not change them") ?? (hand ? null : "Pick it in the list first");
  const done = r.at !== undefined;
  const papers = r.d.evidence_ids.map((id) => ev.get(id)).filter((e): e is Evidence => !!e);
  return (
    <Inspector label={r.d.kind}>
      <div className="nx-ag-head nx-ag-headtop">
        <p className="nx-q">{r.d.kind}</p>
        <h2 className="nx-seltext nx-ag-flagmsg">{says(r.d.message)}</h2>
        {r.d.amount_cents !== null && <p className="nx-ag-bigm"><b>{moneyText(r.d.amount_cents)}</b></p>}
        {done && <p className="nx-q">Marked as fine by {r.by || "somebody"}, {dateText(r.at!)}.{r.note ? ` ${r.note}` : ""}</p>}
      </div>
      <div className="nx-ag-body">
        {done ? <div className="nx-actions"><Button busy={saving.has(key)} why={why} onClick={() => setSure(true)}>Open it again...</Button></div> : (
          <Section title="Why it is fine" className="nx-ag-sec nx-ag-fix">
            <TextArea value={note} onChange={setNote} placeholder="Two hotel rooms, refunded" label="Why it is fine" rows={2} />
            <div className="nx-actions"><Button busy={saving.has(key)} why={why} onClick={() => void act(key, () => resolveDiscrepancy(a.client, r.d.key, note.trim(), a.me), { done: "Marked as fine.", undo: { label: "Undo", run: () => void undoFine(a, key, [r.d.key], note.trim()) } })}>Mark as fine</Button></div>
          </Section>
        )}
        {r.d.txn_ids.length > 0 && (
          <Section title="Lines" count={r.d.txn_ids.length} className="nx-ag-sec" command={r.d.txn_ids.length > 8 ? <Command onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all"}</Command> : undefined}>
            {r.d.txn_ids.slice(0, all ? 200 : 8).map((id) => { const t = a.fin.txns.find((x) => x.id === id); return <button key={id} type="button" className="nx-ag-lr" onClick={() => openTxn(id)}>{t ? <><Tile icon={txnIcon(t)} /><Two a={t.vendor || t.description} b={dateText(t.date)} /><span className="nx-num">{signedMoney(t.amount_cents)}</span></> : <span>Line {id}</span>}</button>; })}
          </Section>
        )}
        {papers.length > 0 && <Section title="Papers and parts" count={r.d.evidence_ids.length} className="nx-ag-sec">{papers.slice(0, 20).map((e) => <button key={e.id} type="button" className="nx-ag-lr" aria-disabled={e.item_id || e.txn_id ? undefined : true} onClick={() => (e.item_id ? openPart(e.item_id) : e.txn_id ? openTxn(e.txn_id) : undefined)}><Tile icon={IconListCheck} /><Two a={e.kind === "request" ? e.items || e.source_file : e.vendor ?? e.items} b={[e.kind === "request" ? e.source_file : e.kind, e.date && dateText(e.date)].filter(Boolean).join(", ")} /><span className="nx-num">{moneyText(e.total_cents)}</span></button>)}</Section>}
      </div>
      {sure && <ConfirmDialog title="Open it again?" confirm="Open it again" busy={saving.has(key)} onClose={() => setSure(false)} onConfirm={() => void act(key, () => reopenDiscrepancy(a.client, r.d.key), { done: "Open again.", undo: { label: "Undo", run: () => void undoReopen(a, key, r.d.key, r.note ?? "", r.by ?? a.me) } }).then(() => setSure(false))}>The reason goes with it.</ConfirmDialog>}
    </Inspector>
  );
}
