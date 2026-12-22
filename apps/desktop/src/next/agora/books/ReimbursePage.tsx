import { useEffect, useMemo, useRef, useState } from "react";
import { IconDots, IconPlus, IconX } from "@tabler/icons-react";
import {
  Button, Checkbox, ConfirmDialog, DataList, DateField, DraftField, Empty, Face, Facts, Inspector, NO_SELECTION, Popup, ReachLine, Section, Stage, TextArea, TextField, ToolButton, coldSelection, dateText, handSelection, moneyText, only, openMenu, plural, subteamColor, writeDraft,
  type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection, buttonOrder } from "../../kit";
import { ModuleBar, useBusy, useFocusOnShow } from "../../shell";
import { typedCents } from "../../../modules/purchasing/lib/money";
import { today } from "../../../modules/purchasing/lib/dates";
import { addReimbursement, attachReceiptsOrUndo, decideReimbursement, deleteReceipt, deleteReimbursement, fetchReimbursements, recordReimbursementPayment, updateReimbursement, uploadReceipts, type Receipt, type ReimbursementWithReceipts as R } from "../../../modules/purchasing/finance/api";
import { LEDGER_HINT, LEDGER_LABEL, owedByPerson, paysIntoLedger, samePerson } from "../../../modules/purchasing/finance/reimburse";
import { PAID_WITH_LABEL, type PaidWith } from "../../../modules/purchasing/finance/ledger";
import { whereLabel } from "../../../modules/purchasing/finance/views/shared";
import type { PageProps } from "../View";
import type { AgoraServices } from "../services";
import { act, say, useSaving } from "../act";
import { ids, useLost } from "../lost";
import { Frame } from "../parts/Frame";
import { Two } from "../parts/bits";
import { CentsField, Field, MoneyText } from "../parts/fields";
import { FilePick, ReceiptRows, ReceiptStage } from "../parts/receipts";
import { NamedBars, StripHead } from "../parts/charts";
import { paidSlip, reimbText, ReceiptPreview } from "./PaidPage";

type Line = { kind: "approve" | "deny"; id: number } | { kind: "pay"; ids: number[] } | null;

/** Who the team owes: decide, then pay. */
export function ReimbursePage({ a, place, go, cold, stale, shown, setShown }: PageProps) {
  const listRef = useRef<DataListHandle>(null);
  const saving = useSaving();
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>({ paid: true, denied: true });
  const [line, setLine] = useState<Line>(null);
  const [del, setDel] = useState<R | null>(null);
  const where = whereLabel(a.pur);
  const edit = a.can.editBooks;
  const why = a.off ?? (edit ? null : "You can look at the books, not change them");
  const hits = useMemo(() => { const n = q.trim().toLowerCase(); return a.fin.reimbursements.filter((r) => !n || `${r.person_name} ${r.reason} ${where(r.project_id, r.subteam_id)} ${r.check_number ?? ""}`.toLowerCase().includes(n)); }, [a.fin.reimbursements, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = useMemo(() => owedByPerson(a.fin.reimbursements), [a.fin.reimbursements]);
  const groups = useMemo<ListGroup<R>[]>(() => {
    const sum = (xs: R[]) => <span className="nx-q nx-num nx-ag-w4">{moneyText(xs.reduce((s, r) => s + (r.amount_cents ?? 0), 0))}</span>;
    const wait = hits.filter((r) => r.status === "requested").sort((x, y) => x.id - y.id);
    const owed = hits.filter((r) => r.status === "owed").sort((x, y) => x.person_name.localeCompare(y.person_name) || x.id - y.id);
    const paid = hits.filter((r) => r.status === "paid").sort((x, y) => ((x.paid_date ?? "") < (y.paid_date ?? "") ? 1 : -1));
    const no = hits.filter((r) => r.status === "denied");
    return ([["wait", "Waiting for a decision", wait], ["owed", "To pay", owed], ["paid", "Paid", paid], ["denied", "Declined", no]] as [string, string, R[]][]).filter(([, , xs]) => xs.length).map(([id, title, items]) => ({ id, title, items, command: sum(items), collapsed: q ? false : !!closed[id] }));
  }, [hits, closed, q]);
  const order = groups.flatMap((g) => g.items);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  useEffect(() => { if (!place.form && sel.ids.size === 0 && order[0]) setSelRaw(coldSelection(String(order[0].id))); }, [order.length, place.form]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const setSel = (s: Selection) => { setSelRaw(s); setLine(null); go({ at: "reimburse", sel: only(s) ?? undefined }, { replace: true }); };
  const r = a.fin.reimbursements.find((x) => String(x.id) === only(sel)) ?? null;
  const many = sel.ids.size > 1 ? order.filter((x) => sel.ids.has(String(x.id))) : [];
  const unpaid = many.filter((x) => x.status === "owed");
  const menu = (x: R, ids: ReadonlySet<string>): MenuItem[] => {
    const xs = ids.has(String(x.id)) ? order.filter((y) => ids.has(String(y.id))) : [x];
    const one = xs.length === 1;
    const own = x.user_id !== null && x.user_id === a.uid;
    return [
      one && x.status === "requested" && { label: "Approve...", run: () => setLine({ kind: "approve", id: x.id }), why: why ?? (own ? "Another exec decides your own" : null) },
      one && x.status === "requested" && { label: "Decline...", run: () => setLine({ kind: "deny", id: x.id }), why: why ?? (own ? "Another exec decides your own" : null) },
      xs.every((y) => y.status === "owed") && { label: xs.length > 1 ? `Pay ${xs.length}...` : "Pay...", run: () => setLine({ kind: "pay", ids: xs.map((y) => y.id) }), why },
      one && !!x.check_txn_id && { label: "Show its ledger line", run: () => go({ at: "ledger", sel: String(x.check_txn_id) }) },
      one && !!x.item_id && a.byId.has(x.item_id) && { label: "Show its part", run: () => go({ at: "all", sel: x.item_id! }) },
      one && "-", one && { label: "Delete...", run: () => setDel(x), why },
    ];
  };
  const columns = useMemo<Column<R>[]>(() => [
    { id: "f", head: "", width: 26, cell: (x) => <Face name={x.person_name || "?"} size={24} /> },
    { id: "who", head: "Who", width: "flex", min: 170, cell: (x) => <Two a={x.person_name} b={x.reason || "No reason given"} /> },
    { id: "for", head: "For", width: 132, winWidth: 148, hideBelow: 660, cell: (x) => <span className="nx-q nx-cut">{where(x.project_id, x.subteam_id)}</span> },
    { id: "rec", head: "Receipt", width: 78, winWidth: 88, hideBelow: 540, cell: (x) => <span className={x.reimbursement_receipts.length ? "nx-q" : "nx-b5"}>{x.reimbursement_receipts.length || "None"}</span> },
    { id: "when", head: "When", width: 108, winWidth: 116, hideBelow: 480, cell: (x) => <span className="nx-q nx-cut">{x.status === "paid" ? reimbText(x).replace(/^Paid /, "") : x.requested_date ? dateText(x.requested_date) : dateText(x.created_at)}</span> },
    { id: "amt", head: "Amount", width: 92, winWidth: 100, align: "end", cell: (x) => (saving.has(`r:${x.id}`) ? <span className="nx-q">Saving</span> : <span className="nx-num">{x.amount_cents === null ? <span className="nx-b5">No amount</span> : moneyText(x.amount_cents)}</span>) },
  ], [a.pur, saving]); // eslint-disable-line react-hooks/exhaustive-deps
  const toPay = people.reduce((s, p) => s + p.owed, 0);
  const waiting = a.fin.reimbursements.filter((x) => x.status === "requested");
  const strip = (() => {
    const by = new Map<string, { owed: number; wait: number; code?: string }>();
    for (const x of a.fin.reimbursements) if (x.status === "owed" || x.status === "requested") { const k = x.person_name.trim(); const e = by.get(k) ?? { owed: 0, wait: 0 }; by.set(k, { owed: e.owed + (x.status === "owed" ? x.amount_cents ?? 0 : 0), wait: e.wait + (x.status === "requested" ? x.amount_cents ?? 0 : 0), code: e.code ?? a.pur.subteams.find((s) => s.id === x.subteam_id)?.code }); }
    const rows = [...by].sort((x, y) => y[1].owed + y[1].wait - x[1].owed - x[1].wait);
    return (
      <div className="nx-ag-chart nx-ag-flow">
        <StripHead title="Who is owed" note={rows.length ? "Solid is approved, outlined is waiting." : "Nobody."} />
        <NamedBars rows={rows.map(([name, v]) => ({ id: name, lead: <Face name={name} size={18} />, name, cents: v.owed, outline: v.wait || undefined, color: subteamColor(v.code, "glyph"), onClick: () => { const x = order.find((y) => y.person_name.trim() === name); if (x) { setSel(handSelection(String(x.id))); listRef.current?.reveal(String(x.id)); } } }))} />
      </div>
    );
  })();
  return (
    <>
      <ModuleBar title="Reimbursements" sub={stale ?? (toPay || waiting.length ? `${moneyText(toPay)} to pay${waiting.length ? `, ${waiting.length} to look at` : ""}` : "Nobody is owed anything")} commands={<Button icon={IconPlus} why={why} onClick={() => go({ at: "reimburse", form: true })}>Add for someone...</Button>} filter={{ value: q, onChange: setQ, placeholder: "Filter receipts", onLeave: () => listRef.current?.focus() }} inspector={{ shown: shown || !!place.form, onChange: setShown }} />
      <Frame
        shown={shown || !!place.form || !!line} strip={strip} stripId="owed" stripHeight={132}
        list={
          <div className="nx-ag-listwrap">
            <DataList ref={listRef} onOpen={() => setShown(true)} label="Reimbursements" groups={groups} getId={(x) => String(x.id)} getLabel={(x) => x.person_name} describe={(x) => `${x.reason}, ${reimbText(x)}, ${moneyText(x.amount_cents)}`} columns={columns} rowHeight={44} pad={6} selection={place.form ? NO_SELECTION : sel} onSelect={setSel} menu={menu} onToggleGroup={(id, c) => setClosed({ ...closed, [id]: c })}
              empty={q ? <Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty>Nobody is owed anything.</Empty>} />
          </div>
        }
        insp={place.form ? <AddFor a={a} onClose={() => go({ at: "reimburse" }, { replace: true })} onDone={(id) => { setSelRaw(handSelection(String(id))); go({ at: "reimburse", sel: String(id) }, { replace: true }); }} />
          : many.length > 1 ? (
            <Inspector label={plural(many.length, "reimbursement")}>
              <div className="nx-ag-head nx-ag-headtop"><h2 className="nx-h-obj">{plural(many.length, "reimbursement")}</h2><p className="nx-q">{moneyText(many.reduce((s, x) => s + (x.amount_cents ?? 0), 0))}</p><div className="nx-actions"><Button why={why ?? (unpaid.length ? null : "None of these is approved and unpaid")} onClick={() => setLine({ kind: "pay", ids: unpaid.map((x) => x.id) })}>Pay {unpaid.length}...</Button></div></div>
              {line?.kind === "pay" && <PayLine a={a} rows={a.fin.reimbursements.filter((x) => line.ids.includes(x.id))} onClose={() => setLine(null)} openTxn={(id) => go({ at: "ledger", sel: String(id) })} />}
              <div className="nx-ag-body"><div className="nx-ag-sums">{many.map((x) => <div key={x.id}><span className="nx-cut">{x.person_name}, {x.reason}</span><span /><span className="nx-num">{moneyText(x.amount_cents)}</span></div>)}</div></div>
            </Inspector>
          )
          : r ? <Pane key={r.id} a={a} r={r} hand={sel.hand} why={why} line={line} setLine={setLine} menu={() => menu(r, new Set([String(r.id)]))} openTxn={(id) => go({ at: "ledger", sel: String(id) })} />
          : undefined}
      />
      {del && <DeleteDialog a={a} r={del} onClose={() => setDel(null)} />}
    </>
  );
}

function useRun(key: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return { busy, error, run: async (fn: () => Promise<unknown>, done?: string, failed?: (why: string) => void) => { setBusy(true); setError(null); const x = await act(key, fn, { quiet: true }); setBusy(false); if (x !== true) { setError(x); failed?.(x); return false; } if (done) say(done); return true; } };
}

function DeleteDialog({ a, r, onClose }: { a: AgoraServices; r: R; onClose: () => void }) {
  const { busy, error, run } = useRun(`r:${r.id}`);
  const n = r.reimbursement_receipts.length;
  return (
    <ConfirmDialog title={`Delete ${r.person_name}'s ${moneyText(r.amount_cents)}?`} confirm="Delete" destructive busy={busy} error={error} onClose={onClose} list={[r.reason || "No reason given"]}
      onConfirm={() => void run(async () => { const warn = await deleteReimbursement(a.client, r); say(warn ?? "Deleted.", warn ? "error" : "plain"); }).then((ok) => ok && onClose())}>
      For one entered by mistake. It is removed for good{n ? `, with its ${plural(n, "receipt")}` : ""}, and they are not told.
      {r.check_txn_id ? ` Its ${r.paid_with === "check" || !r.paid_with ? "check" : "cash withdrawal"} stays in the ledger.` : ""}
    </ConfirmDialog>
  );
}

function Pane({ a, r, hand, why, line, setLine, menu, openTxn }: { a: AgoraServices; r: R; hand: boolean; why: string | null; line: Line; setLine: (l: Line) => void; menu: () => MenuItem[]; openTxn: (id: number) => void }) {
  const { busy, error, run } = useRun(`r:${r.id}`);
  const [files, setFiles] = useState<File[]>([]);
  const [gone, setGone] = useState<Receipt | null>(null);
  useBusy(`agora:receipts:${r.id}`, files.length ? "Receipts are not sent yet" : null);
  const own = r.user_id !== null && r.user_id === a.uid;
  const cold = hand ? null : "Pick it in the list first";
  const open = r.status === "owed" || r.status === "requested";
  const editable = r.status === "owed" && !why;
  const ownWhy = own ? "Another exec decides your own" : null;
  const mine = line && line.kind !== "pay" && line.id === r.id ? line : null;
  /** Sent: the words were for this one time. */
  const sent = (key: string) => { writeDraft(key, ""); setLine(null); };
  return (
    <Inspector label={`${r.person_name}, ${r.reason}`}>
      <Stage className="nx-ag-stage" label="Receipt"><ReceiptStage client={a.client} receipts={r.reimbursement_receipts} slip={paidSlip(r)} /></Stage>
      <div className="nx-ag-head">
        <p className="nx-ag-bigm"><b>{r.amount_cents === null ? "No amount" : moneyText(r.amount_cents)}</b></p>
        <h2 className="nx-seltext">{r.reason || "No reason given"}</h2>
        <p className="nx-q nx-ag-line">{reimbText(r)}.</p>
        {open && !r.reimbursement_receipts.length && <p className="nx-b5">No receipt attached. Ask for one before paying.</p>}
        <div className="nx-actions">
          {r.status === "requested" && <><Button why={why ?? ownWhy ?? cold} onClick={() => setLine({ kind: "approve", id: r.id })}>Approve...</Button><Button why={why ?? ownWhy ?? cold} onClick={() => setLine({ kind: "deny", id: r.id })}>Decline...</Button></>}
          {r.status === "owed" && <Button why={why ?? cold ?? (r.amount_cents ? null : "Type the amount first")} onClick={() => setLine({ kind: "pay", ids: [r.id] })}>Pay...</Button>}
          {r.check_txn_id && <Button onClick={() => openTxn(r.check_txn_id!)}>In the ledger</Button>}
          <ToolButton icon={IconDots} label="More" menu className="nx-ag-more" onClick={(e) => openMenu(e.currentTarget, menu(), { label: "More" })} />
        </div>
      </div>
      {mine?.kind === "approve" && <ReachLine commit="Approve" busy={busy} error={error} why={why} field={{ label: "Note, sent to them", draftKey: `agora:reimb:${r.id}` }} commitEmpty="Approve" onClose={() => setLine(null)} onCommit={(t) => void run(() => decideReimbursement(a.client, r.id, "approve", t), "Approved. It is owed now.").then((ok) => ok && sent(`agora:reimb:${r.id}`))}>Approve <b className="nx-b6">{moneyText(r.amount_cents)}</b> for {r.person_name}. The team owes it until it is paid. They are told.</ReachLine>}
      {mine?.kind === "deny" && <ReachLine commit="Decline" busy={busy} error={error} why={why} field={{ label: "Why. They read it.", draftKey: `agora:reimbno:${r.id}`, required: "Say why. They read it." }} onClose={() => setLine(null)} onCommit={(t) => void run(() => decideReimbursement(a.client, r.id, "deny", t), "Declined.").then((ok) => ok && sent(`agora:reimbno:${r.id}`))}>Decline <b className="nx-b6">{moneyText(r.amount_cents)}</b> for {r.person_name}. They are told.</ReachLine>}
      {line?.kind === "pay" && line.ids.includes(r.id) && <PayLine a={a} rows={a.fin.reimbursements.filter((x) => line.ids.includes(x.id))} onClose={() => setLine(null)} openTxn={openTxn} />}
      <div className="nx-ag-body">
        {r.status === "denied" && r.denied_reason && <p className="nx-seltext"><span className="nx-q">Why </span>{r.denied_reason}</p>}
        {editable && (
          <div className="nx-ag-f2">
            <Field label="Amount"><CentsField cents={r.amount_cents} label="Amount" onCommit={(c) => void run(() => updateReimbursement(a.client, r.id, { amount_cents: c }), "Amount saved.")} /></Field>
            <Field label="What for"><DraftField value={r.reason} label="What for" onCommit={(reason) => void run(() => updateReimbursement(a.client, r.id, { reason }), "Saved.")} /></Field>
          </div>
        )}
        {error && !mine && <p className="nx-danger" role="alert">{error}</p>}
        <Section title="Receipts" count={r.reimbursement_receipts.length || undefined} className="nx-ag-sec">
          <ReceiptRows client={a.client} receipts={r.reimbursement_receipts} off={why} onRemove={r.status === "paid" || why ? undefined : setGone} />
          {open && !why && <div className="nx-ag-recadd"><FilePick compact files={files} setFiles={setFiles} />{files.length > 0 && <Button small busy={busy} onClick={() => void run(() => uploadReceipts(a.client, r.id, files, (f) => setFiles((xs) => xs.filter((x) => x !== f))), "Added.")}>Send {plural(files.length, "file")}</Button>}</div>}
        </Section>
        <Facts rows={[
          ["Paid by", <span key="p" className="nx-ag-sub"><Face name={r.person_name || "?"} size={18} />{r.person_name}</span>],
          ["Paid on", r.requested_date && dateText(r.requested_date)], ["For", whereLabel(a.pur)(r.project_id, r.subteam_id)], ["Part", r.item_id ? a.byId.get(r.item_id)?.title : null],
          ["Paid back", r.status === "paid" ? [r.paid_with && PAID_WITH_LABEL[r.paid_with], r.check_number && `check ${r.check_number}`].filter(Boolean).join(", ") : null], ["Asked in Helios", r.user_id ? dateText(r.created_at) : null], ["Notes", r.notes],
        ]} />
      </div>
      {gone && <ConfirmDialog title={`Remove ${gone.file_name}?`} confirm="Remove" destructive busy={busy} error={error} onClose={() => setGone(null)} onConfirm={() => void run(() => deleteReceipt(a.client, gone), "Removed.").then((ok) => ok && setGone(null))}>The file is deleted.</ConfirmDialog>}
    </Inspector>
  );
}

function PayLine({ a, rows, onClose, openTxn }: { a: AgoraServices; rows: R[]; onClose: () => void; openTxn: (id: number) => void }) {
  const { busy, error, run } = useRun(rows.map((r) => `r:${r.id}`)[0] ?? "r");
  const [date, setDate] = useState<string | null>(today());
  const [method, setMethod] = useState<PaidWith>("check");
  const [check, setCheck] = useState("");
  const [ledger, setLedger] = useState(true);
  const one = samePerson(rows);
  const into = paysIntoLedger(method, one, ledger);
  const names = [...new Set(rows.map((r) => r.person_name.trim()))];
  const none = rows.filter((r) => !r.amount_cents);
  return (
    <ReachLine
      commit={`Record as paid, ${moneyText(rows.reduce((s, r) => s + (r.amount_cents ?? 0), 0))}`} busy={busy} error={error} onClose={onClose} why={a.off ?? (none.length ? `${none[0]!.person_name} has no amount` : null)} testId="pay-commit"
      extra={
        <div className="nx-ag-pay">
          <Popup label="Paid with" value={method} width="100%" options={[{ id: "check", label: "By check" }, { id: "cash_box", label: "Cash from the cash box" }, { id: "bank_cash", label: "Cash withdrawn at the bank" }]} onChange={(m) => { setMethod(m); setLedger(m !== "bank_cash"); }} />
          <div className="nx-ag-f2"><DateField value={date} onCommit={setDate} label="Paid on" />{method === "check" && <TextField value={check} onChange={setCheck} placeholder="Check number" />}</div>
          <Checkbox checked={into} onChange={setLedger} why={method === "cash_box" ? LEDGER_HINT.cash_box : method === "check" && !one ? "One check pays one person" : null}>{LEDGER_LABEL[method]}</Checkbox>
          <p className="nx-q nx-s12">{LEDGER_HINT[method]}.</p>
        </div>
      }
      onCommit={() => void run(async () => { const txn = await recordReimbursementPayment(a.client, rows.map((r) => r.id), method, date, check.trim(), into); if (txn) say("Recorded as paid.", "plain", { label: "Show in the ledger", run: () => openTxn(txn) }); else say("Recorded as paid."); }).then((ok) => ok && onClose())}
    >
      {names.slice(0, 4).join(", ")}{names.length > 4 ? ` and ${names.length - 4} more` : ""}. {names.length === 1 ? "They are told" : "Each is told"}.
    </ReachLine>
  );
}

function AddFor({ a, onClose, onDone }: { a: AgoraServices; onClose: () => void; onDone: (id: number) => void }) {
  const [f, setF] = useState({ person: "", amount: "", reason: "", date: today() as string | null });
  const [files, setFiles] = useState<File[]>([]);
  const { busy, error, run } = useRun("r:new");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  useBusy("agora:addfor", f.person || f.amount || f.reason ? "A reimbursement is not added yet" : null);
  const cents = f.amount.trim() ? typedCents(f.amount) : null;
  const why = a.off ?? (!f.person.trim() ? "Say who is owed" : f.amount.trim() && cents === null ? "The amount cannot be read" : null);
  const again = useLost<{ person: string; reason: string; cents: number | null }, number>("r:new", {
    look: async (s) => (await fetchReimbursements(a.client)).find((x) => !s.had.has(x.id) && x.person_name === s.what.person && x.reason === s.what.reason && x.amount_cents === s.what.cents)?.id ?? null,
    found: (id, w) => { void a.reload().then(() => { say(`It did arrive. ${w.person} is owed now.${files.length ? " Look whether its receipt is there." : ""}`); onDone(id); }); },
  });
  const add = async () => {
    if (again.lost) return;
    again.clear();
    let id = 0;
    const had = ids(a.fin.reimbursements);
    const what = { person: f.person.trim(), reason: f.reason.trim(), cents: cents === null ? null : Math.abs(cents) };
    const ok = await run(async () => { id = await addReimbursement(a.client, { person_name: what.person, amount_cents: what.cents, reason: what.reason, requested_date: f.date }); if (files.length) await attachReceiptsOrUndo(a.client, id, files, true); }, "Added. It is owed now.", (r) => void again.took(r, had, what));
    if (ok) onDone(id);
  };
  return (
    <Inspector label="Money owed to someone" className="nx-ag-form" foot={<div className="nx-ag-ffoot">{(again.text ?? error) && <p className="nx-danger" role="alert">{again.text ?? error}</p>}<div className="nx-actions">{buttonOrder(again.lost ? <span key="a">{again.button}</span> : <Button key="a" busy={busy} why={why} onClick={() => void add()}>Add</Button>, <Button key="c" onClick={onClose}>Cancel</Button>)}</div></div>}>
      <Stage className="nx-ag-stage" label="What they paid"><ReceiptPreview files={files} slip={paidSlip({ person_name: f.person, amount_cents: cents, reason: f.reason || "What they paid for", requested_date: f.date })} /></Stage>
      <div className="nx-ag-head nx-ag-formhead"><h2 className="nx-h-obj">Money owed to someone</h2><ToolButton icon={IconX} label="Close" onClick={onClose} /></div>
      <div ref={box} className="nx-ag-body nx-ag-fields" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <Field label="Person"><TextField value={f.person} onChange={(person) => setF({ ...f, person })} label="Person" /></Field>
        <div className="nx-ag-f2"><Field label="Amount" optional><MoneyText value={f.amount} onChange={(amount) => setF({ ...f, amount })} label="Amount" /></Field><Field label="When they paid"><DateField value={f.date} onCommit={(date) => setF({ ...f, date })} label="When they paid" /></Field></div>
        <Field label="What for"><TextArea value={f.reason} onChange={(reason) => setF({ ...f, reason })} label="What for" rows={2} /></Field>
        <Field label="Receipt" optional><FilePick files={files} setFiles={setFiles} /></Field>
      </div>
    </Inspector>
  );
}
