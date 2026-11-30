import {
  IconBolt, IconBox, IconBuildingBank, IconCar, IconDeviceDesktop, IconDroplet, IconFlag, IconNut, IconPackage, IconPlane, IconReceipt2, IconShirt,
  IconStack2, IconTemperature, IconTool, IconArrowsHorizontal, type TablerIcon,
} from "@tabler/icons-react";
import { dateText, dayDiff, dueText, moneyText, plural } from "../../kit";
import { ON_THE_WAY, STATUS_LABEL, itemCost, type Approval, type Item, type ItemEvent, type Notification, type Status } from "../../../modules/purchasing/lib/api";
import { countingVotes, type ApprovalRule } from "../../../modules/purchasing/lib/queue";
import type { Txn } from "../../../modules/purchasing/finance/ledger";

/* ---------- kind of thing: never a picture the data does not hold ---------- */

const KINDS: [RegExp, TablerIcon][] = [
  [/prepreg|twill|carbon|honeycomb|foam|peel ply|resin|epoxy|core|cloth|bag film/i, IconStack2],
  [/battery|cell|relay|fuse|connector|dtm|wire|harness loom|transceiver|e-?stop|switch|lipo|capacitor|pcb|sensor|antenna|cable|crimp/i, IconBolt],
  [/thermo|temp/i, IconTemperature],
  [/fluid|oil|fuel|grease|coolant|cleaner|sealant|adhesive|paint|loctite/i, IconDroplet],
  [/bolt|stud|nut|washer|insert|rivet|rod end|bearing|bushing|spacer|shim|clip|fastener|screw/i, IconNut],
  [/tire|tyre|wheel|rim/i, IconCar],
  [/shirt|suit|glove|helmet|nomex|shoe|belt/i, IconShirt],
  [/hotel|flight|travel|rental|trip/i, IconPlane],
  [/laptop|monitor|license|software/i, IconDeviceDesktop],
  [/drill|tap|end ?mill|tool|blade|disc|sand|saw|cutter|bit\b/i, IconTool],
];
export const kindIcon = (title: string): TablerIcon => KINDS.find(([re]) => re.test(title))?.[1] ?? IconPackage;

export function txnIcon(t: Txn): TablerIcon {
  if (t.kind === "transfer") return IconArrowsHorizontal;
  if (t.kind === "deposit") return IconBuildingBank;
  if (/competition|registration|entry/i.test(t.category)) return IconFlag;
  if (/tool/i.test(t.category)) return IconTool;
  if (/travel|lodging|fuel/i.test(t.category)) return IconPlane;
  if (t.kind === "check") return IconReceipt2;
  return t.kind === "fee" ? IconBuildingBank : IconBox;
}

/* ---------- a part's way, in five steps ---------- */

export const STEPS = ["Asked", "Approved", "Ordered", "Shipped", "Arrived"] as const;
/** The last step it has reached: -1 not sent, 5 in hand. Declined and stopped ones are 0. */
export function stepOf(s: Status): number {
  switch (s) {
    case "PLANNED": return -1;
    case "READY": case "DENIED": case "CANCELLED": case "HAVE": return 0;
    case "APPROVED": return 1;
    case "ORDERED": case "BACKORDERED": return 2;
    case "SHIPPED": return 3;
    case "DELIVERED": return 4;
    default: return 5;
  }
}
export const stopped = (s: Status): boolean => s === "DENIED" || s === "CANCELLED";

/** `late` when it was due before today and is not here. */
export function daysLate(i: Item, now: Date = new Date()): number {
  if (!i.est_delivery || !(i.status === "ORDERED" || i.status === "BACKORDERED" || i.status === "SHIPPED")) return 0;
  const d = -dayDiff(i.est_delivery, now);
  return d > 0 ? d : 0;
}

/** `today`, `tomorrow`, `Tuesday`, `Dec 8`: a due date inside a sentence. */
export const dueWord = (d: string, now: Date = new Date()): string => dueText(d, now).replace(/^(Today|Tomorrow)$/, (w) => w.toLowerCase());

/** A date inside a sentence: `today`, `Friday`, `Dec 8`. */
export const inText = (d: string | Date): string => dateText(d).replace(/^Today$/, "today");

/** Where a part is, in three words. */
export function nowText(i: Item, approvals: readonly Approval[], rule: ApprovalRule, now: Date = new Date()): string {
  switch (i.status) {
    case "PLANNED": return "Not sent";
    case "READY": return `Sent, ${countingVotes(i, approvals, rule).length} of ${rule.required}`;
    case "ORDERED": case "SHIPPED": {
      const late = daysLate(i, now);
      if (late) return `${plural(late, "day")} late`;
      if (i.est_delivery) return `Arrives ${dueWord(i.est_delivery, now)}`;
      return STATUS_LABEL[i.status];
    }
    case "DENIED": return "Declined";
    case "RECONCILED": return "Received";
    case "HAVE": return "Already have";
    default: return STATUS_LABEL[i.status];
  }
}

export function qtyText(i: Pick<Item, "quantity" | "unit_price_cents">): string {
  if (i.quantity !== null && i.unit_price_cents !== null) return `${num(i.quantity)} at ${moneyText(i.unit_price_cents)}`;
  if (i.quantity !== null) return `${num(i.quantity)}, no price`;
  if (i.unit_price_cents !== null) return `${moneyText(i.unit_price_cents)} each`;
  return "No price";
}
export const num = (n: number): string => Number(n).toLocaleString("en-US", { maximumFractionDigits: 3 });
export const priced = (i: Item): boolean => i.actual_total_cents !== null || i.total_estimate_cents !== null || (i.quantity !== null && i.unit_price_cents !== null);
export const costText = (i: Item): string => (priced(i) ? moneyText(itemCost(i)) : "");
export const sumCost = (xs: readonly Item[]): number => xs.reduce((s, i) => s + itemCost(i), 0);

/* ---------- groups in Your requests and a subteam ---------- */

export interface Bucket { id: string; title: string; items: Item[] }
export function requestGroups(items: readonly Item[], uid: string | null, away: ReadonlySet<string>, mayReceive: (i: Item) => boolean = () => true): Bucket[] {
  const own = (i: Item) => i.requester_id === uid;
  const of: [string, string, (i: Item) => boolean][] = [
    ["you", "Needs you", (i) => own(i) && ((i.status === "DELIVERED" && mayReceive(i)) || (i.status === "DENIED" && !away.has(i.id)))],
    ["draft", "Not sent", (i) => i.status === "PLANNED"],
    ["way", "On the way", (i) => ON_THE_WAY.has(i.status)],
    ["votes", "Waiting for votes", (i) => i.status === "READY"],
    ["approved", "Approved, not ordered", (i) => i.status === "APPROVED"],
    ["declined", "Declined", (i) => i.status === "DENIED"],
    ["done", "Done", () => true],
  ];
  const left = new Set(items);
  const out: Bucket[] = [];
  for (const [id, title, test] of of) {
    const xs = [...left].filter(test);
    for (const x of xs) left.delete(x);
    if (xs.length) out.push({ id, title, items: xs.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)) });
  }
  return out;
}

/* ---------- words for the server's records ---------- */

export const FIELD: Record<string, string> = {
  title: "Item", status: "Status", priority: "Priority", vendor: "Vendor", product_url: "Link", part_number: "Part number", quantity: "Quantity",
  unit_price_cents: "Each", tax_shipping_cents: "Tax and shipping", total_estimate_cents: "Estimate", actual_total_cents: "Charged", needed_by: "Needed by",
  notes: "Notes", justification: "Why", funding_source: "Funding", vendor_order_id: "Order", payment_method: "Paid with", paid_by: "Paid by",
  ordered_at: "Ordered on", carrier: "Carrier", tracking_number: "Tracking", est_delivery: "Arrives", finance_txn_id: "Ledger line", denied_reason: "Reason",
};
const isMoney = (f: string) => f.endsWith("_cents");
const isStatus = (v: string | null): v is Status => !!v && v in STATUS_LABEL;
const val = (f: string, v: string | null): string => (v === null || v === "" ? "nothing" : isMoney(f) && /^-?\d+$/.test(v) ? moneyText(Number(v)) : f === "status" && isStatus(v) ? STATUS_LABEL[v].toLowerCase() : v);

/** One line of a part's history in words, or null when it says nothing to a person. */
export function eventText(e: ItemEvent): string | null {
  if (e.field === "approval") {
    const [d, ...note] = (e.new_value ?? "").split(" ");
    const n = note.join(" ").trim();
    return `${d === "deny" ? "Declined" : "Approved"}${n ? `: ${n}` : ""}`;
  }
  if (e.field === "created") return "Added";
  if (e.field === "status") return isStatus(e.new_value) ? STATUS_LABEL[e.new_value] : `Status ${e.new_value ?? ""}`;
  const name = FIELD[e.field];
  if (!name) return /_at$|_id$/.test(e.field) ? null : e.field.replace(/_/g, " ");
  return `${name}, ${val(e.field, e.old_value)} to ${val(e.field, e.new_value)}`;
}

/** Server messages are sentences already. The kind is only used when there is no message. */
export const noticeText = (n: Pick<Notification, "kind" | "message">): string => n.message || n.kind.replace(/_/g, " ");

/** `-$45.60` next to the word, or `$45.60 left`. */
export const leftWords = (cents: number): string => (cents < 0 ? `${moneyText(-cents)} over` : `${moneyText(cents)} left`);

/** Thousands without cents, for chart labels: `$23,159`. */
export const roundMoney = (cents: number): string => `${cents < 0 ? "-" : ""}$${Math.round(Math.abs(cents) / 100).toLocaleString("en-US")}`;
export const shortMoney = (cents: number): string => {
  const d = Math.abs(cents) / 100;
  return `${cents < 0 ? "-" : ""}$${d >= 1000 ? `${Number((d / 1000).toFixed(d >= 10000 ? 0 : 1))}k` : Math.round(d)}`;
};
export const signedMoney = (cents: number): string => (cents > 0 ? `+${moneyText(cents)}` : moneyText(cents));
