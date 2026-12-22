import { useMemo, type ReactNode } from "react";
import { DataList, Mark, OS, dueText, useMedia, firstName, moneyText, plural, type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../../kit";
import { STATUS_LABEL, type Item } from "../../../modules/purchasing/lib/api";
import { remaining } from "../../../modules/purchasing/lib/queue";
import type { AgoraServices } from "../services";
import { useSaving } from "../act";
import { partDraft, useDrafts } from "../drafts";
import { afterOf, useBallot, whyNotVote } from "../votes/ballot";
import { BallotMark, Dots, NotSaved, OverMark, Tile, Two, VoteFaces, firstTeam, kindIcon } from "../parts/bits";
import { costText, daysLate, nowText, qtyText } from "../model/words";

export type ListKind = "requests" | "team" | "votes" | "order" | "orders" | "all";

export interface PartListProps {
  a: AgoraServices;
  kind: ListKind;
  groups: readonly ListGroup<Item>[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  menu: (i: Item, ids: ReadonlySet<string>) => MenuItem[];
  onOpen?: (i: Item) => void;
  empty: ReactNode;
  listRef: React.RefObject<DataListHandle>;
  label: string;
  onKey?: (e: React.KeyboardEvent, lead: Item | null) => boolean | void;
  sort?: { id: string; dir: "asc" | "desc" } | null;
  onSort?: (id: string) => void;
  onToggle?: (id: string, collapsed: boolean) => void;
  /** Votes: the whole queue in order, for After. */
  order?: readonly Item[];
  onCycle?: (id: string) => void;
}

const win = OS === "win";

export function PartList({ a, kind, groups, selection, onSelect, menu, onOpen, empty, listRef, label, onKey, sort, onSort, onToggle, order = [], onCycle }: PartListProps) {
  const saving = useSaving();
  const drafts = useDrafts();
  const ballot = useBallot();
  const teamOf = useMemo(() => new Map(a.pur.subteams.map((s) => [s.id, s])), [a.pur.subteams]);
  const tight = useMedia("(max-width: 1400px)");
  // The name is what is voted on: under 1300 the tile goes and the money stands closer.
  const tiny = useMedia("(max-width: 1300px)");
  const meName = a.uid ? (a.names?.get(a.uid) ?? a.me) : a.me;

  const columns = useMemo<Column<Item>[]>(() => {
    const team = (i: Item) => teamOf.get(firstTeam(i) ?? "");
    const where = (i: Item) => team(i)?.name ?? "";
    const sub = (i: Item): string => {
      if (kind === "requests") return [qtyText(i), i.vendor].filter(Boolean).join(", ");
      if (kind === "team") return [i.requester_name && firstName(i.requester_name), qtyText(i), i.vendor].filter(Boolean).join(", ");
      return [i.requester_name && firstName(i.requester_name), where(i)].filter(Boolean).join(", ");
    };
    const tile: Column<Item> = { id: "tile", head: "", width: 40, cell: (i) => (kind === "requests" || kind === "team" ? <Tile icon={kindIcon(i.title)} /> : <Tile code={team(i)?.code} />) };
    const item: Column<Item> = { id: "item", head: "Item", width: "flex", min: 130, cell: (i) => <Two a={i.title} b={drafts.has(partDraft(i.id)) ? <NotSaved /> : kind === "votes" && ballot.lifted.has(i.id) ? <b className="nx-b6">{ballot.lifted.get(i.id)}</b> : sub(i)} /> };
    const total = (w = 82, ww = 90): Column<Item> => ({ id: "total", head: "Total", width: w, winWidth: ww, align: "end", sortable: !!onSort, cell: (i) => (saving.has(i.id) ? <span className="nx-q">{saving.get(i.id)}</span> : <span className="nx-num">{costText(i) || <span className="nx-q">No price</span>}</span>) });
    if (kind === "votes") {
      return [
        { id: "mark", head: "", width: 22, cell: (i) => <BallotMark mark={ballot.marks.get(i.id)} result={ballot.results.get(i.id)} busy={ballot.sending && ballot.marks.has(i.id)} off={!!whyNotVote(i, a.uid, a.rule.selfCounts)} /> },
        ...(tiny ? [] : [tile]), item,
        { id: "waiting", head: "Waiting", width: tight ? 58 : 70, winWidth: tiny ? 60 : tight ? 64 : 78, sortable: !!onSort, hideBelow: 560, cell: (i) => {
          const r = ballot.results.get(i.id);
          if (r) return <span className={r.ok ? "nx-b5" : "nx-danger"}>{r.ok ? r.text : r.lost ? "No reply" : "Not sent"}</span>;
          const h = i.ready_at ? (Date.now() - new Date(i.ready_at).getTime()) / 3_600_000 : 0;
          const d = Math.floor(h / 24);
          const nudge = h > 14 * 24 || h > 72 || (i.priority === "HIGH" && h > 24);
          return <span className={nudge ? "nx-b6" : "nx-q"}>{!i.ready_at ? "" : d >= 1 ? plural(d, "day") : h >= 1 ? plural(Math.round(h), "hour") : "Now"}</span>;
        } },
        { id: "priority", head: "", width: 40, winWidth: 44, hideBelow: 860, cell: (i) => (i.priority === "HIGH" ? <span className="nx-b6 nx-s12">High</span> : i.priority === "Low" ? <span className="nx-q nx-s12">Low</span> : null) },
        { id: "votes", head: "Votes", width: 22 * Math.max(2, a.rule.required) + 4, winWidth: 22 * Math.max(2, a.rule.required) + 8, cell: (i) => <VoteFaces item={i} approvals={a.pur.approvals} rule={a.rule} names={a.names} ghost={ballot.marks.get(i.id) === "yes" && i.status === "READY" && !a.pur.approvals.some((x) => x.item_id === i.id && x.user_id === a.uid && x.decision === "approve") ? meName : null} /> },
        total(tiny ? 62 : tight ? 70 : 80, tiny ? 64 : tight ? 80 : 90),
        { id: "left", head: "Left", headTip: "What the budget line has left now", width: tiny ? 86 : tight ? 90 : 94, winWidth: tiny ? 96 : tight ? 98 : 102, align: "end", hideBelow: 660, cell: (i) => { const x = afterOf(i, order, ballot.marks, a.pur.budgets); return x?.line ? <span className="nx-q nx-num">{moneyText(x.left)}</span> : <span className="nx-q nx-s12">No line</span>; } },
        { id: "after", head: "After", headTip: "Left after this and the ones you marked above it", width: tiny ? 84 : tight ? 90 : 110, winWidth: tiny ? 90 : tight ? 100 : 124, align: "end", cell: (i) => {
          if (i.status !== "READY" || ballot.results.get(i.id)?.ok) return null;
          const x = afterOf(i, order, ballot.marks, a.pur.budgets);
          if (!x?.line) return null;
          const over = x.after < 0;
          return <span className={`nx-ag-after${over ? " nx-danger" : ballot.marks.get(i.id) === "yes" ? "" : " nx-q"}`}><span className="nx-num">{moneyText(x.after)}</span>{over && <em><OverMark size={11} /> over</em>}</span>;
        } },
      ];
    }
    if (kind === "order") {
      return [
        tile, item,
        { id: "need", head: "Needed", width: 92, winWidth: 104, hideBelow: 520, cell: (i) => <span className={i.needed_by && i.needed_by < todayIso() ? "nx-b6" : "nx-q"}>{i.needed_by ? dueText(i.needed_by) : ""}</span> },
        { id: "qty", head: "Quantity", width: 112, winWidth: 126, align: "end", hideBelow: 620, cell: (i) => <span className="nx-q nx-num nx-cut">{qtyText(i)}</span> },
        total(),
      ];
    }
    if (kind === "orders") {
      return [
        tile,
        { ...item, cell: (i) => <Two a={i.title} b={drafts.has(partDraft(i.id)) ? <NotSaved /> : [i.vendor, where(i)].filter(Boolean).join(", ")} /> },
        { id: "state", head: "Now", width: 130, winWidth: 146, cell: (i) => <span className={daysLate(i) ? "nx-b6" : ""}>{saving.has(i.id) ? <span className="nx-q">{saving.get(i.id)}</span> : nowText(i, a.pur.approvals, a.rule)}</span> },
        { id: "dots", head: "Progress", width: 100, hideBelow: 620, cell: (i) => <Dots item={i} code={team(i)?.code} /> },
        { id: "ref", head: "Order", width: 96, hideBelow: 760, cell: (i) => <span className="nx-q nx-cut">{i.vendor_order_id ?? ""}</span> },
        { ...total(), cell: (i) => <span className="nx-num">{costText(i)}</span> },
      ];
    }
    return [
      tile, item,
      { id: "dots", head: "Progress", width: 100, hideBelow: 480, cell: (i) => <Dots item={i} code={team(i)?.code} /> },
      { id: "now", head: "Now", width: 136, winWidth: 154, cell: (i) => <span className={`nx-cut${i.status === "DENIED" || daysLate(i) ? " nx-b6" : i.status === "PLANNED" ? " nx-q" : ""}`}>{saving.has(i.id) ? <span className="nx-q"><Mark name="ask" title="Saving" /> Saving</span> : nowText(i, a.pur.approvals, a.rule)}</span> },
      total(),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, a.pur, a.rule, a.names, saving, ballot, order, teamOf, meName, !!onSort, tight, tiny]);

  const describe = (i: Item) => {
    const bits = [STATUS_LABEL[i.status], i.requester_name, costText(i)];
    if (kind === "votes") {
      const x = afterOf(i, order, ballot.marks, a.pur.budgets);
      const m = ballot.marks.get(i.id);
      if (x?.line) bits.push(`${moneyText(remaining(x.line))} left, ${moneyText(x.after)} after${x.after < 0 ? ", over" : ""}`);
      if (m) bits.push(`marked ${m === "yes" ? "approve" : "decline"}`);
    }
    return bits.filter(Boolean).join(", ");
  };

  return (
    <div className="nx-ag-listwrap" onClickCapture={onCycle ? (e) => {
      const el = (e.target as Element).closest?.("[data-cycle]");
      const id = el?.closest("[data-id]")?.getAttribute("data-id");
      if (id) { e.stopPropagation(); onCycle(id); }
    } : undefined}>
      <DataList help="agora.part"
        ref={listRef} label={label} groups={groups} getId={(i) => i.id} getLabel={(i) => i.title} describe={describe} columns={columns} rowHeight={44}
        selection={selection} onSelect={onSelect} onOpen={onOpen ? (i) => onOpen(i) : undefined} menu={menu} empty={empty} onKey={onKey} sort={sort} onSort={onSort}
        onToggleGroup={onToggle} rowTestId="request-row" pad={6} className={win ? "nx-ag-win" : undefined}
      />
    </div>
  );
}

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
