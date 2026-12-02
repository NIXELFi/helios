import { IconCheck, IconTruckDelivery, IconX } from "@tabler/icons-react";
import { Face, Icon, cx, dateText, dayDiff, firstName, moneyText, plural, subteamColor } from "../../kit";
import { itemCost, type Item } from "../../../modules/purchasing/lib/api";
import { countingVotes } from "../../../modules/purchasing/lib/queue";
import type { AgoraServices } from "../services";
import { dueWord, qtyText, stepOf } from "../model/words";

interface Step { name: string; done: boolean; now: boolean; at: string | null; who: string[]; extra?: string; cross?: boolean }

/** The way of one part. A step says only what the record says: no date, no line. */
export function stepsOf(i: Item, a: AgoraServices): Step[] {
  const n = stepOf(i.status);
  const name = (id: string | null | undefined) => (id ? (a.names?.get(id) ?? null) : null);
  const votes = a.pur.approvals.filter((x) => x.item_id === i.id);
  const yes = countingVotes(i, a.pur.approvals, a.rule);
  const asked: Step = { name: n < 0 ? "Not sent" : "Asked", done: n >= 0, now: n <= 0, at: i.ready_at ?? i.created_at, who: i.requester_name ? [i.requester_name] : [], extra: i.status === "READY" ? `${yes.length} of ${a.rule.required} votes` : undefined };
  if (i.status === "DENIED") {
    const no = votes.find((x) => x.decision === "deny");
    return [{ ...asked, now: false }, { name: "Declined", done: true, now: true, cross: true, at: no?.at ?? null, who: no ? [name(no.user_id) ?? ""].filter(Boolean) : [], extra: i.denied_reason || no?.note || undefined }];
  }
  if (i.status === "CANCELLED") return [{ ...asked, now: false }, { name: "Cancelled", done: true, now: true, cross: true, at: null, who: [] }];
  if (i.status === "HAVE") return [{ ...asked, now: false }, { name: "Already have it", done: true, now: true, at: null, who: [] }];
  const lastYes = [...yes].sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  return [
    asked,
    { name: "Approved", done: n >= 1, now: n === 1, at: n >= 1 ? (i.approved_at ?? lastYes?.at ?? null) : null, who: yes.map((x) => name(x.user_id) ?? "").filter(Boolean) },
    { name: i.status === "BACKORDERED" ? "Backordered" : "Ordered", done: n >= 2, now: n === 2, at: i.ordered_at, who: [name(i.purchaser_id) ?? ""].filter(Boolean), extra: i.vendor_order_id ?? undefined },
    { name: "Shipped", done: n >= 3, now: n === 3, at: i.shipped_at ?? null, who: [], extra: i.tracking_number ? `${i.carrier} ${i.tracking_number}`.trim() : undefined },
    { name: n >= 5 ? "Received" : "Arrived", done: n >= 4, now: n >= 4, at: i.received_at ?? i.delivered_at ?? null, who: [] },
  ];
}

export function TimeSteps({ item, a }: { item: Item; a: AgoraServices }) {
  const steps = stepsOf(item, a);
  const code = a.pur.subteams.find((s) => s.id === item.item_allocations[0]?.subteam_id)?.code;
  const n = stepOf(item.status);
  const due = item.est_delivery && n >= 2 && n <= 3 ? item.est_delivery : null;
  const d = due ? dayDiff(due) : 0;
  return (
    <div className="nx-ag-timewrap" style={{ "--c": subteamColor(code, "glyph") } as React.CSSProperties}>
      <div className="nx-ag-btop">
        <span className="nx-b6 nx-cut">{item.title}</span>
        <span className="nx-q nx-cut">{qtyText(item)}</span>
        {due && <span className="nx-ag-bafter">{d < 0 ? <><b>{plural(-d, "day")}</b> late</> : <>Arrives <b>{dueWord(due)}</b>{d > 1 && <span className="nx-q">in {plural(d, "day")}</span>}</>}</span>}
      </div>
      <ol className={cx("nx-ag-time", steps.length === 2 && "nx-short")}>
        {steps.map((s, k) => (
          <li key={s.name} className={cx(s.done && "nx-done", s.now && "nx-now", s.cross && "nx-cross", !s.done && "nx-next", steps[k + 1]?.done && "nx-through")}>
            <span className="nx-ag-nd" aria-hidden>{s.cross ? <Icon as={IconX} size={11} stroke={2.6} /> : s.done ? <Icon as={IconCheck} size={11} stroke={2.6} /> : null}</span>
            {s.name === "Shipped" && s.done && s.now && <span className="nx-ag-truck" aria-hidden><Icon as={IconTruckDelivery} size={16} /></span>}
            <b className="nx-b6">{s.name}</b>
            <span className="nx-ag-l1">{s.who.slice(0, 2).map((w) => <Face key={w} name={w} size={18} />)}{s.who.length === 1 && <span className="nx-cut">{firstName(s.who[0]!)}</span>}{s.at && <span className="nx-q">{dateText(s.at)}</span>}{!s.at && s.name === "Arrived" && due && <span className="nx-q">{dateText(due)}</span>}</span>
            {s.extra && <span className="nx-ag-l2 nx-cut nx-s12 nx-q" data-tip={s.extra.length > 34 ? s.extra : undefined}>{s.extra}</span>}
            {k === 0 && !s.extra && <span className="nx-ag-l2 nx-s12 nx-q">{itemCost(item) ? moneyText(itemCost(item)) : ""}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
