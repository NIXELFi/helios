import { useEffect, useMemo, useRef, useState } from "react";
import { IconDots, IconX } from "@tabler/icons-react";
import { Button, Checkbox, Command, ConfirmDialog, DateField, Inspector, Mark, Popup, Section, Stage, SubteamGlyph, TextArea, TextField, ToolButton, dateText, moneyText, openMenu, type MenuItem, buttonOrder } from "../../kit";
import { useBusy } from "../../shell";
import { RECEIPT_TYPES, attachDocument, deleteTxn, fetchEvents, fetchTransactions, linkEvidence, linkItem, setAllocations, updateTxn, type FinanceEvent } from "../../../modules/purchasing/finance/api";
import { claimsACharge, type Evidence } from "../../../modules/purchasing/finance/discrepancies";
import { ALL_KINDS, isSpend, splitEvenly, type Txn, type TxnAllocation } from "../../../modules/purchasing/finance/ledger";
import { addTxn, changedTxnFields, formOfTxn, splitOfTxn, splitProblem, type NewTxnForm, type TxnForm } from "../../../modules/purchasing/finance/txnForm";
import { accountName } from "../model/accounts";
import { typedCents } from "../../../modules/purchasing/lib/money";
import { today } from "../../../modules/purchasing/lib/dates";
import { remaining, lineFor } from "../../../modules/purchasing/lib/queue";
import { subteamsOfCar } from "../../../modules/purchasing/lib/api";
import type { AgoraServices } from "../services";
import { Refused, act, copyWord, errText, say, useSaving } from "../act";
import { Slip, type SlipData } from "../parts/bits";
import { CentsField, Field, MoneyText, teamOptions } from "../parts/fields";
import { openDocument } from "../parts/receipts";
import { leftWords, signedMoney } from "../model/words";
import { draftFor, keepDraft, lineDraft } from "../drafts";
import { ids, useLost } from "../lost";
import { sameSplit, sameValue, undoLink, undoSplit, undoTxn } from "../undo";
import { EvidenceRow } from "./Evidence";

const MOVED = "It was changed by someone else just now. Nothing was saved: look again.";
/** The line as the server has it. The list here may be a minute old. */
async function lineNow(a: AgoraServices, id: number): Promise<Txn> {
  let all: Txn[];
  try {
    all = await fetchTransactions(a.client);
  } catch {
    throw new Refused("Could not look first, so nothing was saved.");
  }
  const t = all.find((x) => x.id === id);
  if (!t) throw new Refused("The line is gone, so nothing was saved.");
  return t;
}

const KIND: Record<Txn["kind"], string> = { charge: "Charge", credit: "Refund or credit", deposit: "Deposit", withdrawal: "Withdrawal", check: "Check", transfer: "Transfer", fee: "Fee" };
export const kindName = (k: Txn["kind"]): string => KIND[k];

export function txnSlip(t: Txn, a: AgoraServices): SlipData {
  const name = (x: TxnAllocation) => [a.pur.projects.find((p) => p.id === x.project_id)?.car_code ?? "Team", a.pur.subteams.find((s) => s.id === x.subteam_id)?.name ?? ""].filter(Boolean).join(" ");
  return {
    title: t.vendor || t.description || "No description", vendor: [accountName(a.fin.accounts.find((x) => x.id === t.account_id)), dateText(t.date)].join(", "), quantity: null, unit: null, extra: null, bare: true,
    lines: t.txn_allocations.length > 1 || (t.txn_allocations[0] && t.txn_allocations[0].amount_cents !== Math.abs(t.amount_cents)) ? t.txn_allocations.map((x) => ({ label: name(x), cents: x.amount_cents })) : t.txn_allocations.length ? [{ label: name(t.txn_allocations[0]!), cents: null }] : undefined,
    total: Math.abs(t.amount_cents), totalLabel: t.amount_cents >= 0 ? "In" : "Out", foot: [t.reference && (t.kind === "check" ? `Check ${t.reference}` : t.reference), t.description !== (t.vendor ?? "") ? t.description : ""].filter(Boolean).join(", "),
  };
}

/** What was typed over a line and not saved: with what it started from. */
interface LineDraft { base: TxnForm; form: TxnForm; from: Txn; split: TxnAllocation[]; splitBase: string; splitFrom: string }
/** Null when nothing in it differs any more. */
const typed = (d: LineDraft): LineDraft | null => (JSON.stringify(d.form) !== JSON.stringify(d.base) || JSON.stringify(d.split) !== d.splitBase ? d : null);

/** One line of the ledger: what it was, whose it is, the papers behind it. */
export function TxnPane({ a, t, evidence, hand, onGone, go }: { a: AgoraServices; t: Txn; evidence: Evidence[]; hand: boolean; onGone: () => void; go: { part: (id: string) => void } }) {
  const why = a.off ?? (a.can.editBooks ? null : "You can look at the books, not change them");
  const saving = useSaving();
  const key = `t:${t.id}`;
  const busy = saving.has(key);
  // Follows the server until something is typed; Save sends only what changed since.
  // Another line was looked at in between: what was typed here is still there.
  const own = lineDraft(t.id);
  const [kept] = useState(() => draftFor<LineDraft>(own));
  const [base, setBase] = useState(() => kept?.base ?? formOfTxn(t));
  const [form, setForm] = useState<TxnForm>(kept?.form ?? base);
  // The row `base` was read from. The list moves on by itself while something is typed.
  const [from, setFrom] = useState<Txn>(kept?.from ?? t);
  const [split, setSplit] = useState<TxnAllocation[]>(() => kept?.split ?? splitOfTxn(t));
  const [splitBase, setSplitBase] = useState(() => kept?.splitBase ?? JSON.stringify(splitOfTxn(t)));
  const server = formOfTxn(t);
  if (JSON.stringify(server) !== JSON.stringify(base) && JSON.stringify(form) === JSON.stringify(base)) { setBase(server); setForm(server); setFrom(t); }
  const serverSplit = JSON.stringify(splitOfTxn(t));
  // `splitFrom` stays with a split being edited; it moves only when the split does.
  const [splitFrom, setSplitFrom] = useState(kept?.splitFrom ?? splitBase);
  if (serverSplit !== splitBase) { setSplitBase(serverSplit); if (JSON.stringify(split) === splitBase) { setSplit(splitOfTxn(t)); setSplitFrom(serverSplit); } }
  // Not being edited, or put back: started from what is there.
  if (JSON.stringify(split) === splitBase && splitFrom !== splitBase) setSplitFrom(splitBase);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  const splitDirty = JSON.stringify(split) !== splitBase;
  useEffect(() => { keepDraft(own, typed({ base, form, from, split, splitBase, splitFrom })); }, [own, base, form, from, split, splitBase, splitFrom]);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** A save that came back when another line is up: only what is kept knows of it. */
  const settle = (p: Partial<LineDraft>) => { const d = draftFor<LineDraft>(own); if (d && !alive.current) keepDraft(own, typed({ ...d, ...p })); };
  const failed = (why: string) => { if (alive.current) setError(why); else say(`${t.vendor || t.description}: ${why}`, "error"); };
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const abs = Math.abs(t.amount_cents);
  const sum = split.reduce((s, x) => s + x.amount_cents, 0);
  const linked = evidence.filter((e) => e.txn_id === t.id);
  const could = useMemo(() => evidence.filter((e) => e.txn_id === null && claimsACharge(e) && ((t.vendor && e.vendor === t.vendor) || e.total_cents === abs)).slice(0, 12), [evidence, t.vendor, abs]);
  const set = (p: Partial<TxnForm>) => { setForm({ ...form, ...p }); setError(null); };
  const ro = !!why;
  const needs = isSpend(t) || t.kind === "credit";

  const save = async () => {
    let fields;
    try { fields = changedTxnFields(t, base, form); } catch (e) { setError(errText(e)); return; }
    if (!Object.keys(fields).length) return;
    const old = t.txn_allocations.reduce((n, x) => n + x.amount_cents, 0);
    const was = from as unknown as Record<string, unknown>;
    const r = await act(key, async () => {
      const now = await lineNow(a, t.id) as unknown as Record<string, unknown>;
      if (Object.keys(fields!).some((k) => !sameValue(now[k], was[k]) && !sameValue(now[k], (fields as Record<string, unknown>)[k]))) throw new Refused(MOVED);
      await updateTxn(a.client, t.id, fields!);
    }, { quiet: true });
    if (r !== true) { failed(r); return; }
    const saved = { ...from, ...fields } as Txn;
    setBase(form);
    setFrom(saved);
    settle({ base: form, from: saved });
    if (fields.amount_cents !== undefined && old && old !== Math.abs(fields.amount_cents) && t.kind !== "transfer") say(`Saved. The split still adds up to ${moneyText(old)}. Fix it so the budgets match.`, "error");
    else say("Saved.", "plain", { label: "Undo", run: () => void undoTxn(a, t, fields!) });
  };
  const bad = splitProblem(split, abs);
  const saveSplit = async () => {
    const basis = t.allocation_basis || "manual";
    const rows = split.filter((x) => x.subteam_id && x.amount_cents > 0);
    // What this split was started from: the list moves on by itself.
    const from = JSON.parse(splitFrom) as ReturnType<typeof splitOfTxn>;
    const r = await act(key, async () => {
      const now = await lineNow(a, t.id);
      if (!sameSplit(now.txn_allocations, from) && !sameSplit(now.txn_allocations, rows)) throw new Refused(MOVED);
      await setAllocations(a.client, t.id, rows);
    }, { quiet: true });
    if (r !== true) { failed(r); return; }
    setSplitFrom(JSON.stringify(rows));
    // As the server lists them now: a share of nothing was not sent.
    settle({ split: rows, splitBase: JSON.stringify(rows), splitFrom: JSON.stringify(rows) });
    say(rows.length ? "Split saved." : "Split cleared.", "plain", { label: "Undo", run: () => void undoSplit(a, t, rows, basis) });
  };
  const attach = (e: Evidence, on: boolean) => void act(`${key}:${e.id}`, () => (e.item_id ? linkItem(a.client, e.item_id, on ? t.id : null) : linkEvidence(a.client, e.id, on ? t.id : null)), {
    done: on ? "Attached." : "Detached.", undo: { label: "Undo", run: () => void undoLink(a, `${key}:${e.id}`, e, on ? t.id : null, on ? null : t.id) },
  });
  const more = (): MenuItem[] => [
    { label: "Copy as text", run: () => copyWord([t.date, t.vendor || t.description, signedMoney(t.amount_cents), t.category].join("\t")) },
    "-",
    { label: "Delete...", run: () => setGone(true), why: why ?? (t.source === "manual" ? null : "Statement lines stay. They can be changed or flagged") },
  ];
  const docs = linked.filter((e) => e.object_path);

  return (
    <Inspector label={t.vendor || t.description} foot={dirty || error ? (
      <div className="nx-ag-ffoot">
        {error && <p className="nx-danger" role="alert">{error}</p>}
        {dirty && <div className="nx-actions">{buttonOrder(<Button key="s" busy={busy} why={why} onClick={() => void save()}>Save</Button>, <Button key="c" onClick={() => { setForm(base); setError(null); }}>Put back</Button>)}</div>}
      </div>
    ) : undefined}>
      <Stage className="nx-ag-stage" label="Line"><Slip d={txnSlip(t, a)} /></Stage>
      <div className="nx-ag-head">
        <p className="nx-ag-bigm"><b>{signedMoney(t.amount_cents)}</b>{busy && <span className="nx-q nx-ag-line"><Mark name="ask" title="Saving" /> Saving</span>}</p>
        <p className="nx-q nx-ag-line">{[KIND[t.kind], t.status === "expected" ? "expected, not on a statement yet" : null, t.kind === "check" && !t.cleared_date ? "not cashed" : null, t.source === "manual" ? "entered by hand" : t.statement_id ? "from a statement" : null].filter(Boolean).join(", ")}.</p>
        {t.needs_review && <p className="nx-b5">Flagged: {t.review_note || "no reason given"}</p>}
        <div className="nx-actions">
          {docs[0] && <Button onClick={() => openDocument(a.client, docs[0]!.object_path!)}>Open the {docs[0].kind === "invoice" ? "invoice" : "file"}</Button>}
          {t.needs_review && <Button busy={busy} why={why ?? (hand ? null : "Pick it in the list first")} onClick={() => void act(key, () => updateTxn(a.client, t.id, { needs_review: false }), { done: "Flag taken off.", undo: { label: "Undo", run: () => void undoTxn(a, t, { needs_review: false }) } })}>Take the flag off</Button>}
          <ToolButton icon={IconDots} label="More" menu className="nx-ag-more" onClick={(e) => openMenu(e.currentTarget, more(), { label: "More" })} />
        </div>
      </div>
      <div className="nx-ag-body">
        {t.kind !== "transfer" && (
          <Section title="Subteam" className="nx-ag-sec" command={<span className={`nx-num nx-ag-w4 ${split.length && sum !== abs ? "nx-danger" : "nx-q"}`}>{split.length ? `${moneyText(sum)} of ${moneyText(abs)}` : ""}</span>}>
            {split.length === 0 && <p className={`nx-ag-nosplit ${needs ? "nx-b5" : "nx-q"}`}>{needs ? "No subteam yet." : "None. Money in does not need one."}</p>}
            {split.map((x, i) => (
              <ShareRow key={i} a={a} x={x} ro={ro} alone={split.length === 1} onChange={(v) => setSplit(split.map((y, j) => (j === i ? { ...y, ...v } : y)))} onRemove={() => setSplit(split.filter((_, j) => j !== i))} />
            ))}
            {!ro && (
              <div className="nx-ag-splitacts">
                <Command onClick={() => setSplit([...split, { project_id: split[0]?.project_id ?? a.pur.projects[0]?.id ?? null, subteam_id: "", amount_cents: Math.max(0, abs - sum) }])}>{split.length ? "Share with another" : "Pick a subteam"}</Command>
                {split.length > 1 && <Command onClick={() => { const parts = splitEvenly(abs, split.map(() => 1)); setSplit(split.map((y, i) => ({ ...y, amount_cents: parts[i]! }))); }}>Split evenly</Command>}
                {splitDirty && <span className="nx-ag-splitsave"><Button small busy={busy} why={why ?? bad} onClick={() => void saveSplit()}>Save the split</Button><Command onClick={() => setSplit(splitOfTxn(t))}>Put back</Command></span>}
              </div>
            )}
            {splitDirty && bad && <p className="nx-q nx-s12">{bad}.</p>}
            {t.allocation_basis && t.allocation_basis !== "manual" && <p className="nx-q nx-s12">Came from: {t.allocation_basis}.</p>}
          </Section>
        )}
        <Section title="Line" className="nx-ag-sec">
          <div className="nx-ag-fields">
            <Field label="Category">{ro ? <span className="nx-ag-fixed">{form.category}</span> : <Popup label="Category" value={form.category} width="100%" options={a.fin.categories.map((c) => ({ id: c.name, label: c.name }))} onChange={(category) => set({ category })} />}</Field>
            <div className="nx-ag-f2"><Field label="Date"><DateField value={form.date} onCommit={(d) => d && set({ date: d })} label="Date" allowEmpty={false} disabled={ro} /></Field><Field label="Amount"><TextField value={form.amount} disabled={ro} onChange={(amount) => set({ amount })} label="Amount" error={form.amount.trim() && typedCents(form.amount) === null ? "Not an amount" : null} /></Field></div>
            <div className="nx-ag-f2"><Field label="Kind"><Popup label="Kind" value={form.kind} disabled={ro} width="100%" options={ALL_KINDS.map((k) => ({ id: k, label: KIND[k] }))} onChange={(kind) => set({ kind })} /></Field><Field label="Account"><Popup label="Account" value={String(form.account_id)} disabled={ro} width="100%" options={a.fin.accounts.map((x) => ({ id: String(x.id), label: accountName(x) }))} onChange={(v) => set({ account_id: Number(v) })} /></Field></div>
            <Field label="Description"><TextField value={form.description} disabled={ro} onChange={(description) => set({ description })} label="Description" /></Field>
            <div className="nx-ag-f2"><Field label={t.amount_cents >= 0 ? "From" : "Vendor"}><TextField value={form.vendor} disabled={ro} onChange={(vendor) => set({ vendor })} label="Vendor" /></Field><Field label={form.kind === "check" ? "Check number" : "Reference"}><TextField value={form.reference} disabled={ro} onChange={(reference) => set({ reference })} label="Reference" /></Field></div>
            {form.kind === "check"
              ? <Field label="Cleared on" optional><DateField value={form.cleared_date || null} disabled={ro} onCommit={(d) => set({ cleared_date: d ?? "" })} label="Cleared on" /></Field>
              : <Field label="On a statement"><Popup label="On a statement" value={form.status} disabled={ro} width="100%" options={[{ id: "posted", label: "Posted" }, { id: "expected", label: "Expected" }]} onChange={(status) => set({ status })} /></Field>}
            <Field label="Notes" optional><TextArea value={form.notes} readOnly={ro} onChange={(notes) => set({ notes })} label="Notes" rows={2} /></Field>
            <Checkbox checked={form.needs_review} why={why} onChange={(needs_review) => set({ needs_review })}>Flag for a look</Checkbox>
            {form.needs_review && <TextField value={form.review_note} disabled={ro} onChange={(review_note) => set({ review_note })} placeholder="Why" label="Why it is flagged" />}
          </div>
        </Section>
        <Section title="Papers and parts" count={linked.length || undefined} className="nx-ag-sec" command={<Command why={why} busy={saving.has(`${key}:file`)} onClick={() => file.current?.click()}>Attach a file...</Command>}>
          <input ref={file} type="file" hidden accept={RECEIPT_TYPES.join(",")} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void act(`${key}:file`, () => attachDocument(a.client, t, f), { done: `Attached ${f.name}.` }); }} />
          {linked.length ? linked.map((e) => <EvidenceRow key={e.id} e={e} label="Detach" why={why} busy={saving.has(`${key}:${e.id}`)} onOpen={e.object_path ? () => openDocument(a.client, e.object_path!) : e.item_id ? () => go.part(e.item_id!) : undefined} onAct={() => attach(e, false)} />) : <p className="nx-q">Nothing attached. They explain a line and never add money.</p>}
          {could.length > 0 && <><h4 className="nx-q nx-s12 nx-ag-could">Same vendor or amount</h4>{could.map((e) => <EvidenceRow key={e.id} e={e} label="Attach" why={why} busy={saving.has(`${key}:${e.id}`)} onAct={() => attach(e, true)} />)}</>}
        </Section>
        <TxnHistory a={a} id={t.id} />
      </div>
      {gone && <ConfirmDialog title={`Delete ${t.vendor || t.description || "this line"}, ${moneyText(abs)}?`} confirm="Delete" destructive busy={busy} error={error} onClose={() => setGone(false)} onConfirm={() => void act(key, () => deleteTxn(a.client, t.id), { quiet: true }).then((r) => { if (r === true) { setGone(false); say("Deleted."); onGone(); } else setError(r); })}>Entered by hand. Its history stays.</ConfirmDialog>}
    </Inspector>
  );
}

function ShareRow({ a, x, onChange, onRemove, ro, alone }: { a: AgoraServices; x: TxnAllocation; onChange: (v: Partial<TxnAllocation>) => void; onRemove: () => void; ro: boolean; alone: boolean }) {
  const line = x.project_id && x.subteam_id ? lineFor(a.pur.budgets, x.project_id, x.subteam_id) : undefined;
  const team = a.pur.subteams.find((s) => s.id === x.subteam_id);
  const teams = subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, x.project_id);
  if (ro) return <div className="nx-ag-share nx-ro"><span className="nx-ag-sub">{team && <SubteamGlyph code={team.code} />}<span className="nx-cut">{[a.pur.projects.find((p) => p.id === x.project_id)?.car_code ?? "Team", team?.name].filter(Boolean).join(" ")}</span></span><span /><span className="nx-num">{moneyText(x.amount_cents)}</span></div>;
  return (
    <div className="nx-ag-share">
      <Popup small label="Car" value={x.project_id ?? "team"} options={[{ id: "team", label: "Team" }, ...a.pur.projects.map((p) => ({ id: p.id, label: p.car_code }))]} onChange={(v) => onChange({ project_id: v === "team" ? null : v })} />
      <Popup small label="Subteam" value={x.subteam_id || null} placeholder="Subteam" width="100%" options={teamOptions(teams.some((s) => s.id === x.subteam_id) || !team ? teams : [...teams, team])} onChange={(v) => onChange({ subteam_id: v })} />
      <CentsField small cents={x.amount_cents} allowEmpty={false} label="Share" onCommit={(c) => c !== null && onChange({ amount_cents: c })} />
      <ToolButton icon={IconX} size={14} label={alone ? "Clear" : "Remove"} onClick={onRemove} />
      {line && <span className={`nx-s12 nx-ag-shareleft ${remaining(line) < 0 ? "nx-danger" : "nx-q"}`}>{line.name}, {leftWords(remaining(line))}</span>}
    </div>
  );
}

function TxnHistory({ a, id }: { a: AgoraServices; id: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<FinanceEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let on = true;
    setError(null);
    fetchEvents(a.client, "transactions", String(id)).then((r) => on && setRows(r), (e: unknown) => on && setError(errText(e)));
    return () => { on = false; };
  }, [open, id, a.client, a.finAt]);
  return (
    <Section title="History" className="nx-ag-sec" command={<Command aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Command>}>
      {open && (error ? <p className="nx-q">{error}</p> : rows === null ? <p className="nx-q">Reading</p> : rows.length === 0 ? <p className="nx-q">No changes recorded.</p>
        : <ul className="nx-ag-hist">{rows.map((h) => <li key={h.id}><span className="nx-seltext">{h.field.startsWith("*") ? h.field.slice(1).replace(/_/g, " ") : `${h.field.replace(/_cents$/, "").replace(/_/g, " ")}, ${val(h.field, h.old_value)} to ${val(h.field, h.new_value)}`}</span><span className="nx-q nx-s12">{[h.actor_id && a.names?.get(h.actor_id), dateText(h.at, { time: true })].filter(Boolean).join(", ")}</span></li>)}</ul>)}
    </Section>
  );
}
const val = (f: string, v: string | null) => (v === null || v === "" ? "nothing" : f.endsWith("_cents") && /^-?\d+$/.test(v) ? moneyText(Number(v)) : v);

/** A check just written, a deposit, anything the statements do not have yet. */
export function NewLine({ a, onClose, onDone }: { a: AgoraServices; onClose: () => void; onDone: (id: number) => void }) {
  const checking = a.fin.accounts.find((x) => x.kind === "checking");
  const [f, setF] = useState<NewTxnForm>(() => ({ kind: "check", account_id: checking?.id ?? a.fin.accounts[0]?.id ?? 0, date: today(), amount: "", description: "", vendor: "", category: "Needs category", reference: "", cleared_date: "", project_id: a.pur.projects[0]?.id ?? "", subteam_id: "" }));
  const set = (p: Partial<NewTxnForm>) => setF({ ...f, ...p });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  useBusy("agora:newline", f.amount || f.description || f.vendor ? "A ledger line is not added yet" : null);
  const cents = f.amount.trim() ? typedCents(f.amount) : null;
  const why = a.off ?? (!cents ? "Type the amount" : !f.account_id ? "Pick the account" : null);
  const again = useLost<{ cents: number; date: string; account: number }, number>("t:new", {
    look: async (s) => (await fetchTransactions(a.client)).find((x) => !s.had.has(x.id) && x.source === "manual" && Math.abs(x.amount_cents) === s.what.cents && x.date === s.what.date && x.account_id === s.what.account)?.id ?? null,
    found: (id, w) => { void a.reload().then(() => { say(`It did arrive. ${moneyText(w.cents)} is in the ledger. Look at its split.`); onDone(id); }); },
  });
  const add = async () => {
    if (again.lost) return;
    again.clear();
    setBusy(true);
    setError(null);
    let id = 0;
    const had = ids(a.fin.txns);
    const r = await act("t:new", async () => { id = await addTxn(a.client, f); }, { quiet: true });
    setBusy(false);
    if (again.took(r, had, { cents: Math.abs(cents!), date: f.date, account: Number(f.account_id) })) return;
    if (r !== true) { setError(r); return; }
    say(`Added ${moneyText(Math.abs(cents!))}.`);
    onDone(id);
  };
  const cats = a.fin.categories.some((c) => c.name === f.category) ? a.fin.categories : [{ name: f.category, direction: "out" as const, description: "" }, ...a.fin.categories];
  return (
    <Inspector label="New line" className="nx-ag-form" foot={<div className="nx-ag-ffoot">{(error ?? again.text) && <p className="nx-danger" role="alert">{error ?? again.text}</p>}<div className="nx-actions">{buttonOrder(again.lost ? <span key="a">{again.button}</span> : <Button key="a" busy={busy} why={why} testId="line-add" onClick={() => void add()}>Add to the ledger</Button>, <Button key="c" onClick={onClose}>Cancel</Button>)}</div></div>}>
      <Stage className="nx-ag-stage" label="Line"><Slip d={{ title: f.vendor || f.description || "New line", vendor: [a.fin.accounts.find((x) => x.id === f.account_id)?.name, dateText(f.date)].filter(Boolean).join(", "), quantity: null, unit: null, extra: null, bare: true, total: cents === null ? null : Math.abs(cents), totalLabel: f.kind === "deposit" || f.kind === "credit" ? "In" : "Out", foot: f.kind === "check" && f.reference ? `Check ${f.reference}` : undefined }} /></Stage>
      <div className="nx-ag-head nx-ag-formhead"><h2 className="nx-h-obj">New line</h2><ToolButton icon={IconX} label="Close" onClick={onClose} /></div>
      <div ref={box} className="nx-ag-body nx-ag-fields" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <div className="nx-ag-f2"><Field label="Amount"><MoneyText value={f.amount} onChange={(amount) => set({ amount })} label="Amount" /></Field><Field label="Kind"><Popup label="Kind" value={f.kind} width="100%" options={(["check", "deposit", "withdrawal", "charge", "fee"] as const).map((k) => ({ id: k, label: KIND[k] }))} onChange={(kind) => set({ kind })} /></Field></div>
        <div className="nx-ag-f2"><Field label="Account"><Popup label="Account" value={f.account_id ? String(f.account_id) : null} placeholder="Account" width="100%" options={a.fin.accounts.map((x) => ({ id: String(x.id), label: accountName(x) }))} onChange={(v) => set({ account_id: Number(v) })} /></Field><Field label={f.kind === "check" ? "Written on" : "Date"}><DateField value={f.date} allowEmpty={false} onCommit={(d) => d && set({ date: d })} label="Date" /></Field></div>
        <Field label="What for"><TextField value={f.description} onChange={(description) => set({ description })} label="What for" /></Field>
        <div className="nx-ag-f2"><Field label={f.kind === "deposit" ? "From" : "Paid to"}><TextField value={f.vendor} onChange={(vendor) => set({ vendor })} label="Paid to or from" /></Field><Field label={f.kind === "check" ? "Check number" : "Reference"} optional><TextField value={f.reference} onChange={(reference) => set({ reference })} label="Reference" /></Field></div>
        <Field label="Category"><Popup label="Category" value={f.category} width="100%" options={cats.map((c) => ({ id: c.name, label: c.name }))} onChange={(category) => set({ category })} /></Field>
        {f.kind === "check" && <Field label="Cleared on" optional><DateField value={f.cleared_date || null} onCommit={(d) => set({ cleared_date: d ?? "" })} label="Cleared on" /></Field>}
        {f.kind !== "deposit" && <Field label="For" optional><div className="nx-ag-pick"><Popup label="Car" value={f.project_id || "team"} options={[{ id: "team", label: "Team" }, ...a.pur.projects.map((p) => ({ id: p.id, label: p.car_code }))]} onChange={(v) => set({ project_id: v === "team" ? "" : v })} /><Popup label="Subteam" value={f.subteam_id || null} placeholder="Subteam" width="100%" options={teamOptions(subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, f.project_id || null))} onChange={(subteam_id) => set({ subteam_id })} /></div></Field>}
        {f.kind === "check" && <p className="nx-q nx-s12">A check counts against what is free to spend as soon as it is written.</p>}
      </div>
    </Inspector>
  );
}
