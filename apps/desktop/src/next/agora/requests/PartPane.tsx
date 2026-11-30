import { useEffect, useState } from "react";
import { IconCheck, IconDots, IconX } from "@tabler/icons-react";
import {
  Button, Command, Face, Facts, Inspector, Mark, PersonChip, Quote, Section, Stage, ToolButton, cx, dateText, dueText, moneyText, openMenu, plural, type MenuAction,
} from "../../kit";
import { STATUS_LABEL, fetchItemEvents, itemCost, trackingUrl, type Item, type ItemEvent } from "../../../modules/purchasing/lib/api";
import { canEditPart, statusOptions } from "../../../modules/purchasing/lib/partRules";
import { budgetShares, countingVotes, remaining, waitingQueue } from "../../../modules/purchasing/lib/queue";
import { partPrice } from "../../../modules/purchasing/lib/orderSplit";
import { openExternal } from "../../../modules/purchasing/finance/api";
import { linkHref } from "../../../modules/purchasing/lib/links";
import type { AgoraServices } from "../services";
import { errText, useSaving } from "../act";
import { setMark, useBallot, whyNotVote, afterOf, retryMark } from "../votes/ballot";
import { copyText, copyToNew, partMenu, putStatus } from "../verbs";
import { openLine, setUi } from "../ui";
import { Lines } from "../parts/Lines";
import { OutLink, OverMark, Slip, SubteamChip, lineLabel, slipOf } from "../parts/bits";
import { daysLate, inText, dueWord, eventText, leftWords, qtyText } from "../model/words";
import { OrderBlock } from "../order/OrderBlock";

export interface PartPaneProps {
  a: AgoraServices;
  item: Item;
  at: "requests" | "team" | "all" | "votes" | "order" | "orders";
  /** False while the selection is only restored: nothing is armed. */
  hand: boolean;
  onAway?: (i: Item) => void;
  away?: boolean;
  go: { showInAll: (i: Item) => void; openTxn: (id: number) => void; budget: (key: string) => void };
  order?: readonly Item[];
  /** After a mark with the mouse: the list has the keyboard again, so Y, N and the arrows go on. */
  onMarked?: () => void;
}

function stateLine(i: Item, a: AgoraServices): string {
  const n = countingVotes(i, a.pur.approvals, a.rule).length;
  const who = (id: string | null | undefined) => (id ? a.names?.get(id) : undefined);
  const no = a.pur.approvals.find((x) => x.item_id === i.id && x.decision === "deny");
  switch (i.status) {
    case "PLANNED": return "Not sent.";
    case "READY": {
      const w = waitingQueue([i], [], null, Date.now())[0]!;
      const d = Math.floor(w.hours / 24);
      return `${i.ready_at ? (d >= 1 ? `Waiting ${plural(d, "day")}. ` : "Sent today. ") : ""}${n} of ${plural(a.rule.required, "vote")}.`;
    }
    case "APPROVED": return "Approved, ready to order.";
    case "ORDERED": case "BACKORDERED": {
      const l = daysLate(i);
      return `${STATUS_LABEL[i.status]}${i.ordered_at ? ` ${inText(i.ordered_at)}` : ""}${l ? `, ${plural(l, "day")} late` : i.est_delivery ? `, arrives ${dueWord(i.est_delivery)}` : i.tracking_number ? "" : ", no tracking yet"}.`;
    }
    case "SHIPPED": { const l = daysLate(i); return l ? `Shipped, ${plural(l, "day")} late.` : i.est_delivery ? `Shipped, arrives ${dueWord(i.est_delivery)}.` : "Shipped."; }
    case "DELIVERED": return `Delivered${i.delivered_at ? ` ${inText(i.delivered_at)}` : ""}. Not received yet.`;
    case "RECEIVED": case "RECONCILED": return `Received${i.received_at ? ` ${inText(i.received_at)}` : ""}.${i.status === "RECONCILED" ? " Matched to its charge." : ""}`;
    case "DENIED": return `Declined${who(no?.user_id) ? ` by ${who(no?.user_id)}` : ""}.`;
    case "CANCELLED": return "Cancelled.";
    case "HAVE": return "Already have it.";
  }
}

/** One part: the slip, what can be done now, the words people wrote, the facts. */
export function PartPane({ a, item: i, at, hand, onAway, away, go, order = [], onMarked }: PartPaneProps) {
  const saving = useSaving();
  const ballot = useBallot();
  const busy = saving.has(i.id);
  const own = i.requester_id !== null && i.requester_id === a.uid;
  const off = a.off;
  const shares = budgetShares(i, a.pur.budgets);
  const team = (id: string) => a.pur.subteams.find((s) => s.id === id);
  const car = (id: string) => a.pur.projects.find((p) => p.id === id)?.car_code;
  const cold = hand ? null : "Pick it in the list first";
  const track = i.tracking_number ? trackingUrl(i.carrier, i.tracking_number) : "";
  const votes = a.pur.approvals.filter((x) => x.item_id === i.id);
  const yes = countingVotes(i, a.pur.approvals, a.rule);
  const mark = ballot.marks.get(i.id);
  const result = ballot.results.get(i.id);
  const noVote = whyNotVote(i, a.uid, a.rule.selfCounts);
  const mine = votes.find((v) => v.user_id === a.uid);
  const after = at === "votes" && i.status === "READY" ? afterOf(i, order, ballot.marks, a.pur.budgets) : null;
  const price = partPrice(i);
  const more = (
    <ToolButton icon={IconDots} label="More" menu className="nx-ag-more" onClick={(e) => openMenu(e.currentTarget, [
      at === "votes" && a.can.override && i.status === "READY" && { label: "Approve without a second vote...", run: () => openLine({ kind: "alone", ids: [i.id] }), why: off },
      at === "votes" && "-",
      ...partMenu(a, [i], go),
    ], { label: "More" })} />
  );

  const acts = (() => {
    if (at === "votes" && i.status === "READY" && !result?.ok) {
      const why = off ?? cold ?? noVote;
      return (
        <>
          <Button testId="approve" icon={IconCheck} aria-pressed={mark === "yes"} className="nx-ag-vote" why={why} keys="Y" onClick={(e) => { if (result) retryMark(i.id); setMark(i.id, mark === "yes" ? null : "yes"); if (e.detail > 0) onMarked?.(); }}>Approve</Button>
          <Button testId="deny" icon={IconX} aria-pressed={mark === "no"} className="nx-ag-vote" why={why} keys="N" onClick={(e) => { if (result) retryMark(i.id); setMark(i.id, mark === "no" ? null : "no"); if (e.detail > 0) onMarked?.(); }}>Decline</Button>
          {more}
        </>
      );
    }
    const canSend = statusOptions(a.caps, i).includes("READY") && i.status === "PLANNED";
    const canHave = statusOptions(a.caps, i).includes("RECEIVED") && ["ORDERED", "SHIPPED", "DELIVERED", "BACKORDERED"].includes(i.status) && (own || i.status === "DELIVERED" || at === "orders");
    return (
      <>
        {i.status === "PLANNED" && canEditPart(a.caps, i) && <Button kind="filled" why={off ?? cold} onClick={() => setUi({ edit: i.id })}>Edit</Button>}
        {canSend && <Button testId="send" why={off ?? cold} onClick={() => openLine({ kind: "send", ids: [i.id] })}>Send for approval...</Button>}
        {i.status === "DENIED" && own && <Button kind="filled" why={off ?? cold} onClick={() => copyToNew(a, i)}>Copy to a new request</Button>}
        {i.status === "DENIED" && own && onAway && !away && <Button onClick={() => onAway(i)}>Put away</Button>}
        {i.status === "READY" && statusOptions(a.caps, i).includes("PLANNED") && <Button why={off ?? cold} onClick={() => openLine({ kind: "takeback", ids: [i.id] })}>Take it back...</Button>}
        {i.status === "APPROVED" && a.can.order && linkHref(i.product_url) && <Button onClick={() => openExternal(linkHref(i.product_url)!)}>Open product page</Button>}
        {i.status === "APPROVED" && a.can.order && <Button testId="record-order" why={off ?? cold} onClick={() => setUi({ order: { ids: [i.id], asOrder: true } })}>Record order...</Button>}
        {canHave && <Button busy={busy} why={off ?? cold} onClick={() => void putStatus(a, [i], "RECEIVED")}>{own ? "I have it" : "Received"}</Button>}
        {track && <Button onClick={() => openExternal(track)}>Track it</Button>}
        {i.tracking_number && !track && <Button onClick={() => void copyText(i.tracking_number, "Copied the tracking number.")}>Copy tracking number</Button>}
        {more}
      </>
    );
  })();

  return (
    <Inspector label={i.title}>
      <Stage label="Request" className="nx-ag-stage"><Slip d={slipOf(i)} /></Stage>
      <div className="nx-ag-head">
        <h2 className="nx-h-obj nx-seltext">{i.title}</h2>
        <p className="nx-q nx-ag-line">{busy ? <><Mark name="ask" title="Saving" /> Saving</> : stateLine(i, a)}</p>
        {at === "votes" && result && !result.ok && <p className="nx-danger nx-ag-line" role="alert">{result.lost ? "No answer from the server. Your vote may or may not be counted." : `Not sent. ${result.text}`}</p>}
        {at === "votes" && result?.ok && <p className="nx-ag-line nx-b5">{result.status === "APPROVED" ? "Your vote approved it. It is on To order." : result.status === "DENIED" ? "You declined it. Whoever asked is told." : "Your vote is in. It waits for another."}</p>}
        {at === "votes" && noVote && <p className="nx-q nx-ag-line">{noVote}.</p>}
        {at === "votes" && mine && !result && <p className="nx-q nx-ag-line">You {mine.decision === "approve" ? "approved" : "declined"} it {inText(mine.at)}. Sending again replaces that.</p>}
        {after?.line && after.after < 0 && <p className="nx-danger nx-b5 nx-ag-line nx-ag-onr"><OverMark />{moneyText(-after.after)} over {lineLabel(after.line)}.</p>}
        {ballot.lifted.has(i.id) && <p className="nx-b5 nx-ag-line">{ballot.lifted.get(i.id)}.</p>}
        {cold && !off && at !== "all" && <p className="nx-q nx-ag-line">Press Enter or click it in the list to act on it.</p>}
        <div className="nx-actions">{acts}</div>
      </div>
      <Lines ids={[i.id]} />
      <div className="nx-ag-body">
        {i.justification && <Quote face={<Face name={i.requester_name || "?"} size={24} />} text={i.justification} who={i.requester_name || "Imported"} when={dateText(i.created_at)} />}
        {i.status === "DENIED" && (i.denied_reason || votes.some((v) => v.decision === "deny" && v.note)) && (() => {
          const no = votes.find((v) => v.decision === "deny");
          const w = (no && a.names?.get(no.user_id)) || "An exec";
          return <Quote face={<Face name={w} size={24} />} text={i.denied_reason || no?.note} who={w} when={no ? dateText(no.at) : ""} />;
        })()}
        {votes.filter((v) => v.decision === "approve" && v.note).map((v) => { const w = a.names?.get(v.user_id) ?? "An exec"; return <Quote key={v.user_id} face={<Face name={w} size={24} />} text={v.note} who={w} when={dateText(v.at)} />; })}
        {i.notes && i.notes !== i.denied_reason && <p className="nx-seltext nx-ag-notes"><span className="nx-q">Notes </span>{i.notes}</p>}
        {at === "orders" && <OrderBlock a={a} item={i} />}
        <Facts rows={[
          at === "votes" && a.taxPct !== null && i.actual_total_cents === null && price > 0 ? ["With tax", `About ${moneyText(itemCost(i) + Math.round((price * a.taxPct) / 100))} at ${a.taxPct} percent${i.tax_shipping_cents !== null ? ", if the estimate has none" : ""}`] : null,
          ["Link", i.product_url ? <OutLink url={i.product_url} /> : null],
          ["Order", i.vendor_order_id],
          ["Tracking", i.tracking_number ? `${i.carrier} ${i.tracking_number}`.trim() : null],
          ["Paid with", [i.payment_method, i.paid_by && `by ${i.paid_by}`].filter(Boolean).join(", ")],
          ...shares.map((s) => ["Budget", (
            <span key={s.subteamId} className="nx-ag-bud">
              {s.line ? <button type="button" className="nx-ag-link" onClick={() => go.budget(s.line!.budget_line_id ?? s.line!.name)}><SubteamChip s={{ code: team(s.subteamId)?.code ?? "", name: lineLabel(s.line) }} /></button> : <SubteamChip s={team(s.subteamId)} note={car(s.projectId)} />}
              <span className={cx("nx-s12", s.line && remaining(s.line) < 0 ? "nx-danger" : "nx-q")}>{s.line ? leftWords(remaining(s.line)) : "No budget line"}{shares.length > 1 ? `, ${moneyText(s.cents)} of this` : ""}</span>
            </span>
          )] as const),
          ["Funding", i.funding_source || null],
          ["Priority", i.priority === "HIGH" ? "High" : i.priority === "Low" ? "Low" : null],
          ["Needed", i.needed_by ? dueText(i.needed_by).replace(/ late$/, " ago") : null],
          ["Votes", yes.length ? <span className="nx-ag-chips">{yes.map((v) => <PersonChip key={v.user_id} name={a.names?.get(v.user_id) ?? "An exec"} />)}</span> : i.status === "READY" ? "None yet" : null],
          ["Asked by", i.requester_name ? <PersonChip name={i.requester_name} /> : "Imported"],
          ["Request", `${i.code}, ${qtyText(i)}`],
        ]} />
        <History a={a} id={i.id} stamp={`${i.status}${itemCost(i)}`} />
      </div>
    </Inspector>
  );
}

/** Who changed what, read when somebody looks. */
function History({ a, id, stamp }: { a: AgoraServices; id: string; stamp: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ItemEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { setOpen(false); setRows(null); }, [id]);
  useEffect(() => {
    if (!open) return;
    let on = true;
    setError(null);
    fetchItemEvents(a.client, id).then((r) => on && setRows(r), (e: unknown) => on && setError(errText(e)));
    return () => { on = false; };
  }, [open, id, stamp, tick, a.client]);
  const lines = (rows ?? []).map((e) => ({ e, text: eventText(e) })).filter((x): x is { e: ItemEvent; text: string } => !!x.text);
  return (
    <Section title="History" command={<Command aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Command>} className="nx-ag-sec">
      {open && (error ? <p className="nx-q">{error} <Command onClick={() => setTick((t) => t + 1)}>Try again</Command></p>
        : rows === null ? <p className="nx-q">Reading</p>
        : lines.length === 0 ? <p className="nx-q">No changes recorded.</p>
        : <ul className="nx-ag-hist">{lines.map(({ e, text }) => <li key={e.id}><span className="nx-seltext">{text}</span><span className="nx-q nx-s12">{[e.actor_id ? a.names?.get(e.actor_id) : null, dateText(e.at, { time: true })].filter(Boolean).join(", ")}</span></li>)}</ul>)}
    </Section>
  );
}

/** Several parts: what they add up to and what can be done to all of them. */
const MANY: Partial<Record<PartPaneProps["at"], readonly string[]>> = {
  requests: ["Send for approval...", "All received"], team: ["Send for approval...", "All received"],
  order: ["Record order..."], orders: ["All received", "Add tracking..."], all: ["Set status", "Copy as spreadsheet rows"],
};

export function BulkPane({ a, items, at, go }: { a: AgoraServices; items: Item[]; at: PartPaneProps["at"]; go: PartPaneProps["go"] }) {
  const ballot = useBallot();
  const sum = items.reduce((s, i) => s + itemCost(i), 0);
  const all = partMenu(a, items, go);
  // What this page is for, as buttons. Everything else is one menu away.
  const menu = all.filter((m): m is MenuAction => !!m && m !== "-" && !("head" in m)).filter((m) => MANY[at]?.includes(m.label));
  const votable = at === "votes" ? items.filter((i) => i.status === "READY" && !whyNotVote(i, a.uid, a.rule.selfCounts)) : [];
  const by = new Map<string, { n: number; c: number }>();
  for (const i of items) { const k = i.vendor ?? "No vendor"; const e = by.get(k) ?? { n: 0, c: 0 }; by.set(k, { n: e.n + 1, c: e.c + itemCost(i) }); }
  const unpriced = items.filter((i) => !itemCost(i)).length;
  return (
    <Inspector label={`${items.length} parts`}>
      <div className="nx-ag-head nx-ag-headtop">
        <h2 className="nx-h-obj">{plural(items.length, "part")}</h2>
        <p className="nx-q nx-ag-line">{moneyText(sum)}{unpriced ? `, ${unpriced} with no price` : ""}</p>
        {at === "votes" && (
          <div className="nx-actions">
            <Button icon={IconCheck} keys="Y" why={a.off ?? (votable.length ? null : "None of these can have your vote")} onClick={() => votable.forEach((i) => setMark(i.id, "yes"))}>Approve {votable.length}</Button>
            <Button icon={IconX} keys="N" why={a.off ?? (votable.length ? null : "None of these can have your vote")} onClick={() => votable.forEach((i) => setMark(i.id, "no"))}>Decline {votable.length}</Button>
            {votable.some((i) => ballot.marks.has(i.id)) && <Button onClick={() => votable.forEach((i) => setMark(i.id, null))}>Clear</Button>}
            <ToolButton icon={IconDots} label="More" menu className="nx-ag-more" onClick={(e) => openMenu(e.currentTarget, all, { label: "More" })} />
          </div>
        )}
        {at !== "votes" && (
          <div className="nx-actions">
            {menu.map((m) => <Button key={m.label} why={m.why} onClick={(e) => (m.items ? openMenu(e.currentTarget, m.items, { label: m.label }) : m.run?.())}>{m.label}</Button>)}
            <ToolButton icon={IconDots} label="More" menu className="nx-ag-more" onClick={(e) => openMenu(e.currentTarget, all, { label: "More" })} />
          </div>
        )}
      </div>
      <Lines ids={items.map((i) => i.id)} />
      <div className="nx-ag-body">
        <Section title="By vendor" className="nx-ag-sec">
          <div className="nx-ag-sums">{[...by].sort((x, y) => y[1].c - x[1].c).slice(0, 12).map(([k, v]) => <div key={k}><span className="nx-cut">{k}</span><span className="nx-q">{v.n}</span><span className="nx-num">{moneyText(v.c)}</span></div>)}</div>
        </Section>
      </div>
    </Inspector>
  );
}
