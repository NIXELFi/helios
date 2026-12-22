import { useEffect, useMemo, useRef, useState } from "react";
import { IconPlus, IconReceipt2, IconX } from "@tabler/icons-react";
import {
  Button, Command, ConfirmDialog, DataList, DateField, Empty, ErrorBlock, Facts, Inspector, LoadingRows, NO_SELECTION, Popup, ReachLine, Section, Stage, TextArea, ToolButton, coldSelection, dateText, handSelection, moneyText, only, plural,
  type Column, type DataListHandle, type ListGroup, type Selection,
} from "../../kit";
import { ModuleBar, useBusy, useFocusOnShow, useModuleKeys } from "../../shell";
import { typedCents } from "../../../modules/purchasing/lib/money";
import { today } from "../../../modules/purchasing/lib/dates";
import { attachReceiptsOrUndo, deleteReceipt, fetchReimbursements, requestReimbursement, uploadReceipts, withdrawReimbursement, type Receipt, type ReimbursementWithReceipts as R } from "../../../modules/purchasing/finance/api";
import { reimbursementProblem } from "../../../modules/purchasing/finance/reimburse";
import { whereLabel } from "../../../modules/purchasing/finance/views/shared";
import type { PageProps } from "../View";
import type { AgoraServices } from "../services";
import { act, say } from "../act";
import { ids, useLost } from "../lost";
import { Frame } from "../parts/Frame";
import { Slip, Tile, Two, type SlipData } from "../parts/bits";
import { BudgetPick, Field, MoneyText } from "../parts/fields";
import { FilePick, ReceiptRows, ReceiptStage } from "../parts/receipts";
import { inText } from "../model/words";

export const paidSlip = (r: Pick<R, "person_name" | "amount_cents" | "reason" | "requested_date">): SlipData => ({ title: r.reason || "No reason given", vendor: r.person_name, quantity: null, unit: null, extra: null, total: r.amount_cents, foot: r.requested_date ? `Paid ${inText(r.requested_date)}` : undefined, bare: true });

export function reimbText(r: R): string {
  switch (r.status) {
    case "requested": return "Waiting for a decision";
    case "owed": return "Approved, to be paid";
    case "denied": return "Declined";
    default: return `Paid${r.paid_date ? ` ${inText(r.paid_date)}` : ""}${r.paid_with === "cash_box" || r.paid_with === "bank_cash" ? ", in cash" : r.check_number ? `, check ${r.check_number}` : ""}`;
  }
}

/** What this person paid for the team: asked, approved, paid. Only they and the execs see it. */
export function PaidPage({ a, place, go, cold, stale, shown, setShown }: PageProps) {
  const listRef = useRef<DataListHandle>(null);
  const [q, setQ] = useState("");
  const own = useMemo(() => a.fin.reimbursements.filter((r) => r.user_id !== null && r.user_id === a.uid).sort((x, y) => y.id - x.id), [a.fin.reimbursements, a.uid]);
  const hits = own.filter((r) => !q.trim() || `${r.reason} ${r.status}`.toLowerCase().includes(q.trim().toLowerCase()));
  const groups = useMemo<ListGroup<R>[]>(() => ([["requested", "Waiting for a decision"], ["owed", "Approved, to be paid"], ["denied", "Declined"], ["paid", "Paid"]] as const).map(([s, t]) => { const items = hits.filter((r) => r.status === s); return { id: s, title: t, items, command: <span className="nx-q nx-num nx-ag-w4">{moneyText(items.reduce((x, r) => x + (r.amount_cents ?? 0), 0))}</span> }; }).filter((g) => g.items.length), [hits]);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  useEffect(() => { if (!place.form && sel.ids.size === 0 && hits[0]) setSelRaw(coldSelection(String(hits[0].id))); }, [hits.length, place.form]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const r = own.find((x) => String(x.id) === only(sel)) ?? null;
  const open = () => go({ at: "paid", form: true });
  useModuleKeys({ "Mod+N": open });
  const columns = useMemo<Column<R>[]>(() => [
    { id: "t", head: "", width: 40, cell: () => <Tile icon={IconReceipt2} /> },
    { id: "what", head: "What for", width: "flex", min: 160, cell: (x) => <Two a={x.reason || "No reason given"} b={[x.requested_date && dateText(x.requested_date), whereLabel(a.pur)(x.project_id, x.subteam_id), x.reimbursement_receipts.length ? plural(x.reimbursement_receipts.length, "receipt") : "no receipt"].filter(Boolean).join(", ")} /> },
    { id: "now", head: "Now", width: 190, winWidth: 206, hideBelow: 520, cell: (x) => <span className={x.status === "denied" ? "nx-b6" : ""}>{reimbText(x)}</span> },
    { id: "amt", head: "Amount", width: 92, winWidth: 100, align: "end", cell: (x) => <span className="nx-num">{x.amount_cents === null ? <span className="nx-q">No amount</span> : moneyText(x.amount_cents)}</span> },
  ], [a.pur]);
  const loaded = a.finAt !== null;
  const owed = own.filter((x) => x.status === "owed" || x.status === "requested").reduce((s, x) => s + (x.amount_cents ?? 0), 0);
  const cond = !loaded ? (a.finError ? <ErrorBlock detail={a.finError} onRetry={() => void a.reload()}>Your requests could not be read.</ErrorBlock> : <LoadingRows rowHeight={44} />) : null;
  return (
    <>
      <ModuleBar title="Paid by you" sub={stale ?? (loaded ? (owed ? `${moneyText(owed)} to come back` : own.length ? "Nothing owed to you" : "Nothing asked") : "")} commands={own.length > 0 || place.form ? <Button icon={IconPlus} testId="paid-new" onClick={open}>Ask to be paid back...</Button> : undefined} filter={{ value: q, onChange: setQ, placeholder: "Filter", onLeave: () => listRef.current?.focus() }} inspector={{ shown: (shown && !!r) || !!place.form, onChange: setShown }} />
      <Frame
        shown={shown || !!place.form}
        list={cond ?? (own.length === 0 ? (
          <div className="nx-ag-plain" data-pane tabIndex={-1}>
            <Empty note="Bought something for the team with your own money? An exec checks the receipt and you are paid back by check or in cash." action={place.form ? undefined : <Button testId="paid-new" onClick={open}>Ask to be paid back...</Button>}>You have not asked for anything.</Empty>
          </div>
        ) : (
          <div className="nx-ag-listwrap">
            <DataList ref={listRef} onOpen={() => setShown(true)} label="Paid by you" groups={groups} getId={(x) => String(x.id)} getLabel={(x) => x.reason} describe={(x) => `${reimbText(x)}, ${moneyText(x.amount_cents)}`} columns={columns} rowHeight={44} multi={false} pad={6} selection={place.form ? NO_SELECTION : sel} onSelect={(s) => { setSelRaw(s); go({ at: "paid", sel: only(s) ?? undefined }, { replace: true }); }}
              empty={q ? <Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty note="Bought something for the team with your own money? An exec checks the receipt and you are paid back by check or in cash." action={<Button onClick={open}>Ask to be paid back...</Button>}>You have not asked for anything.</Empty>} />
          </div>
        ))}
        insp={place.form ? <PaidForm a={a} onClose={() => go({ at: "paid" }, { replace: true })} onDone={(id) => { setSelRaw(handSelection(String(id))); go({ at: "paid", sel: String(id) }, { replace: true }); }} /> : r ? <MinePane key={r.id} a={a} r={r} hand={sel.hand} /> : undefined}
      />
    </>
  );
}

function MinePane({ a, r, hand }: { a: AgoraServices; r: R; hand: boolean }) {
  const [line, setLine] = useState<"withdraw" | null>(null);
  const [gone, setGone] = useState<Receipt | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = r.status === "requested";
  const run = async (fn: () => Promise<unknown>, done: string) => { setBusy(true); setError(null); const x = await act(`paid:${r.id}`, fn, { quiet: true }); setBusy(false); if (x === true) { say(done); return true; } setError(x); return false; };
  useBusy(`agora:receipts:${r.id}`, files.length ? "Receipts are not sent yet" : null);
  const cold = hand ? null : "Pick it in the list first";
  return (
    <Inspector label={r.reason}>
      <Stage className="nx-ag-stage" label="Receipt"><ReceiptStage client={a.client} receipts={r.reimbursement_receipts} slip={paidSlip(r)} /></Stage>
      <div className="nx-ag-head">
        <p className="nx-ag-bigm"><b>{r.amount_cents === null ? "No amount" : moneyText(r.amount_cents)}</b></p>
        <h2 className="nx-seltext">{r.reason}</h2>
        <p className="nx-q nx-ag-line">{reimbText(r)}.</p>
        {open && <div className="nx-actions"><Button why={a.off ?? cold} onClick={() => setLine("withdraw")}>Withdraw...</Button></div>}
      </div>
      {line && <ReachLine commit="Withdraw" busy={busy} error={error} why={a.off} onClose={() => setLine(null)} onCommit={() => void run(() => withdrawReimbursement(a.client, r), "Withdrawn.").then((ok) => ok && setLine(null))}>Withdraw {moneyText(r.amount_cents)} for {r.reason}. Its {plural(r.reimbursement_receipts.length, "receipt")} go too. Nobody pays it.</ReachLine>}
      <div className="nx-ag-body">
        {r.status === "denied" && r.denied_reason && <p className="nx-seltext"><span className="nx-q">Why </span>{r.denied_reason}</p>}
        <Section title="Receipts" count={r.reimbursement_receipts.length || undefined} className="nx-ag-sec">
          <ReceiptRows client={a.client} receipts={r.reimbursement_receipts} off={a.off} onRemove={open ? setGone : undefined} />
          {open && <div className="nx-ag-recadd"><FilePick compact files={files} setFiles={setFiles} />{files.length > 0 && <Button small busy={busy} why={a.off} onClick={() => void run(() => uploadReceipts(a.client, r.id, files, (f) => setFiles((xs) => xs.filter((x) => x !== f))), "Added.")}>Send {plural(files.length, "file")}</Button>}</div>}
          {!line && error && <p className="nx-danger" role="alert">{error}</p>}
        </Section>
        <Facts rows={[["Paid on", r.requested_date && dateText(r.requested_date)], ["For", whereLabel(a.pur)(r.project_id, r.subteam_id)], ["Part", r.item_id ? a.byId.get(r.item_id)?.title : null], ["Asked", dateText(r.created_at)]]} />
      </div>
      {gone && <ConfirmDialog title={`Remove ${gone.file_name}?`} confirm="Remove" destructive busy={busy} error={error} onClose={() => setGone(null)} onConfirm={() => void run(() => deleteReceipt(a.client, gone), "Removed.").then((ok) => ok && setGone(null))}>The file is deleted.</ConfirmDialog>}
    </Inspector>
  );
}

function PaidForm({ a, onClose, onDone }: { a: AgoraServices; onClose: () => void; onDone: (id: number) => void }) {
  const mine = a.can.mine[0] ?? null;
  const [f, setF] = useState({ amount: "", reason: "", date: today() as string | null, project: (mine ? a.pur.carSubteams.find((c) => c.subteam_id === mine.id)?.project_id : null) ?? a.pur.projects[0]?.id ?? null, team: mine?.id ?? null as string | null, item: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [line, setLine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  useBusy("agora:paid", f.amount || f.reason || files.length ? "A reimbursement is not sent yet" : null);
  const items = a.pur.items.filter((i) => i.requester_id === a.uid && !["DENIED", "CANCELLED", "HAVE"].includes(i.status));
  const problem = reimbursementProblem(f);
  const cents = f.amount.trim() ? typedCents(f.amount) : null;
  const again = useLost<{ reason: string; cents: number }, number>("paid:new", {
    look: async (s) => (await fetchReimbursements(a.client)).find((x) => !s.had.has(x.id) && x.user_id === a.uid && x.reason === s.what.reason && x.amount_cents === s.what.cents)?.id ?? null,
    found: (id) => { void a.reload().then(() => { say(`It did arrive. The execs are told.${files.length ? " Look whether its receipt is there." : ""}`); onDone(id); }); },
  });
  const send = async () => {
    if (again.lost) return;
    again.clear();
    const had = ids(a.fin.reimbursements);
    setBusy(true);
    setError(null);
    let id = 0;
    const r = await act("paid:new", async () => {
      id = await requestReimbursement(a.client, { amount_cents: Math.abs(cents!), reason: f.reason.trim(), date: f.date, project_id: f.project, subteam_id: f.team, item_id: f.item || null });
      // A receipt that fails takes the request back with it, so trying again makes one request.
      if (files.length) await attachReceiptsOrUndo(a.client, id, files, false);
    }, { quiet: true });
    setBusy(false);
    if (again.took(r, had, { reason: f.reason.trim(), cents: Math.abs(cents!) })) { setLine(false); return; }
    if (r !== true) { setError(r); return; }
    say("Sent. The execs are told.");
    onDone(id);
  };
  return (
    <Inspector label="Ask to be paid back" className="nx-ag-form" foot={
      <div className="nx-ag-ffoot">
        {line ? (
          <ReachLine commit="Send" testId="paid-send" busy={busy} error={error} why={a.off} onClose={() => { setLine(false); setError(null); }} onCommit={() => void send()}>
            <b className="nx-b6">{moneyText(cents)}</b> for {f.reason.trim()}. The execs are told. Only you and they can see it.
            {!files.length && <b className="nx-b5 nx-block">No receipt attached. Execs usually need one.</b>}
          </ReachLine>
        ) : (
          <>
            {((tried && problem) || again.text) && <p className="nx-danger" role="alert">{(tried && problem) || again.text}</p>}
            <div className="nx-actions">{again.lost ? again.button : <Button testId="paid-open" why={a.off} onClick={() => { setTried(true); if (!problem) setLine(true); }}>Send to the execs...</Button>}</div>
          </>
        )}
      </div>
    }>
      <Stage className="nx-ag-stage" label="What you paid"><ReceiptPreview files={files} slip={paidSlip({ person_name: a.me, amount_cents: cents, reason: f.reason || "What you paid for", requested_date: f.date })} /></Stage>
      <div className="nx-ag-head nx-ag-formhead"><h2 className="nx-h-obj">Ask to be paid back</h2><ToolButton icon={IconX} label="Close" onClick={onClose} /></div>
      <div ref={box} className="nx-ag-body nx-ag-fields" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <div className="nx-ag-f2"><Field label="Amount you paid"><MoneyText value={f.amount} onChange={(amount) => setF({ ...f, amount })} label="Amount you paid" /></Field><Field label="When"><DateField value={f.date} onCommit={(date) => setF({ ...f, date })} label="When" /></Field></div>
        <Field label="What for"><TextArea value={f.reason} onChange={(reason) => setF({ ...f, reason })} label="What for" rows={2} /></Field>
        <Field label="Receipt"><FilePick files={files} setFiles={setFiles} /></Field>
        <Field label="For"><BudgetPick pur={a.pur} car={f.project} team={f.team} withTeamWide teams={a.pur.subteams} onCar={(project) => setF({ ...f, project })} onTeam={(team) => setF({ ...f, team })} /></Field>
        {f.team && <Command onClick={() => setF({ ...f, team: null })}>Not sure which subteam</Command>}
        {items.length > 0 && <Field label="Part on the list" optional><Popup label="Part on the list" value={f.item || "none"} width="100%" options={[{ id: "none", label: "None" }, ...items.map((i) => ({ id: i.id, label: `${i.code} ${i.title}` }))]} onChange={(v) => setF({ ...f, item: v === "none" ? "" : v })} /></Field>}
      </div>
    </Inspector>
  );
}

/** A picked photo before it is sent. */
export function ReceiptPreview({ files, slip }: { files: readonly File[]; slip: SlipData }) {
  const pic = files.find((x) => x.type.startsWith("image/") && !x.type.includes("hei"));
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!pic) { setUrl(null); return; }
    const u = URL.createObjectURL(pic);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [pic]);
  return url ? <span className="nx-ag-recpic"><img src={url} alt="Receipt" /></span> : <Slip d={slip} />;
}
