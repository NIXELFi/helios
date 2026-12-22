import { useEffect, useMemo, useRef, useState } from "react";
import { IconX } from "@tabler/icons-react";
import { Button, Command, DateField, Inspector, OS, Popup, ReachLine, Stage, TextArea, TextField, ToolButton, buttonOrder, moneyText, readStored, writeStored } from "../../kit";
import { useBusy } from "../../shell";
import { addItems, can, subteamsOfCar, updateItem, type Item, type Priority } from "../../../modules/purchasing/lib/api";
import { centsToInput, typedCents } from "../../../modules/purchasing/lib/money";
import { VOTED_FIELDS } from "../../../modules/purchasing/lib/partRules";
import { countingVotes, lineFor, remaining } from "../../../modules/purchasing/lib/queue";
import { normalizeVendor } from "../../../modules/purchasing/finance/importers";
import type { NewRow } from "../../../modules/purchasing/lib/paste";
import type { AgoraServices } from "../services";
import { act, errText, say } from "../act";
import { draftFor, keepDraft, partDraft } from "../drafts";
import { setUi, type Ui } from "../ui";
import { ids, useLost } from "../lost";
import { putBack, writeParts, wroteBy, type Back } from "../undo";
import { patchBack, withTotal } from "../../../modules/purchasing/lib/partCells";
import { Slip, type SlipData } from "../parts/bits";
import { BudgetPick, Field, MoneyText } from "../parts/fields";
import { nowText } from "../model/words";
import { follow } from "../../projects/model/follow";

export interface Draft {
  title: string; quantity: string; unit: string; extra: string; vendor: string; link: string; part: string; car: string | null; team: string | null;
  why: string; need: string | null; priority: Priority; notes: string; funding: string;
}
/** Per account: on a shared PC the next person does not get this one's words. */
const keyOf = (uid: string | null) => `helios.next.draft.agora:new:${uid ?? ""}`;
export const emptyDraft = (car: string | null, team: string | null): Draft => ({ title: "", quantity: "1", unit: "", extra: "", vendor: "", link: "", part: "", car, team, why: "", need: null, priority: "Medium", notes: "", funding: "" });
const typed = (d: Draft) => !!(d.title.trim() || d.unit.trim() || d.vendor.trim() || d.link.trim() || d.why.trim() || d.notes.trim());

export function draftTotal(d: Pick<Draft, "quantity" | "unit" | "extra">): number | null {
  const q = Number(d.quantity.replace(/,/g, ""));
  const u = d.unit.trim() ? typedCents(d.unit) : null;
  if (u === null || !(q > 0)) return null;
  return Math.round(q * u) + (d.extra.trim() ? (typedCents(d.extra) ?? 0) : 0);
}
/** Checked before anything is sent: the first thing that is wrong, by field. */
export function draftProblem(d: Draft): { field: keyof Draft; text: string } | null {
  if (!d.title.trim()) return { field: "title", text: "Name the item" };
  if (d.quantity.trim() && !(Number(d.quantity.replace(/,/g, "")) > 0)) return { field: "quantity", text: "Not a quantity" };
  if (d.unit.trim() && (typedCents(d.unit) === null || typedCents(d.unit)! < 0)) return { field: "unit", text: "Not an amount" };
  if (d.extra.trim() && typedCents(d.extra) === null) return { field: "extra", text: "Not an amount" };
  if (!d.car || !d.team) return { field: "team", text: "Pick the subteam it is for" };
  return null;
}
export function rowOfDraft(d: Draft, vendors: Parameters<typeof normalizeVendor>[1]): NewRow {
  const row: NewRow = { title: d.title.trim(), priority: d.priority };
  if (d.quantity.trim()) row.quantity = Number(d.quantity.replace(/,/g, ""));
  const u = d.unit.trim() ? typedCents(d.unit) : null; if (u !== null) row.unit_price_cents = u;
  const x = d.extra.trim() ? typedCents(d.extra) : null; if (x !== null) row.tax_shipping_cents = x;
  if (d.vendor.trim()) row.vendor = normalizeVendor(d.vendor.trim(), vendors);
  if (d.link.trim()) row.product_url = d.link.trim();
  if (d.part.trim()) row.part_number = d.part.trim();
  if (d.why.trim()) row.justification = d.why.trim();
  if (d.need) row.needed_by = d.need;
  if (d.notes.trim()) row.notes = d.notes.trim();
  if (d.funding.trim()) row.funding_source = d.funding.trim();
  return row;
}
export const slipOfDraft = (d: Draft): SlipData => {
  const q = Number(d.quantity.replace(/,/g, ""));
  return { title: d.title, vendor: d.vendor || null, part: d.part, quantity: q > 0 ? q : null, unit: d.unit.trim() ? typedCents(d.unit) : null, extra: d.extra.trim() ? typedCents(d.extra) : null, total: draftTotal(d) };
};

const PRI: { id: Priority; label: string }[] = [{ id: "HIGH", label: "High" }, { id: "Medium", label: "Medium" }, { id: "Low", label: "Low" }];

/** The fields that are the same for a new request and an edit. */
function Fields({ a, d, set, problem, fixedTeam, first }: { a: AgoraServices; d: Draft; set: (p: Partial<Draft>) => void; problem: ReturnType<typeof draftProblem>; fixedTeam?: boolean; first: React.RefObject<HTMLInputElement> }) {
  const err = (f: keyof Draft) => (problem?.field === f ? problem.text : null);
  const [more, setMore] = useState(!!(d.part || d.extra || d.notes || d.funding || d.priority !== "Medium"));
  const offered = d.car ? subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, d.car).filter((s) => a.can.approve || can(a.caps, "purchasing.request", s.id)) : [];
  const fixed = d.vendor.trim() ? normalizeVendor(d.vendor.trim(), a.pur.vendors) : "";
  const known = useMemo(() => [...new Set(a.pur.items.map((i) => i.vendor).filter((v): v is string => !!v))].sort(), [a.pur.items]);
  const hint = d.vendor.trim().length > 1 && !known.includes(fixed) ? known.find((v) => v.toLowerCase().startsWith(d.vendor.trim().toLowerCase())) : undefined;
  const total = draftTotal(d);
  return (
    <>
      <Field label="Item" error={err("title")}><TextField ref={first} value={d.title} onChange={(title) => set({ title })} label="Item" data-t="request-item" /></Field>
      <div className="nx-ag-f3">
        <Field label="Quantity" error={err("quantity")}><TextField value={d.quantity} onChange={(quantity) => set({ quantity })} label="Quantity" inputMode="decimal" /></Field>
        <Field label="Each"><MoneyText value={d.unit} onChange={(unit) => set({ unit })} label="Each" /></Field>
        <Field label="Total"><output className="nx-b6 nx-num nx-ag-out">{total !== null ? moneyText(total) : <span className="nx-q nx-ag-w4">No price</span>}</output></Field>
      </div>
      <Field label="Vendor">
        <TextField value={d.vendor} onChange={(vendor) => set({ vendor })} label="Vendor" trailing={hint ? <button type="button" className="nx-ag-hintbtn nx-q" onMouseDown={(e) => e.preventDefault()} onClick={() => set({ vendor: hint })}>{hint}</button> : undefined} />
        {fixed && fixed !== d.vendor.trim() && <span className="nx-q nx-s12">Saved as {fixed}</span>}
      </Field>
      <Field label="Link" optional><TextField value={d.link} onChange={(link) => set({ link })} label="Link" /></Field>
      <Field label="Budget" error={err("team")}>
        {fixedTeam ? <span className="nx-ag-fixed">{[a.pur.projects.find((p) => p.id === d.car)?.car_code, a.pur.subteams.find((s) => s.id === d.team)?.name].filter(Boolean).join(" ")}</span>
          : <BudgetPick pur={a.pur} car={d.car} team={d.team} teams={offered} onCar={(car) => set({ car, team: car && subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, car).some((s) => s.id === d.team) ? d.team : null })} onTeam={(team) => set({ team })} />}
      </Field>
      <Field label="Why" optional><TextArea value={d.why} onChange={(why) => set({ why })} label="Why" rows={2} /></Field>
      <Field label="Needed by" optional><DateField value={d.need} onCommit={(need) => set({ need })} label="Needed by" /></Field>
      {more ? (
        <>
          <div className="nx-ag-f2">
            <Field label="Part number" optional><TextField value={d.part} onChange={(part) => set({ part })} label="Part number" /></Field>
            <Field label="Tax and shipping" optional error={err("extra")}><MoneyText value={d.extra} onChange={(extra) => set({ extra })} label="Tax and shipping" /></Field>
          </div>
          <div className="nx-ag-f2">
            <Field label="Priority"><Popup label="Priority" value={d.priority} options={PRI} onChange={(priority) => set({ priority })} width="100%" /></Field>
            <Field label="Funding" optional><TextField value={d.funding} onChange={(funding) => set({ funding })} label="Funding" /></Field>
          </div>
          <Field label="Notes" optional><TextArea value={d.notes} onChange={(notes) => set({ notes })} label="Notes" rows={2} /></Field>
        </>
      ) : <Command className="nx-ag-morefields" onClick={() => setMore(true)}>Part number, tax, priority, notes</Command>}
    </>
  );
}

/** Mod Enter saves, never sends: sending tells every exec, so it is always a ReachLine. */
const modEnter = (e: React.KeyboardEvent): boolean => {
  if (e.key !== "Enter" || !(OS === "mac" ? e.metaKey : e.ctrlKey)) return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
};

/** The part a lost answer was about, when it is there after all. */
export const addedAs = (i: Item, w: { title: string; car: string; team: string }, uid: string | null): boolean =>
  i.title.trim() === w.title && i.requester_id === uid && i.item_allocations.some((x) => x.project_id === w.car && x.subteam_id === w.team);

/** Who a sent request goes to, said before it is sent. */
export const approversText = (required: number): string =>
  `${required === 1 ? "One exec" : required === 2 ? "Two execs" : `${required} execs`} must approve. Every exec is told.`;

/**
 * A new request. Send for approval... is the filled button and opens a line that says who is told
 * (the one filled button allowed to reach people, because it only opens the line). The same facts
 * stand above the buttons, so the line is a quick yes. Save draft, and Mod Enter, keep it: yours, nobody is told.
 */
export function NewRequest({ a, seed, home, onDraft, onDone, onClose }: { a: AgoraServices; seed: Ui["seed"]; home: { car: string | null; team: string | null }; onDraft: (d: Draft | null) => void; onDone: (id: string | null) => void; onClose: () => void }) {
  const [d, setD] = useState<Draft>(() => {
    const base = emptyDraft(home.car, home.team);
    if (seed) return { ...base, title: seed.title ?? "", quantity: seed.quantity !== undefined ? String(seed.quantity) : "1", unit: centsToInput(seed.unit_price_cents ?? null), extra: centsToInput(seed.tax_shipping_cents ?? null), vendor: seed.vendor ?? "", link: seed.product_url ?? "", part: seed.part_number ?? "", car: seed.project ?? base.car, team: seed.subteam && a.can.ask.some((s) => s.id === seed.subteam) ? seed.subteam : base.team, why: seed.justification ?? "", priority: (seed.priority as Priority) ?? "Medium", notes: seed.notes ?? "", funding: seed.funding_source ?? "" };
    const kept = readStored<Partial<Draft> | null>(keyOf(a.uid), null);
    return kept && typeof kept === "object" ? { ...base, ...kept, car: kept.car ?? base.car, team: kept.team ?? base.team } : base;
  });
  // A copy never writes over words that are still kept for another request, and never clears them.
  const [keeps] = useState(() => !seed || !readStored<Partial<Draft> | null>(keyOf(a.uid), null));
  const keep = (x: Draft | null) => { if (keeps) writeStored(keyOf(a.uid), x); };
  const [problem, setProblem] = useState<ReturnType<typeof draftProblem>>(null);
  const [line, setLine] = useState(false);
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; first.current?.focus(); return () => { alive.current = false; onDraft(null); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onDraft(d); keep(typed(d) ? d : null); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  useBusy("agora:form", typed(d) ? "A request is not saved yet" : null);
  const set = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setProblem(null); };
  const total = draftTotal(d);
  const line_ = d.car && d.team ? lineFor(a.pur.budgets, d.car, d.team) : undefined;
  const same = d.title.trim() ? a.pur.items.find((i) => i.title.trim().toLowerCase() === d.title.trim().toLowerCase() && i.item_allocations.some((x) => x.subteam_id === d.team && x.project_id === d.car) && !["DENIED", "CANCELLED"].includes(i.status)) : undefined;

  const again = useLost<{ title: string; car: string; team: string; ready: boolean }, string>("agora:new", {
    look: async (s) => (await a.read()).items.find((i) => !s.had.has(i.id) && addedAs(i, s.what, a.uid))?.id ?? null,
    found: (id, w) => {
      // The words on screen may be another request's by now.
      if (d.title.trim() === w.title) keep(null);
      say(`It did arrive. ${w.title} is ${w.ready ? "waiting for votes" : "saved, not sent"}.`);
      if (alive.current) onDone(id);
    },
  });
  const go = async (ready: boolean) => {
    if (again.lost || busy) return;
    const bad = draftProblem(d);
    if (bad) { setProblem(bad); setLine(false); return; }
    again.clear();
    setBusy(ready ? "send" : "save");
    setError(null);
    let id: string | null = null;
    const had = ids(a.pur.items);
    const r = await act("agora:new", async () => { id = (await addItems(a.client, d.car!, d.team!, [rowOfDraft(d, a.pur.vendors)], ready))[0] ?? null; }, { quiet: true });
    if (again.took(r, had, { title: d.title.trim(), car: d.car!, team: d.team!, ready })) { setBusy(null); setLine(false); return; }
    if (r !== true) { setBusy(null); setError(r); return; }
    keep(null);
    say(ready ? `${d.title.trim()} is waiting for votes.` : `Saved ${d.title.trim()}. It is not sent.`);
    if (alive.current) { setBusy(null); onDone(id); }
  };
  const over = line_ && total !== null && remaining(line_) - total < 0 ? total - remaining(line_) : null;
  return (
    <Inspector label="New request" className="nx-ag-form" foot={
      <div className="nx-ag-ffoot">
        {line ? (
          <ReachLine commit="Send" testId="send-request" busy={busy === "send"} error={error} why={a.off} onClose={() => { setLine(false); setError(null); }} onCommit={() => void go(true)}>
            <b className="nx-b6">{d.quantity && d.quantity !== "1" ? `${d.quantity} ` : ""}{d.title.trim()}</b>{total !== null ? `, ${moneyText(total)}` : ", no price yet"}. {approversText(a.rule.required)}
            {over !== null && <span className="nx-danger nx-block">{moneyText(over)} over the budget.</span>}
          </ReachLine>
        ) : (
          <>
            {(error ?? again.text) && <p className="nx-danger" role="alert">{error ?? again.text}</p>}
            {same && !again.lost && <p className="nx-q nx-s12">Already on the list: {same.code}, {nowText(same, a.pur.approvals, a.rule).toLowerCase()}.</p>}
            {!again.lost && (
              <p className="nx-q nx-s12" data-t="send-facts">
                {total !== null ? `${moneyText(total)}. ` : "No price yet. "}{approversText(a.rule.required)}
                {over !== null && <span className="nx-danger nx-block">{moneyText(over)} over the budget.</span>}
              </p>
            )}
            <div className="nx-actions">
              {again.lost ? again.button : buttonOrder(
                <Button key="a" kind="filled" testId="send-open" why={a.off} onClick={() => { const bad = draftProblem(d); if (bad) setProblem(bad); else { setError(null); setLine(true); } }}>Send for approval...</Button>,
                <Button key="s" testId="request-save" keys="Mod+Enter" busy={busy === "save"} why={a.off} onClick={() => void go(false)}>Save draft</Button>,
              )}
            </div>
          </>
        )}
      </div>
    }>
      <Stage className="nx-ag-stage" label="Request"><Slip d={slipOfDraft(d)} /></Stage>
      <div className="nx-ag-head nx-ag-formhead"><h2 className="nx-h-obj">New request</h2><ToolButton icon={IconX} label="Close" tip={typed(d) ? (keeps ? "Close, keeps what you typed" : "Close without keeping this copy") : "Close"} onClick={onClose} /></div>
      <div className="nx-ag-body nx-ag-fields" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } else if (modEnter(e)) { if (!line && !a.off) void go(false); } }}>
        <Fields a={a} d={d} set={set} problem={problem} first={first} />
        {typed(d) && <Command onClick={() => { setD(emptyDraft(d.car, d.team)); again.clear(); setProblem(null); first.current?.focus(); }}>Clear</Command>}
      </div>
    </Inspector>
  );
}

export const draftOf = (i: Item): Draft => ({
  title: i.title, quantity: i.quantity === null ? "" : String(i.quantity), unit: centsToInput(i.unit_price_cents), extra: centsToInput(i.tax_shipping_cents), vendor: i.vendor ?? "", link: i.product_url, part: i.part_number,
  car: i.item_allocations[0]?.project_id ?? null, team: i.item_allocations[0]?.subteam_id ?? null, why: i.justification, need: i.needed_by, priority: i.priority, notes: i.notes, funding: i.funding_source ?? "",
});
/** Only what was typed since `b`, as the update_item patch. Never against the live part: its other fields are not this hand's. */
export function patchOfDraft(b: Draft, d: Draft, vendors: Parameters<typeof normalizeVendor>[1]): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  if (d.title.trim() !== b.title) p.title = d.title.trim();
  if (d.quantity !== b.quantity) p.quantity = d.quantity.trim() ? Number(d.quantity.replace(/,/g, "")) : null;
  if (d.unit !== b.unit) p.unit_price_cents = d.unit.trim() ? typedCents(d.unit) : null;
  if (d.extra !== b.extra) p.tax_shipping_cents = d.extra.trim() ? typedCents(d.extra) : null;
  if (d.vendor !== b.vendor) p.vendor = d.vendor.trim() ? normalizeVendor(d.vendor.trim(), vendors) : "";
  if (d.link !== b.link) p.product_url = d.link.trim();
  if (d.part !== b.part) p.part_number = d.part.trim();
  if (d.why !== b.why) p.justification = d.why.trim();
  if (d.need !== b.need) p.needed_by = d.need;
  if (d.priority !== b.priority) p.priority = d.priority;
  if (d.notes !== b.notes) p.notes = d.notes.trim();
  if (d.funding !== b.funding) p.funding_source = d.funding.trim();
  return p;
}

/**
 * The form beside a part that goes on living. A field nobody typed in takes the
 * live value. One that was typed keeps what was typed, and is a clash when the
 * part has another value there than when the typing began.
 */
export const followDraft = (base: Draft, d: Draft, live: Draft) => follow(base, d, live);
const NAME: Record<keyof Draft, string> = { title: "Item", quantity: "Quantity", unit: "Price", extra: "Tax and shipping", vendor: "Vendor", link: "Link", part: "Part number", car: "Car", team: "Subteam", why: "Why", need: "Needed by", priority: "Priority", notes: "Notes", funding: "Funding" };
const isWas = (v: string | null): string => (v && v.trim() ? v : "empty");
export const NOT_SAVED = "Could not look first, so nothing was saved.";
const PICK = "Say which one stays first";

/** What was typed over a part and not saved: with what the typing began from. */
interface PartDraft { base: Draft; d: Draft }

/** The fields of a part that exists. On one that waits for votes, the change says it restarts them. */
export function EditRequest({ a, item, onClose }: { a: AgoraServices; item: Item; onClose: () => void }) {
  // What is known of the part: the list's row, or what the look before a save answered when that is newer.
  const [from, setFrom] = useState(item);
  const [seen, setSeen] = useState({ item, approvals: a.pur.approvals });
  if (from !== item) { setFrom(item); setSeen({ item, approvals: a.pur.approvals }); }
  const live = from !== item ? { item, approvals: a.pur.approvals } : seen;
  // Another part was looked at in between: what was typed here is still there.
  const own = partDraft(item.id);
  const [kept] = useState(() => draftFor<PartDraft>(own));
  const [base0, setBase] = useState<Draft>(() => kept?.base ?? draftOf(item));
  const [d0, setD] = useState<Draft>(kept?.d ?? base0);
  const followed = followDraft(base0, d0, draftOf(live.item));
  if (followed.moved) { setBase(followed.base); setD(followed.d); }
  const { base, d, clash } = followed;
  const [problem, setProblem] = useState<ReturnType<typeof draftProblem>>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  // Come back to through the list: the keys stay there.
  useEffect(() => { if (!kept) first.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // Typing in it opens it for good: typed back to what it was, the fields stay.
  const set = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setProblem(null); setUi({ edit: item.id }); };
  const close = () => { keepDraft(own, null); if (alive.current) onClose(); };
  let patch: Record<string, unknown> = {};
  try { patch = patchOfDraft(base, d, a.pur.vendors); } catch { /* checked below */ }
  const keys = Object.keys(patch);
  const votesOf = (x: typeof live) => (x.item.status === "READY" ? countingVotes(x.item, x.approvals, a.rule).length : 0);
  const votes = votesOf(live);
  const voted = keys.some((k) => VOTED_FIELDS.has(k));
  const restarts = votes > 0 && voted;
  const changed = keys.length > 0 || !!draftProblem(d);
  useEffect(() => { keepDraft(own, changed ? { base, d } satisfies PartDraft : null); }, [own, changed, JSON.stringify(base), JSON.stringify(d)]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const bad = draftProblem(d);
    if (bad) { setProblem(bad); return; }
    if (!keys.length) { close(); return; }
    if (clash.length || busy) return;
    setBusy(true);
    setError(null);
    // The list may be a minute old. What the person read here must still be so.
    let fresh: typeof live | null;
    try {
      const r = await a.read();
      const now = r.items.find((i) => i.id === item.id);
      fresh = now ? { item: now, approvals: r.approvals } : null;
    } catch {
      setBusy(false);
      setError(NOT_SAVED);
      return;
    }
    if (!fresh) { setBusy(false); setError("It is gone, so nothing was saved."); return; }
    const now = followDraft(base, d, draftOf(fresh.item));
    const more = votesOf(fresh);
    if (now.clash.length || (voted && more > votes)) {
      setSeen(fresh);
      setBusy(false);
      setError(now.clash.length ? "It changed just now. Nothing was saved." : "A vote came in just now. Nothing was saved.");
      return;
    }
    const sent = withTotal(fresh.item, patchOfDraft(now.base, now.d, a.pur.vendors));
    if (!Object.keys(sent).length) { setBusy(false); say(`${fresh.item.title} has that already.`); close(); return; }
    const back: Back = { item: fresh.item, patch: patchBack(fresh.item, sent), wrote: sent };
    const drops = more > 0 && Object.keys(sent).some((k) => VOTED_FIELDS.has(k));
    const r = await act(item.id, async () => { back.wrote = wroteBy(sent, await updateItem(a.client, item.id, sent)); }, { quiet: true });
    setBusy(false);
    if (r !== true) { setError(r); if (!alive.current) say(`${fresh.item.title}: ${r}`, "error"); return; }
    say(`Saved ${now.d.title.trim()}.${drops ? " Its votes start over." : ""}`, "plain", drops ? undefined : { label: "Undo", run: () => void putBack([back], writeParts) });
    close();
  };
  const commit = <Button key="s" kind={restarts ? "plain" : "filled"} busy={busy} why={a.off ?? (keys.length ? (clash.length ? PICK : null) : "Nothing changed")} onClick={() => void save().catch((e) => { setBusy(false); setError(errText(e)); })}>{restarts ? "Save and restart the votes" : "Save"}</Button>;
  return (
    <Inspector label={`Edit ${item.title}`} className="nx-ag-form" foot={
      <div className="nx-ag-ffoot">
        {clash.map((k) => (
          <p key={k} className="nx-b5" role="status">
            {NAME[k]} is {isWas(draftOf(live.item)[k])} now, it was {isWas(base[k])}. <Command onClick={() => { set({ [k]: draftOf(live.item)[k] }); setError(null); }}>Keep theirs</Command> <Command onClick={() => { setBase((x) => ({ ...x, [k]: draftOf(live.item)[k] })); setError(null); }}>Use mine</Command>
          </p>
        ))}
        {restarts && <p className="nx-b5">Changing this restarts approval, {votes} of {a.rule.required} so far.</p>}
        {error && <p className="nx-danger" role="alert">{error}</p>}
        <div className="nx-actions">{buttonOrder(commit, <Button key="c" onClick={close}>{keys.length ? "Cancel" : "Close"}</Button>)}</div>
      </div>
    }>
      <Stage className="nx-ag-stage" label="Request"><Slip d={{ ...slipOfDraft(d), foot: item.code }} /></Stage>
      <div className="nx-ag-head nx-ag-formhead"><h2 className="nx-h-obj">Edit</h2><ToolButton icon={IconX} label="Close" onClick={close} /></div>
      <div className="nx-ag-body nx-ag-fields" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } else if (modEnter(e)) { if (!busy && !a.off && keys.length && !clash.length && !restarts) void save(); } }}>
        <Fields a={a} d={d} set={set} problem={problem} fixedTeam first={first} />
      </div>
    </Inspector>
  );
}
