import { useEffect, useMemo, useRef, useState } from "react";
import { IconBuildingBank, IconCash, IconCreditCard, IconHeartHandshake, IconPlus, IconScale, IconSchool, IconX, type TablerIcon } from "@tabler/icons-react";
import { Button, Checkbox, Command, ConfirmDialog, DataList, DateField, Empty, Facts, Inspector, NO_SELECTION, Popup, Section, TextArea, TextField, ToolButton, coldSelection, cx, dateText, handSelection, moneyText, only, plural, type Column, type DataListHandle, type ListGroup, type Selection, buttonOrder } from "../../kit";
import { ModuleBar, useBusy, useFocusOnShow } from "../../shell";
import { addBalance, deleteAccount, saveAccount } from "../../../modules/purchasing/finance/api";
import { closingsByCard } from "../../../modules/purchasing/finance/compute";
import { cardHeadroom, cardOwed, projectedBankBalance, reconcile, type Account, type AccountKind, type BalanceEntry, type ReconRow } from "../../../modules/purchasing/finance/ledger";
import { accountName } from "../model/accounts";
import { centsToInput, typedCents } from "../../../modules/purchasing/lib/money";
import { today } from "../../../modules/purchasing/lib/dates";
import type { PageProps } from "../View";
import { accountLines } from "../place";
import type { AgoraServices } from "../services";
import { act, say, useSaving } from "../act";
import { Frame } from "../parts/Frame";
import { Tile, Two } from "../parts/bits";
import { Field, MoneyText } from "../parts/fields";
import { StepLine, StripHead, type Point } from "../parts/charts";
import { signedMoney } from "../model/words";
import { differing, follow } from "../../projects/model/follow";

const KIND: Record<AccountKind, string> = { checking: "Bank account", credit_card: "Credit card", holding: "Holding", university: "University account", crowdfunding: "Crowdfunding" };
const ICON: Record<AccountKind, TablerIcon> = { checking: IconBuildingBank, credit_card: IconCreditCard, holding: IconCash, university: IconSchool, crowdfunding: IconHeartHandshake };
const ORDER: Record<AccountKind, number> = { checking: 0, credit_card: 1, holding: 2, university: 3, crowdfunding: 4 };

interface Row { x: Account; mine: BalanceEntry[]; latest: BalanceEntry | null; recon?: ReconRow; computed: number | null; headroom: ReturnType<typeof cardHeadroom> | null; owed: number | null; used: number }

function useRows(a: AgoraServices): Row[] {
  return useMemo(() => {
    const { fin } = a;
    const now = today();
    const closings = closingsByCard(fin);
    const recon = new Map(fin.accounts.flatMap((x) => reconcile(fin.txns, fin.balances, x)).map((r) => [r.entry.id, r]));
    return [...fin.accounts].sort((x, y) => ORDER[x.kind] - ORDER[y.kind] || x.id - y.id).map((x) => {
      const card = x.kind === "credit_card";
      const mine = fin.balances.filter((e) => e.account_id === x.id && e.measure === (card ? "available_credit" : "balance"));
      const latest = mine.at(-1) ?? null;
      const headroom = card ? cardHeadroom(fin.txns, x, now, closings[x.id] ?? [], fin.balances) : null;
      const rr = latest ? recon.get(latest.id) : undefined;
      const computed = card ? headroom!.remaining_cents : x.kind === "checking" ? (rr?.computed_cents ?? projectedBankBalance(fin.txns, fin.balances.filter((e) => e.confirmed), x, now).balance) : null;
      const used = fin.txns.filter((t) => t.account_id === x.id).length + fin.balances.filter((b) => b.account_id === x.id).length + fin.statements.filter((s) => s.account_id === x.id).length;
      return { x, mine, latest, recon: rr, computed, headroom, owed: card ? cardOwed(fin.txns, x, now) : null, used };
    });
  }, [a.fin]);
}

/** What each account says, what the ledger makes of it, and the accounts themselves. */
export function BalancesPage({ a, place, go, cold, stale, shown, setShown }: PageProps) {
  const listRef = useRef<DataListHandle>(null);
  const rows = useRows(a);
  const accounts = place.view === "accounts";
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const why = a.off ?? (a.can.editBooks ? null : "You can look at the books, not change them");
  const hits = rows.filter((r) => !q.trim() || `${accountName(r.x)} ${KIND[r.x.kind]} ${r.x.holder ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const groups = useMemo<ListGroup<Row>[]>(() => [{ id: "on", title: accounts ? "In use" : undefined, items: hits.filter((r) => r.x.active) }, { id: "off", title: "On hold", items: hits.filter((r) => !r.x.active) }].filter((g) => g.items.length) as ListGroup<Row>[], [hits, accounts]);
  const order = groups.flatMap((g) => g.items);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  useEffect(() => { if (!adding && sel.ids.size === 0 && order[0]) setSelRaw(coldSelection(String(order[0].x.id))); }, [order.length, adding]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const r = order.find((y) => String(y.x.id) === only(sel)) ?? null;
  const columns = useMemo<Column<Row>[]>(() => accounts ? [
    { id: "t", head: "", width: 40, cell: (y) => <Tile icon={ICON[y.x.kind]} /> },
    { id: "n", head: "Account", width: "flex", min: 150, cell: (y) => <Two a={accountName(y.x)} b={KIND[y.x.kind]} /> },
    { id: "h", head: "Holder", width: 130, hideBelow: 560, cell: (y) => <span className="nx-q nx-cut">{y.x.holder ?? ""}</span> },
    { id: "l", head: "Limit", width: 96, align: "end", hideBelow: 640, cell: (y) => <span className="nx-q nx-num">{moneyText(y.x.credit_limit_cents)}</span> },
    { id: "u", head: "Recorded", width: 86, align: "end", hideBelow: 480, cell: (y) => <span className="nx-q nx-num">{y.used || ""}</span> },
  ] : [
    { id: "t", head: "", width: 40, cell: (y) => <Tile icon={ICON[y.x.kind]} /> },
    { id: "n", head: "Account", width: "flex", min: 150, cell: (y) => <Two a={accountName(y.x)} b={y.x.kind === "credit_card" ? "Credit left this cycle" : KIND[y.x.kind]} /> },
    { id: "d", head: "Entered", width: 150, winWidth: 164, hideBelow: 560, cell: (y) => (y.latest ? <span className="nx-q nx-cut">{dateText(y.latest.as_of)}, {y.latest.confirmed ? y.latest.entered_by_name || "unknown" : <b className="nx-b5">not confirmed</b>}</span> : <span className="nx-q">Never</span>) },
    { id: "c", head: "Ledger says", width: 104, winWidth: 114, align: "end", hideBelow: 640, cell: (y) => <span className="nx-q nx-num">{moneyText(y.computed)}</span> },
    { id: "x", head: "", width: 126, winWidth: 140, align: "end", hideBelow: 860, cell: (y) => (y.recon?.difference_cents ? <span className="nx-b6 nx-num">{signedMoney(y.recon.difference_cents)} unexplained</span> : y.recon?.difference_cents === 0 ? <span className="nx-q">Ties out</span> : null) },
    { id: "b", head: "Balance", width: 112, winWidth: 120, align: "end", cell: (y) => <span className="nx-num nx-b5">{y.latest ? moneyText(y.latest.balance_cents) : <span className="nx-q nx-ag-w4">None yet</span>}</span> },
  ], [accounts]);
  const off = rows.filter((y) => y.recon?.difference_cents).length;
  const pts: Point[] = r ? r.mine.filter((e) => e.confirmed).map((e): Point => [e.as_of, e.balance_cents]) : [];
  return (
    <>
      <ModuleBar title="Balances" sub={stale ?? (accounts ? plural(rows.length, "account") : off ? `${off} ${off === 1 ? "does" : "do"} not tie out` : `${plural(rows.filter((y) => y.latest).length, "account")} entered`)}
        views={{ items: [{ id: "balances", label: "Balances", icon: IconScale }, { id: "accounts", label: "Accounts", icon: IconBuildingBank }], value: accounts ? "accounts" : "balances", onChange: (v) => { setAdding(false); go({ at: "balances", view: v === "accounts" ? v : undefined, sel: place.sel }); } }}
        commands={accounts ? <Button icon={IconPlus} why={why} onClick={() => setAdding(true)}>Add an account...</Button> : undefined}
        filter={{ value: q, onChange: setQ, placeholder: "Filter accounts", onLeave: () => listRef.current?.focus() }} inspector={{ shown: shown || adding, onChange: setShown }} />
      <Frame
        shown={shown || adding} stripId="chart" stripHeight={152}
        list={<div className="nx-ag-listwrap"><DataList ref={listRef} onOpen={() => setShown(true)} label="Balances" groups={groups} getId={(y) => String(y.x.id)} getLabel={(y) => y.x.name} describe={(y) => `${KIND[y.x.kind]}, ${y.latest ? moneyText(y.latest.balance_cents) : "no balance"}`} columns={columns} rowHeight={44} multi={false} pad={6} selection={adding ? NO_SELECTION : sel} onSelect={(s) => { setSelRaw(s); setAdding(false); go({ ...place, sel: only(s) ?? undefined }, { replace: true }); }} menu={(y) => [{ label: "Its ledger lines", run: () => go({ at: "ledger", view: accountLines(y.x.id) }) }, { label: accounts ? "Its balances" : "Change the account", run: () => go({ at: "balances", view: accounts ? undefined : "accounts", sel: String(y.x.id) }) }]} empty={rows.length ? <Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty action={<Button why={why} onClick={() => { go({ at: "balances", view: "accounts" }); setAdding(true); }}>Add an account...</Button>}>No accounts yet.</Empty>} /></div>}
        insp={adding ? <AccountForm a={a} row={null} why={why} onClose={() => setAdding(false)} onDone={() => setAdding(false)} /> : !r ? undefined : accounts ? <AccountForm key={r.x.id} a={a} row={r} why={why} onDone={() => setSelRaw(NO_SELECTION)} /> : <BalancePane key={r.x.id} a={a} r={r} why={why} hand={sel.hand} accounts={() => go({ at: "balances", view: "accounts", sel: String(r.x.id) })} openTxn={(id) => go({ at: "ledger", sel: String(id) })} />}
        strip={!accounts && r && pts.length > 1 ? (
          <div className="nx-ag-chart">
            <StripHead title={r.x.name} note={plural(pts.length, "confirmed entry", "confirmed entries")} />
            {<StepLine t0={pts[0]![0]} t1={today()} pts={pts} today={today()} zero={false} dots />}
          </div>
        ) : undefined}
      />
    </>
  );
}

function BalancePane({ a, r, why, hand, accounts, openTxn }: { a: AgoraServices; r: Row; why: string | null; hand: boolean; accounts: () => void; openTxn: (id: number) => void }) {
  const card = r.x.kind === "credit_card";
  const saving = useSaving();
  const key = `b:${r.x.id}`;
  const [amount, setAmount] = useState("");
  const [asOf, setAsOf] = useState<string | null>(today());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useBusy(`agora:balance:${r.x.id}`, amount.trim() ? "A balance is not saved" : null);
  const cents = amount.trim() ? typedCents(amount.replace(/\s/g, "")) : null;
  const autopay = card ? a.fin.txns.filter((t) => t.account_id === r.x.id && t.kind === "transfer" && t.status === "expected" && t.date >= today()).sort((x, y) => (x.date < y.date ? -1 : 1))[0] : undefined;
  const save = async () => {
    if (cents === null) { setError("That is not an amount."); return; }
    const v = card ? Math.abs(cents) : cents;
    setError(null);
    const res = await act(key, () => addBalance(a.client, { account_id: r.x.id, as_of: asOf ?? today(), balance_cents: v, measure: card ? "available_credit" : "balance", note: note.trim(), entered_by_name: a.me }), { quiet: true });
    if (res !== true) { setError(res); return; }
    say(`${r.x.name}, ${moneyText(v)} recorded.`);
    setAmount(""); setNote("");
  };
  const diff = cents !== null && r.computed !== null && !card ? cents - r.computed : null;
  const hist = r.mine.map((e, i) => ({ e, change: i ? e.balance_cents - r.mine[i - 1]!.balance_cents : null })).reverse();
  const h = r.headroom;
  const recon = new Map(reconcile(a.fin.txns, a.fin.balances, r.x).map((y) => [y.entry.id, y]));
  return (
    <Inspector label={r.x.name}>
      <div className="nx-ag-head nx-ag-headtop">
        <h2 className="nx-h-obj">{accountName(r.x)}</h2>
        <p className="nx-ag-bigm"><b>{r.latest ? moneyText(r.latest.balance_cents) : r.computed !== null ? moneyText(r.computed) : "No balance yet"}</b>{r.latest && <span className="nx-q">{card ? "left this cycle, " : ""}{dateText(r.latest.as_of)}</span>}</p>
        {h && h.limit_cents > 0 && <span className={cx("nx-ag-credit", h.level !== "ok" && "nx-warn")} role="img" aria-label={`${moneyText(h.used_cents)} of ${moneyText(h.limit_cents)} used`}><i style={{ width: `${Math.min(100, Math.max(0, h.fraction_used * 100))}%` }} /></span>}
        {h && <p className="nx-q">{moneyText(h.posted_cents)} posted{h.pending_cents ? ` and ${moneyText(h.pending_cents)} pending` : ""} of {moneyText(h.limit_cents)}{h.cycle_start ? `, since ${dateText(h.cycle_start)}` : ""}.</p>}
        {h?.level === "danger" && <p className="nx-danger nx-b5">At this cycle's limit. Charges will be refused until the statement closes.</p>}
        {h?.level === "warn" && <p className="nx-b5">Over 80 percent of this cycle's limit.</p>}
        {!card && r.recon?.difference_cents ? <p className="nx-b5">{signedMoney(r.recon.difference_cents)} the ledger does not explain.</p> : null}
      </div>
      <div className="nx-ag-body">
        <Section title={card ? "Credit left now" : "This week's balance"} className="nx-ag-sec">
          <div className="nx-ag-fields" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && amount.trim()) { e.preventDefault(); void save(); } }}>
            <div className="nx-ag-f2"><Field label={card ? "Available credit" : "Balance"}><MoneyText value={amount} onChange={(v) => { setAmount(v); setError(null); }} label={card ? "Available credit" : "Balance"} /></Field><Field label="As of"><DateField value={asOf} allowEmpty={false} onCommit={setAsOf} label="As of" /></Field></div>
            <Field label="Note" optional><TextField value={note} onChange={setNote} label="Note" /></Field>
            {diff !== null && <p className={diff ? "nx-b5" : "nx-q"}>{diff ? `${signedMoney(diff)} from what the ledger says.` : "The ledger says the same."}</p>}
            {error && <p className="nx-danger" role="alert">{error}</p>}
            <div className="nx-actions"><Button busy={saving.has(key)} why={why ?? (hand ? null : "Pick it in the list first") ?? (amount.trim() ? null : "Type the balance")} onClick={() => void save()}>Record it</Button></div>
          </div>
        </Section>
        <Facts rows={[
          !card && r.computed !== null ? ["Ledger says", moneyText(r.computed)] : null,
          card && r.owed !== null ? ["Still owed", moneyText(r.owed)] : null,
          autopay ? ["Autopay", <button key="a" type="button" className="nx-ag-link" onClick={() => openTxn(autopay.id)}>{moneyText(Math.abs(autopay.amount_cents))} around {dateText(autopay.date)}</button>] : null,
          card && h?.basis ? ["Checked", `PaymentNet, ${dateText(h.basis.as_of)}`] : null,
        ]} />
        <Section title="Every entry" count={hist.length} className="nx-ag-sec" command={<><Command onClick={accounts}>Change the account</Command>{hist.length > 8 && <Command onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all"}</Command>}</>}>
          {hist.length === 0 && <p className="nx-q">No entries. Each one is kept.</p>}
          <div className="nx-ag-bal">{hist.slice(0, all ? 400 : 8).map(({ e, change }) => {
            const rr = recon.get(e.id);
            return <div key={e.id}><span>{dateText(e.as_of)}</span><span className="nx-q nx-cut" data-tip={e.note || undefined}>{e.entered_by_name}{!e.confirmed ? ", not confirmed" : ""}{e.note ? `, ${e.note}` : ""}</span><span className="nx-q nx-num">{rr?.difference_cents ? <b className="nx-b5">{signedMoney(rr.difference_cents)}</b> : change ? signedMoney(change) : ""}</span><span className="nx-num">{moneyText(e.balance_cents)}</span></div>;
          })}</div>
        </Section>
      </div>
    </Inspector>
  );
}

const formOfAccount = (x: Account | null) => ({ name: x?.name ?? "", kind: x?.kind ?? ("holding" as AccountKind), last4: x?.last4 ?? "", holder: x?.holder ?? "", limit: centsToInput(x?.credit_limit_cents), notes: x?.notes ?? "", active: x?.active ?? true, project: x?.project_id ?? "" });
type AccountFields = ReturnType<typeof formOfAccount>;
const rowOfAccount = (f: AccountFields) => ({
  name: f.name.trim(), kind: f.kind, last4: f.last4 || null, holder: f.holder.trim() || null,
  credit_limit_cents: f.kind === "credit_card" && f.limit.trim() ? typedCents(f.limit) : null, notes: f.notes, active: f.active, project_id: f.project || null,
});

function AccountForm({ a, row, why, onClose, onDone }: { a: AgoraServices; row: Row | null; why: string | null; onClose?: () => void; onDone: () => void }) {
  const x = row?.x ?? null;
  // What the typing started from. A field nobody typed in takes the live value; only what was typed is sent.
  const [base0, setBase] = useState(() => formOfAccount(x));
  const [f0, setF] = useState(base0);
  const now = x ? follow(base0, f0, formOfAccount(x)) : { base: base0, d: f0, clash: [], moved: false };
  if (now.moved) { setBase(now.base); setF(now.d); }
  const { base, d: f } = now;
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(base);
  useBusy(`agora:account:${x?.id ?? "new"}`, dirty ? "An account is not saved" : null);
  const checking = a.fin.accounts.find((y) => y.kind === "checking");
  const used = row?.used ?? 0;
  const statements = x ? a.fin.statements.filter((s) => s.account_id === x.id) : [];
  const shift = !!x && x.kind !== f.kind && used > 0 && [x.kind, f.kind].some((k) => k === "checking" || k === "credit_card");
  const bad = !f.name.trim() ? "Name the account" : f.last4 && !/^\d{4}$/.test(f.last4) ? "Four digits, or none" : f.kind === "credit_card" && f.limit.trim() && typedCents(f.limit) === null ? "The limit cannot be read" : null;
  const save = async () => {
    const row = rowOfAccount(f);
    const sent = x ? differing(rowOfAccount(base), row) : row;
    if (!Object.keys(sent).length) { setF(base); return; }
    setBusy(true);
    setError(null);
    const r = await act(`acc:${x?.id ?? "new"}`, () => saveAccount(a.client, {
      id: x?.id, ...sent,
      ...(!x || base.kind !== f.kind ? { paid_from_account_id: f.kind === "credit_card" ? (x?.paid_from_account_id ?? checking?.id ?? null) : null } : {}),
    }), { quiet: true });
    setBusy(false);
    if (r !== true) { setError(r); return; }
    // Saved: from here the form follows the account again, as the server tidied it.
    if (x) setBase(f);
    say(x ? "Saved." : `Added ${f.name.trim()}.`);
    if (!x) onDone();
  };
  return (
    <Inspector label={x ? x.name : "New account"} className="nx-ag-form" foot={!x || dirty || error ? <div className="nx-ag-ffoot">{error && <p className="nx-danger" role="alert">{error}</p>}<div className="nx-actions">{buttonOrder(<Button key="s" busy={busy} why={why ?? (now.clash.length ? "Somebody else changed the same field. Put back shows theirs" : null) ?? (dirty ? bad : "Nothing changed")} onClick={() => void save()}>{x ? "Save" : "Add"}</Button>, x ? <Button key="c" onClick={() => { setF(base); setError(null); }}>Put back</Button> : <Button key="c" onClick={onClose}>Cancel</Button>)}</div></div> : undefined}>
      <div className="nx-ag-head nx-ag-headtop nx-ag-formhead"><h2 className="nx-h-obj">{x ? accountName(x) : "New account"}</h2>{onClose && <ToolButton icon={IconX} label="Close" onClick={onClose} />}</div>
      <div className="nx-ag-body nx-ag-fields">
        <Field label="Name"><TextField value={f.name} disabled={!!why} onChange={(name) => setF({ ...f, name })} label="Name" /></Field>
        <div className="nx-ag-f2"><Field label="Kind"><Popup label="Kind" value={f.kind} disabled={!!why} width="100%" options={(Object.keys(KIND) as AccountKind[]).map((k) => ({ id: k, label: KIND[k] }))} onChange={(kind) => setF({ ...f, kind })} /></Field><Field label="Last four digits" optional><TextField value={f.last4} disabled={!!why} maxLength={4} onChange={(v) => setF({ ...f, last4: v.replace(/\D/g, "") })} label="Last four digits" /></Field></div>
        <div className="nx-ag-f2"><Field label={f.kind === "credit_card" ? "Cardholder" : "Holder"} optional><TextField value={f.holder} disabled={!!why} onChange={(holder) => setF({ ...f, holder })} label="Holder" /></Field><Field label="Car"><Popup label="Car" value={f.project || "shared"} disabled={!!why} width="100%" options={[{ id: "shared", label: "Shared" }, ...a.pur.projects.map((p) => ({ id: p.id, label: p.car_code }))]} onChange={(v) => setF({ ...f, project: v === "shared" ? "" : v })} /></Field></div>
        {f.kind === "credit_card" && <Field label="Limit per cycle" optional><MoneyText value={f.limit} onChange={(limit) => setF({ ...f, limit })} label="Limit per cycle" /></Field>}
        <Field label="Notes" optional><TextArea value={f.notes} readOnly={!!why} onChange={(notes) => setF({ ...f, notes })} label="Notes" rows={2} /></Field>
        <Checkbox checked={f.active} why={why} onChange={(active) => setF({ ...f, active })}>In use</Checkbox>
        {shift && <p className="nx-b5">Changing the kind changes how its {plural(used, "recorded line")} count toward what is free to spend.</p>}
        <p className="nx-q nx-s12">Only the last four digits of a number are ever stored.{x?.kind === "credit_card" && x.paid_from_account_id ? ` Paid from ${a.fin.accounts.find((y) => y.id === x.paid_from_account_id)?.name}.` : ""}</p>
        {statements.length > 0 && <Section title="Statements" count={statements.length} className="nx-ag-sec"><div className="nx-ag-bal">{[...statements].reverse().slice(0, 24).map((s) => <div key={s.id}><span>{dateText(s.closing_date)}</span><span className="nx-q nx-cut">{s.source_file}</span><span /><span className="nx-num">{moneyText(s.ending_cents ?? s.net_charges_cents)}</span></div>)}</div></Section>}
        {x && <div className="nx-actions"><Button className={used || why ? undefined : "nx-danger"} why={why ?? (used ? `It has ${plural(used, "line, balance or statement", "lines, balances or statements")}. Take it out of use instead` : null)} onClick={() => setGone(true)}>Delete the account...</Button></div>}
        {x && used > 0 && <p className="nx-q nx-s12">It has {used} recorded, so it can be taken out of use, not deleted.</p>}
      </div>
      {gone && x && <ConfirmDialog title={`Delete ${x.name}?`} confirm="Delete" destructive busy={busy} error={error} onClose={() => setGone(false)} onConfirm={() => { setBusy(true); void act(`acc:${x.id}`, () => deleteAccount(a.client, x.id), { quiet: true }).then((r) => { setBusy(false); if (r === true) { setGone(false); say("Deleted."); onDone(); } else setError(r); }); }}>Nothing is recorded against it.</ConfirmDialog>}
    </Inspector>
  );
}
