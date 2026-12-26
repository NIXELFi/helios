import type { ReactNode } from "react";
import { IconCheck, IconX, type TablerIcon } from "@tabler/icons-react";
import { Face, Icon, Mark, SubteamGlyph, cx, moneyText, subteamColor } from "../../kit";
import { STATUS_LABEL, itemCost, type Approval, type BudgetRow, type Item, type Subteam } from "../../../modules/purchasing/lib/api";
import { countingVotes, type ApprovalRule } from "../../../modules/purchasing/lib/queue";
import { linkHref } from "../../../modules/purchasing/lib/links";
import { kindIcon, priced, qtyText, stepOf, stopped } from "../model/words";

/** A picture sized place: the kind of thing, or whose it is. Never a picture the data does not hold. */
export function Tile({ icon, code, children }: { icon?: TablerIcon; code?: string | null; children?: ReactNode }) {
  return <span className="nx-ag-tile" aria-hidden>{children ?? (code ? <SubteamGlyph code={code} size={17} /> : icon ? <Icon as={icon} size={17} stroke={1.5} /> : null)}</span>;
}

export function Two({ a, b, strong }: { a: ReactNode; b?: ReactNode; strong?: boolean }) {
  return (
    <span className="nx-ag-two">
      <span className={cx("nx-cut", strong && "nx-b6")}>{a}</span>
      {b !== undefined && b !== "" && b !== null && <span className="nx-cut nx-s12 nx-q">{b}</span>}
    </span>
  );
}

export const SubteamChip = ({ s, note }: { s: Pick<Subteam, "code" | "name"> | undefined | null; note?: ReactNode }) =>
  s ? <span className="nx-ag-sub"><SubteamGlyph code={s.code} /><span className="nx-cut">{s.name}</span>{note && <span className="nx-q">{note}</span>}</span> : <span className="nx-q">No subteam</span>;

/** In a row: something typed in its pane is kept there and was not sent. */
export const NotSaved = () => <b className="nx-b5">Not saved yet</b>;

/** Five dots: asked, approved, ordered, shipped, arrived. Declined ends in a cross. */
export function Dots({ item, code }: { item: Item; code?: string | null }) {
  const n = Math.min(4, stepOf(item.status));
  const label = STATUS_LABEL[item.status];
  if (stopped(item.status) || item.status === "HAVE") {
    return (
      <svg className="nx-ag-dots" width="100" height="14" viewBox="0 0 100 14" role="img" aria-label={label}>
        <circle cx="5" cy="7" r="3.6" fill="currentColor" />
        {item.status === "HAVE" ? <path d="M9 7h12" stroke="currentColor" strokeWidth="1.5" /> : <><path d="M9 7h12" stroke="currentColor" strokeWidth="1.5" /><path d="M22 3.4l7.2 7.2M29.2 3.4L22 10.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></>}
      </svg>
    );
  }
  const x = (i: number) => 5 + i * 22.5;
  return (
    <svg className="nx-ag-dots nx-ag-hue" width="100" height="14" viewBox="0 0 100 14" role="img" aria-label={label} style={{ "--ag-c": subteamColor(code, "glyph") } as React.CSSProperties}>
      {[1, 2, 3, 4].map((i) => <path key={i} className={i <= n ? "nx-on" : ""} d={`M${x(i) - 18.2} 7h14`} strokeWidth="1.5" />)}
      {[0, 1, 2, 3, 4].map((i) => (i <= n ? <circle key={i} className="nx-on" cx={x(i)} cy="7" r="3.6" /> : <circle key={i} className="nx-off" cx={x(i)} cy="7" r="3.1" fill="none" strokeWidth="1.2" />))}
    </svg>
  );
}

/** Who said yes, one ring for each vote still needed. */
export function VoteFaces({ item, approvals, rule, names, ghost }: { item: Item; approvals: readonly Approval[]; rule: ApprovalRule; names: ReadonlyMap<string, string> | null; ghost?: string | null }) {
  const yes = countingVotes(item, approvals, rule);
  const who = yes.map((a) => names?.get(a.user_id) ?? "Somebody");
  const tip = who.length ? `${who.join(" and ")} approved` : "No votes yet";
  const need = Math.max(0, rule.required - who.length - (ghost ? 1 : 0));
  return (
    <span className="nx-ag-votes" role="img" aria-label={`${who.length} of ${rule.required} votes`} data-tip={tip}>
      {who.map((n, k) => <Face key={k} name={n} size={18} />)}
      {ghost && <span className="nx-ag-ghost"><Face name={ghost} size={18} /></span>}
      {Array.from({ length: Math.min(need, 4) }, (_, k) => <i key={k} className="nx-ag-ring" />)}
    </span>
  );
}

export function BallotMark({ mark, result, busy, off }: { mark?: "yes" | "no"; result?: { ok: boolean; decision: "yes" | "no" }; busy?: boolean; off?: boolean }) {
  if (busy) return <span className="nx-ag-mk nx-none"><Mark name="ask" title="Sending" /></span>;
  if (result?.ok) return <span className={cx("nx-ag-mk nx-sent", result.decision === "yes" ? "nx-yes" : "nx-no")}><Icon as={result.decision === "yes" ? IconCheck : IconX} size={13} stroke={2.4} /></span>;
  if (off) return <span className="nx-ag-mk nx-none" />;
  return <span data-control="" data-cycle="" className={cx("nx-ag-mk", mark === "yes" && "nx-yes", mark === "no" && "nx-no")}>{mark && <Icon as={mark === "yes" ? IconCheck : IconX} size={13} stroke={2.4} />}</span>;
}

/** Over budget: shape, number and the word. */
export function OverMark({ size = 14 }: { size?: number }) {
  return <svg className="nx-ag-over" width={size} height={size} viewBox="0 0 14 14" role="img" aria-label="Over budget"><path d="M7 1.2L13.4 12.6H.6z" fill="currentColor" /><path d="M7 5.2v3.4" stroke="var(--nx-mkcut, var(--nx-content))" strokeWidth="1.5" strokeLinecap="round" /><circle cx="7" cy="10.6" r=".95" fill="var(--nx-mkcut, var(--nx-content))" /></svg>;
}

/**
 * The request itself, as a slip of paper: only what it says. Live while the
 * form is being filled in.
 */
export interface SlipData {
  title: string; vendor?: string | null; part?: string; quantity: number | null; unit: number | null; extra: number | null; total: number | null;
  charged?: boolean; foot?: string; placeholder?: string;
  /** No quantity line: only what it was for and how much. */
  bare?: boolean;
  lines?: readonly { label: string; cents: number | null }[];
  totalLabel?: string;
}
export function Slip({ d }: { d: SlipData }) {
  const line = d.quantity !== null && d.unit !== null ? Math.round(d.quantity * d.unit) : null;
  return (
    <div className="nx-ag-slip nx-seltext">
      <div className="nx-ag-slip-t">{d.title || <span className="nx-ag-slip-q">{d.placeholder ?? "New request"}</span>}</div>
      {(d.vendor || d.part) && <div className="nx-ag-slip-q">{[d.vendor, d.part].filter(Boolean).join(", ")}</div>}
      <hr />
      {!d.bare && <div className="nx-ag-slip-l"><span>{qtyText({ quantity: d.quantity, unit_price_cents: d.unit })}</span><span>{line !== null ? moneyText(line) : ""}</span></div>}
      {d.lines?.map((l, k) => <div key={k} className="nx-ag-slip-l"><span>{l.label}</span><span>{l.cents === null ? "" : moneyText(l.cents)}</span></div>)}
      {d.extra !== null && <div className="nx-ag-slip-l"><span>Tax and shipping</span><span>{moneyText(d.extra)}</span></div>}
      {(!d.bare || !!d.lines?.length) && <hr />}
      <div className="nx-ag-slip-l nx-ag-slip-b"><span>{d.totalLabel ?? (d.charged ? "Charged" : "Total")}</span><span>{d.total !== null ? moneyText(d.total) : d.bare ? "No amount" : "No price"}</span></div>
      {d.foot && <div className="nx-ag-slip-q nx-ag-slip-f">{d.foot}</div>}
    </div>
  );
}
export const slipOf = (i: Item): SlipData => ({
  title: i.title, vendor: i.vendor, part: i.part_number, quantity: i.quantity, unit: i.unit_price_cents, extra: i.tax_shipping_cents,
  total: priced(i) ? itemCost(i) : null, charged: i.actual_total_cents !== null, foot: i.code,
});

/** Opens outside; the shell sends every target=_blank link to the system browser. */
export function OutLink({ url, children }: { url: string; children?: ReactNode }) {
  const href = linkHref(url);
  return href ? <a className="nx-ag-link" href={href} target="_blank" rel="noreferrer" data-tip={href}>{children ?? url.replace(/^https?:\/\/(www\.)?/i, "")}</a> : <>{url}</>;
}

export const firstTeam = (i: Item): string | undefined => i.item_allocations[0]?.subteam_id;
export const lineLabel = (b: BudgetRow): string => [b.project_code, b.name].filter(Boolean).join(" ");
export { kindIcon };
