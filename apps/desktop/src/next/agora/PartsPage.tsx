import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconAdjustments, IconPlus, IconTable } from "@tabler/icons-react";
import {
  Button, Command, Empty, ReachLine, ToolButton, announce, coldSelection, handSelection, moneyText, only, openMenu, plural, useStored, writeDraft, NO_SELECTION, OS,
  type DataListHandle, type ListGroup, type MenuItem, type Selection,
} from "../kit";
import { ModuleBar, useFocusOnShow, useModuleKeys } from "../shell";
import { type Item } from "../../modules/purchasing/lib/api";
import { NO_FILTER, WAITING_LABEL, filterApprovals, isFiltered, sanitizeFilter, type ApprovalFilter } from "../../modules/purchasing/lib/approvalFilter";
import { groupOrders, partsAsRows } from "../../modules/purchasing/lib/orders";
import { statusOptions } from "../../modules/purchasing/lib/partRules";
import { countingVotes, lineFor, waitingQueue } from "../../modules/purchasing/lib/queue";
import { centsToInput } from "../../modules/purchasing/lib/money";
import type { PageProps } from "./View";
import { TITLE } from "./View";
import { PartList, type ListKind } from "./requests/lists";
import { BulkPane, PartPane } from "./requests/PartPane";
import { EditRequest, NewRequest, slipOfDraft, type Draft } from "./requests/RequestForm";
import { Frame } from "./parts/Frame";
import { BudgetBar, NoLine } from "./parts/BudgetBar";
import { TimeSteps } from "./parts/TimeSteps";
import { ArrivalStrip } from "./order/ArrivalStrip";
import { copyText, partMenu } from "./verbs";
import { setUi, useUi } from "./ui";
import { costText, requestGroups, sumCost, daysLate } from "./model/words";
import { BallotMark, Slip } from "./parts/bits";
import { say } from "./act";
import { partDraft, useDrafts } from "./drafts";
import { useCurrentCar } from "../system/car/store";
import { ballotNow, clearMarks, cycleMark, pruneMarks, segmentsOf, sendBallot, setMark, useBallot, whyNotVote, retryMark, lineKey } from "./votes/ballot";

/** What the sidebar does not count. */
export const DONE: ReadonlySet<string> = new Set(["RECEIVED", "RECONCILED", "CANCELLED", "DENIED", "HAVE"]);

const BALLOT_WHY = "agora:ballot:no";
const FILTER_KEY = "helios:agora:approvals-filter";
const loadFilter = (): ApprovalFilter => {
  try { return { ...sanitizeFilter(JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}")), q: "" }; } catch { return NO_FILTER; }
};

/** Your requests, a subteam, Votes, To order and Orders: one list, one thing, its time or its budget. */
export function PartsPage({ a, place, go, cold, stale, shown, setShown, onNew }: PageProps & { onNew: () => void }) {
  const kind = place.at as ListKind;
  const ui = useUi();
  const ballot = useBallot();
  const listRef = useRef<DataListHandle>(null);
  const [q, setQ] = useState("");
  const [away, setAway] = useStored<string[]>("helios:next:agora:away", []);
  const [sel, setSelRaw] = useState<Selection>(() => (place.sel ? (cold ? coldSelection(place.sel) : handSelection(place.sel)) : NO_SELECTION));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [closed, setClosed] = useStored<Record<string, boolean>>(`helios:next:agora:closed:${kind}`, { done: true, declined: true });

  /* ---------- filters (Votes) ---------- */
  const [vf, setVf] = useState<ApprovalFilter>(loadFilter);
  const putVf = (p: Partial<ApprovalFilter>) => setVf((f) => {
    const n = { ...f, ...p };
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(n)); } catch { /* private mode */ }
    return n;
  });

  /* ---------- rows ---------- */
  const needle = q.trim().toLowerCase();
  const hit = useCallback((i: Item) => {
    if (!needle) return true;
    const t = i.item_allocations.map((x) => a.pur.subteams.find((s) => s.id === x.subteam_id)?.name ?? "").join(" ");
    return `${i.code} ${i.title} ${i.vendor ?? ""} ${i.part_number} ${i.requester_name} ${i.vendor_order_id ?? ""} ${t} ${i.notes}`.toLowerCase().includes(needle);
  }, [needle, a.pur.subteams]);

  const queue = useMemo(() => {
    if (kind !== "votes") return [];
    const ids = new Set(a.pur.items.filter((i) => i.status === "READY").map((i) => i.id));
    const kept = [...ballot.kept.values()].filter((k) => !ids.has(k.id)).map((k) => a.byId.get(k.id) ?? k).map((i) => ({ i, hours: i.ready_at ? (Date.now() - new Date(i.ready_at).getTime()) / 3_600_000 : 0, voted: true }));
    return [...waitingQueue(a.pur.items, a.pur.approvals, a.uid, Date.now()), ...kept];
  }, [kind, a.pur, a.byId, a.uid, ballot.kept]);
  const votesAll = useMemo(() => filterApprovals(queue, { ...vf, q: "" }).map((w) => w.i), [queue, vf]);

  const base = useMemo<Item[]>(() => {
    switch (kind) {
      case "requests": return a.pur.items.filter((i) => i.requester_id !== null && i.requester_id === a.uid);
      case "team": return a.pur.items.filter((i) => i.item_allocations.some((x) => x.subteam_id === place.team));
      case "order": return a.pur.items.filter((i) => i.status === "APPROVED");
      case "orders": return a.pur.items.filter((i) => ["ORDERED", "BACKORDERED", "SHIPPED", "DELIVERED"].includes(i.status));
      default: return votesAll;
    }
  }, [kind, a.pur.items, a.uid, place.team, votesAll]);

  // While something is marked, groups stay as they were: a vote elsewhere never moves a row under the hand.
  const held = useRef(new Map<string, string>());
  const heldAt = useRef(new Map<string, number>());
  const groups = useMemo<ListGroup<Item>[]>(() => {
    const xs = base.filter(hit);
    const wrap = (id: string, title: string, items: Item[], extra: Partial<ListGroup<Item>> = {}): ListGroup<Item> => ({ id, title, items, collapsed: needle ? false : !!closed[`${kind}:${id}`] || (closed[`${kind}:${id}`] === undefined && !!closed[id]), ...extra });
    if (kind === "requests" || kind === "team") return requestGroups(xs, a.uid, new Set(away), (i) => statusOptions(a.caps, i).includes("RECEIVED")).map((b) => wrap(b.id, b.title, b.items));
    if (kind === "votes") {
      const freeze = ballot.marks.size > 0 || ballot.sending || ballot.results.size > 0;
      const of = (i: Item): string => {
        const old = held.current.get(i.id);
        if (freeze && old) return old;
        if (whyNotVote(i, a.uid, a.rule.selfCounts)) return "own";
        if (a.pur.approvals.some((x) => x.item_id === i.id && x.user_id === a.uid)) return "voted";
        return countingVotes(i, a.pur.approvals, a.rule).length >= a.rule.required - 1 ? "decides" : "more";
      };
      const map = new Map(xs.map((i) => [i.id, of(i)]));
      held.current = new Map([...(freeze ? held.current : []), ...map]);
      if (freeze && heldAt.current.size) xs.sort((x, y) => (heldAt.current.get(x.id) ?? 1e9) - (heldAt.current.get(y.id) ?? 1e9));
      else heldAt.current = new Map(xs.map((i, k) => [i.id, k]));
      const t: [string, string][] = [["decides", "Your vote decides"], ["more", a.rule.required === 2 ? "Needs two votes" : "Needs more votes"], ["voted", "You voted"], ["own", "Yours, others vote"]];
      return t.map(([id, title]) => wrap(id, title, xs.filter((i) => map.get(i.id) === id))).filter((g) => g.items.length);
    }
    if (kind === "order") {
      const by = new Map<string, Item[]>();
      for (const i of xs) by.set(i.vendor ?? "", [...(by.get(i.vendor ?? "") ?? []), i]);
      return [...by].sort((x, y) => (x[0] === "" ? 1 : y[0] === "" ? -1 : x[0].localeCompare(y[0]))).map(([v, items]) => wrap(`v:${v}`, v || "No vendor", items, {
        command: (
          <>
            <span className="nx-q nx-num nx-ag-gsum">{moneyText(sumCost(items))}</span>
            <Command onClick={() => void copyText(partsAsRows(items, centsToInput), `Copied ${plural(items.length, "line")} for ${v || "no vendor"}.`)}>Copy as lines</Command>
            <Command why={a.off} testId="record-order" onClick={() => setUi({ order: { ids: items.map((i) => i.id), asOrder: true } })}>Record order...</Command>
          </>
        ),
      }));
    }
    const late = xs.filter((i) => daysLate(i) > 0);
    const del = xs.filter((i) => i.status === "DELIVERED");
    const ship = xs.filter((i) => i.status === "SHIPPED" && !late.includes(i));
    const rest = xs.filter((i) => !late.includes(i) && !del.includes(i) && !ship.includes(i));
    const bySoon = (x: Item, y: Item) => ((x.est_delivery ?? "9999") < (y.est_delivery ?? "9999") ? -1 : (x.est_delivery ?? "9999") > (y.est_delivery ?? "9999") ? 1 : (x.vendor_order_id ?? "").localeCompare(y.vendor_order_id ?? ""));
    return ([["late", "Late", late], ["deliv", "Delivered, not received", del], ["ship", "On the way", ship], ["rest", "Ordered, not shipped", rest]] as [string, string, Item[]][]).filter(([, , l]) => l.length).map(([id, title, l]) => wrap(id, title, l.sort(bySoon)));
  }, [kind, base, hit, a.uid, a.rule, a.pur.approvals, a.off, away, closed, needle, ballot.marks, ballot.sending, ballot.results]);

  const order = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  useEffect(() => { if (kind === "votes") pruneMarks(a.pur.items, a.pur.budgets); }, [kind, a.pur.items, a.pur.budgets]);

  /* ---------- selection ---------- */
  const setSel = useCallback((s: Selection) => {
    setSelRaw(s);
    setUi({ line: null, edit: null });
    const id = only(s);
    go({ ...place, sel: id ?? undefined, form: false }, { replace: true });
  }, [go, place]);
  const lastSel = useRef(place.sel);
  useEffect(() => {
    if (place.sel === lastSel.current) return;
    lastSel.current = place.sel;
    if (place.sel && only(sel) !== place.sel) {
      setSelRaw(handSelection(place.sel));
      requestAnimationFrame(() => listRef.current?.reveal(place.sel!, "center"));
    }
  }, [place.sel]); // eslint-disable-line react-hooks/exhaustive-deps
  // A list with nothing picked shows its first thing, neutral: nothing is armed by it.
  const shownOne = only(sel) ?? (sel.ids.size === 0 ? order[0]?.id ?? null : null);
  useEffect(() => { if (sel.ids.size === 0 && order[0] && !place.form) setSelRaw(coldSelection(order[0].id)); }, [order, sel.ids.size, place.form]);
  useEffect(() => { if (place.sel) listRef.current?.reveal(place.sel, "center"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const one = shownOne ? (order.find((i) => i.id === shownOne) ?? a.byId.get(shownOne) ?? null) : null;
  const many = sel.ids.size > 1 ? order.filter((i) => sel.ids.has(i.id)) : [];

  const goTo = useMemo(() => ({
    showInAll: (i: Item) => go({ at: "all", sel: i.id }),
    openTxn: (id: number) => go({ at: "ledger", sel: String(id) }),
    budget: (k: string) => go({ at: "budgets", sel: k }),
  }), [go]);
  const menu = useCallback((i: Item, ids: ReadonlySet<string>): MenuItem[] => {
    const xs = ids.has(i.id) ? order.filter((x) => ids.has(x.id)) : [i];
    const vote = kind === "votes" && xs.every((x) => x.status === "READY" && !whyNotVote(x, a.uid, a.rule.selfCounts));
    return [
      vote && { label: xs.length > 1 ? `Approve ${xs.length}` : "Approve", keys: "Y", run: () => xs.forEach((x) => setMark(x.id, "yes")), why: a.off },
      vote && { label: xs.length > 1 ? `Decline ${xs.length}` : "Decline", keys: "N", run: () => xs.forEach((x) => setMark(x.id, "no")), why: a.off },
      vote && xs.some((x) => ballot.marks.has(x.id)) && { label: "Clear the mark", keys: "Delete", run: () => xs.forEach((x) => setMark(x.id, null)) },
      vote && "-",
      ...partMenu(a, xs, goTo),
    ];
  }, [a, kind, order, ballot.marks, goTo]);

  /* ---------- ballot ---------- */
  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState<string | null>(null);
  const marked = order.filter((i) => ballot.marks.has(i.id));
  // Send sends every mark, so these count the ones a filter hides too.
  const all = [...ballot.marks.keys()].map((id) => a.byId.get(id)).filter((i): i is Item => !!i);
  const yes = all.filter((i) => ballot.marks.get(i.id) === "yes");
  const no = all.filter((i) => ballot.marks.get(i.id) === "no");
  const hiddenMarks = ballot.marks.size - marked.length;
  const hiddenNo = no.filter((i) => !marked.includes(i)).length;
  const mark = useCallback((m: "yes" | "no" | null) => {
    const ids = sel.ids.size && sel.hand ? [...sel.ids] : [];
    for (const id of ids) {
      const i = a.byId.get(id);
      if (!i || i.status !== "READY" || a.off) continue;
      const w = whyNotVote(i, a.uid, a.rule.selfCounts);
      if (w) { if (ids.length === 1) announce(w); continue; }
      if (ballot.results.get(id) && !ballot.results.get(id)!.ok) retryMark(id);
      setMark(id, m);
    }
  }, [sel, a, ballot.results]);
  const step = (by: 1 | -1): void => {
    const next = order[order.findIndex((i) => i.id === only(sel)) + by];
    if (next) { setSel(handSelection(next.id)); listRef.current?.reveal(next.id); }
  };
  const markByKey = (m: "yes" | "no" | null): void => {
    mark(m);
    // One row marked: the next row is next.
    if (m && sel.ids.size === 1 && sel.hand) step(1);
  };
  const votesKeys = kind === "votes" && !sending && !ballot.sending;
  /** One approval and nothing else: there is nothing to list or to write, so the button is the act and says so. A decline needs its reason. */
  const oneYes = ballot.marks.size === 1 && yes.length === 1;
  /** Opens the line and nothing more; the line's own Mod Enter sends. */
  const openSend = () => { if (a.off) return; if (ballotNow().marks.size) setSending(true); else announce("Mark a request first"); };
  const onKey = (e: React.KeyboardEvent): boolean => {
    if (kind === "votes" && e.key === "Enter" && (OS === "mac" ? e.metaKey : e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && votesKeys) openSend();
      return true;
    }
    if (kind !== "votes" || e.metaKey || e.ctrlKey || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k !== "y" && k !== "n" && e.key !== "Delete" && e.key !== "Backspace") return false;
    e.preventDefault();
    if (e.repeat) return true;
    markByKey(k === "y" ? "yes" : k === "n" ? "no" : null);
    return true;
  };
  // The foot promises Y and N for the whole scene, so they work from a button in the pane too.
  const toList = (by: 1 | -1) => (): void | false => {
    if (!(document.activeElement as HTMLElement | null)?.closest(".nx-insp")) return false;
    step(by);
    listRef.current?.focus();
  };
  useModuleKeys({
    y: votesKeys ? () => markByKey("yes") : null, n: votesKeys ? () => markByKey("no") : null,
    ArrowDown: votesKeys ? toList(1) : null, ArrowUp: votesKeys ? toList(-1) : null,
    "Mod+Enter": votesKeys ? openSend : null,
    "Mod+N": () => onNew(), "Mod+E": kind === "requests" || kind === "team" ? () => { if (one && sel.hand) setUi({ edit: one.id }); } : null });

  const send = async (text: string) => {
    const before = new Set(ballotNow().lifted.keys());
    setNotSent(null);
    const why = await sendBallot(a.client, a.pur.items, new Map(no.map((i) => [i.id, text])), a.reload, a.read);
    if (why) { setNotSent(why); setSending(true); announce(why); return; }
    // The reason was for these. A decline that did not go keeps it.
    if (!no.some((i) => ballotNow().marks.has(i.id))) writeDraft(BALLOT_WHY, "");
    const off = [...ballotNow().lifted.keys()].filter((id) => !before.has(id)).length;
    if (off) say(`${plural(off, "vote")} not sent: what ${off === 1 ? "it was" : "they were"} for changed. The rows say how.`, "error");
    setSending(false);
  };
  const foot = kind !== "votes" ? null : sending || ballot.sending ? (
    <ReachLine
      commit={`Send ${ballot.marks.size}`} testId="send-ballot" busy={ballot.sending} why={a.off ?? (ballot.marks.size ? null : "Nothing is marked")}
      status={ballot.sending ? `${ballot.results.size} sent` : undefined}
      field={no.length ? { label: no.length === 1 ? `Why ${no[0]!.title} is declined. They read it.` : "Why these are declined. They read it.", draftKey: BALLOT_WHY, required: "Say why. Whoever asked reads it." } : undefined}
      error={notSent} onClose={() => { setSending(false); setNotSent(null); }} onCommit={(t) => void send(t)}
    >
      <ul className="nx-ag-sum nx-scroll">
        {marked.map((i) => <li key={i.id}><BallotMark mark={ballot.marks.get(i.id)} /><span className="nx-cut">{i.title}</span><span className="nx-q nx-num">{costText(i) || "No price"}</span></li>)}
      </ul>
      {hiddenMarks > 0 && <p className="nx-b5">{plural(hiddenMarks, "more mark")} on requests the filter hides {hiddenMarks === 1 ? "is" : "are"} sent too{hiddenNo ? `, ${hiddenNo} of them ${hiddenNo === 1 ? "a decline" : "declines"}` : ""}.</p>}
      <p className="nx-q nx-s12 nx-ag-ballotnote">Whoever asked is told. A vote cannot be taken back after this.</p>
    </ReachLine>
  ) : (
    <div className="nx-ag-ballot">
      <span className={ballot.marks.size ? "nx-b6" : "nx-q"}>
        {ballot.marks.size ? <>{[yes.length ? `${yes.length} approve` : "", no.length ? `${no.length} decline` : ""].filter(Boolean).join(", ") || plural(ballot.marks.size, "mark")}.{yes.length > 0 && <span className="nx-q nx-num nx-ag-w4"> {moneyText(sumCost(yes))}</span>}</> : "Y approves, N declines. Nothing is sent until you press Send."}
      </span>
      {ballot.marks.size > 0 && <Command onClick={clearMarks}>Clear</Command>}
      <Button testId="ballot-send" keys="Mod+Enter" why={a.off ?? (ballot.marks.size ? null : "Mark a request first")} onClick={() => (oneYes ? void send("") : setSending(true))}>{oneYes ? "Send approval" : ballot.marks.size ? `Send ${ballot.marks.size}...` : "Send..."}</Button>
    </div>
  );

  /* ---------- filter menu (Votes) ---------- */
  const filterMenu = (): MenuItem[] => {
    const all = queue.map((w) => w.i);
    const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((x, y) => x.localeCompare(y));
    const teamIds = new Set(all.flatMap((i) => i.item_allocations.map((x) => x.subteam_id)));
    const carIds = new Set(all.flatMap((i) => i.item_allocations.map((x) => x.project_id)));
    const pick = (label: string, k: keyof ApprovalFilter, any: string, opts: [string, string][]): MenuItem => ({ label, items: [{ label: any, checked: !vf[k], run: () => putVf({ [k]: "" }) }, "-", ...opts.map(([v, l]): MenuItem => ({ label: l, checked: vf[k] === v, run: () => putVf({ [k]: v }) }))] });
    return [
      carIds.size > 1 && pick("Car", "car", "Every car", a.pur.projects.filter((p) => carIds.has(p.id)).map((p) => [p.id, p.car_code])),
      pick("Subteam", "subteam", "Every subteam", a.pur.subteams.filter((s) => teamIds.has(s.id)).map((s) => [s.id, s.name])),
      pick("Priority", "priority", "Any priority", [["HIGH", "High"], ["Medium", "Medium"], ["Low", "Low"]]),
      pick("Asked by", "requester", "Anyone", uniq(all.map((i) => i.requester_name)).map((x) => [x, x])),
      pick("Vendor", "vendor", "Any vendor", uniq(all.map((i) => i.vendor ?? "")).map((x) => [x, x])),
      pick("Waiting", "waiting", "Any time", Object.entries(WAITING_LABEL)),
      pick("Your vote", "vote", "Either", [["todo", "Not voted yet"], ["voted", "Voted"]]),
      "-",
      pick("Sort", "sort", "Yours to do, then priority", [["oldest", "Waiting longest"], ["newest", "Newest"], ["biggest", "Biggest"], ["smallest", "Smallest"]]),
      "-",
      { label: "Show all", run: () => putVf({ ...NO_FILTER, sort: vf.sort }), why: isFiltered({ ...vf, q: "" }) ? null : "Nothing is filtered" },
    ];
  };
  const filteredBy = kind === "votes" ? [
    vf.car && a.pur.projects.find((p) => p.id === vf.car)?.car_code, vf.subteam && a.pur.subteams.find((s) => s.id === vf.subteam)?.name, vf.priority && (vf.priority === "HIGH" ? "high priority" : `${vf.priority.toLowerCase()} priority`),
    vf.requester, vf.vendor, vf.waiting && `waiting ${WAITING_LABEL[vf.waiting]}`, vf.vote && (vf.vote === "todo" ? "not voted yet" : "voted"),
  ].filter(Boolean) as string[] : [];
  const totalHere = kind === "votes" ? queue.length : base.length;
  const fline = needle || filteredBy.length ? (
    <div className="nx-ag-fline"><span className="nx-cut">{order.length} of {totalHere}{filteredBy.length ? `, ${filteredBy.join(", ")}` : ""}{needle ? `, filtered by ${q.trim()}` : ""}</span><Command onClick={() => { setQ(""); if (kind === "votes") putVf({ ...NO_FILTER, sort: vf.sort }); }}>Show all</Command></div>
  ) : null;

  /* ---------- empty ---------- */
  const empty = needle || filteredBy.length
    ? <Empty action={<Button onClick={() => { setQ(""); if (kind === "votes") putVf({ ...NO_FILTER, sort: vf.sort }); }}>Show all</Button>}>Nothing here matches that.</Empty>
    : kind === "requests" ? <Empty picture={<EmptySlip />} action={a.can.ask.length ? <Button onClick={onNew}>Request a part...</Button> : undefined} note={a.can.ask.length ? undefined : "Asking for parts needs a role in a subteam. A lead can give you one."}>You have not asked for anything.</Empty>
    : kind === "team" ? <Empty picture={<EmptySlip />} action={<Button onClick={onNew}>Request a part...</Button>}>Nothing requested in {a.pur.subteams.find((s) => s.id === place.team)?.name}.</Empty>
    : kind === "votes" ? <Empty>Nothing is waiting for a vote.</Empty>
    : kind === "order" ? <Empty>Everything approved is ordered.</Empty>
    : <Empty>Nothing is on the way.</Empty>;

  /* ---------- the form ---------- */
  const formOpen = place.form && (kind === "requests" || kind === "team");
  const homeTeam = place.team ?? a.can.mine[0]?.id ?? a.can.ask[0]?.id ?? null;
  // The car the window is on, then the one Agora was left on.
  const onCar = useCurrentCar().car?.id ?? null;
  const homeCar = useMemo(() => {
    if (onCar && a.pur.projects.some((x) => x.id === onCar)) return onCar;
    try { const p = localStorage.getItem("helios:purchasing:project"); if (p && a.pur.projects.some((x) => x.id === p)) return p; } catch { /* private mode */ }
    const of = a.pur.items.filter((i) => i.item_allocations[0]?.subteam_id === homeTeam).at(-1)?.item_allocations[0]?.project_id;
    return of ?? a.pur.projects.find((p) => a.pur.carSubteams.some((c) => c.project_id === p.id && c.subteam_id === homeTeam))?.id ?? a.pur.projects[0]?.id ?? null;
  }, [homeTeam, onCar]); // eslint-disable-line react-hooks/exhaustive-deps

  // One with something typed and not saved comes back as it was left.
  const drafts = useDrafts();
  const editing = ui.edit ? a.byId.get(ui.edit) : null;
  const left = !editing && one && drafts.has(partDraft(one.id)) ? one : editing;
  const insp = formOpen && a.can.ask.length
    ? <NewRequest key={ui.seed ? JSON.stringify(ui.seed) : "new"} a={a} seed={ui.seed} home={{ car: homeCar, team: homeTeam }} onDraft={setDraft} onClose={() => { setUi({ seed: null }); go({ ...place, form: false }, { replace: true }); }} onDone={(id) => { setUi({ seed: null }); lastSel.current = undefined; go({ ...place, form: false, sel: id ?? undefined }, { replace: true }); }} />
    : left ? <EditRequest key={left.id} a={a} item={left} onClose={() => setUi({ edit: null })} />
    : many.length > 1 ? <BulkPane a={a} items={many} at={kind} go={goTo} />
    : one ? <PartPane key={one.id} a={a} item={one} at={kind} hand={sel.hand} go={goTo} order={order} away={away.includes(one.id)} onMarked={() => listRef.current?.focus()} onAway={(i) => setAway([...away.filter((x) => x !== i.id), i.id].slice(-200))} />
    : undefined;

  /* ---------- below ---------- */
  const strip = (() => {
    if (formOpen && draft) {
      const team = a.pur.subteams.find((s) => s.id === draft.team);
      const line = draft.car && draft.team ? lineFor(a.pur.budgets, draft.car, draft.team) : undefined;
      const t = slipOfDraft(draft).total;
      return line ? <BudgetBar line={line} team={team} segs={t ? [{ id: "draft", label: draft.title || "This request", cents: t, on: true }] : []} none="No price yet" onOpen={() => goTo.budget(lineKey(line))} /> : <NoLine name={team?.name ?? "No subteam picked"} execs={a.can.approve} />;
    }
    if (kind === "orders") return <ArrivalStrip a={a} sel={one?.id ?? null} onPick={(id) => { setSel(handSelection(id)); listRef.current?.reveal(id, "center"); }} />;
    if (!one) return null;
    if (kind === "votes" || kind === "order") {
      const al = one.item_allocations[0];
      const team = a.pur.subteams.find((s) => s.id === al?.subteam_id);
      const line = al ? lineFor(a.pur.budgets, al.project_id, al.subteam_id) : undefined;
      if (!line) return <NoLine name={team?.name ?? ""} execs={a.can.approve} />;
      // To order is committed already: its money is in what is left.
      const segs = kind === "order" ? [] : segmentsOf(line, order.filter((i) => i.status === "READY"), ballot.marks, a.pur.budgets, one.id);
      return kind === "order" ? <TimeSteps item={one} a={a} /> : <BudgetBar line={line} team={team} segs={segs} others={segmentsOf(line, order.filter((i) => i.status === "READY" && !segs.some((x) => x.id === i.id)), new Map(order.map((i) => [i.id, "yes" as const])), a.pur.budgets, null)} onOpen={() => goTo.budget(lineKey(line))} />;
    }
    return <TimeSteps item={one} a={a} />;
  })();

  const title = kind === "team" ? (a.pur.subteams.find((s) => s.id === place.team)?.name ?? "Subteam") : TITLE[place.at];
  const orders = kind === "orders" ? groupOrders(a.pur.items).length : 0;
  const sub = stale ?? (kind === "votes" ? (queue.length ? `${a.pur.items.filter((i) => i.status === "READY").length} waiting, ${moneyText(sumCost(a.pur.items.filter((i) => i.status === "READY")))}` : "Nothing waiting")
    : kind === "order" ? (base.length ? `${plural(base.length, "part")}, ${moneyText(sumCost(base))}` : "Nothing to order")
    : kind === "orders" ? (base.length ? `${plural(orders, "order")}, ${plural(base.length, "part")}, ${moneyText(sumCost(base))}` : "Nothing on the way")
    : kind === "team" ? (() => { const open = base.filter((i) => !DONE.has(i.status)).length; return open === base.length ? plural(open, "request") : `${open} open, ${base.length - open} done`; })()
    : plural(base.length, "request"));

  return (
    <>
      <ModuleBar
        title={title} sub={sub}
        commands={<>
          {a.can.ask.length > 0 && (kind === "requests" || kind === "team") && <Button icon={IconPlus} testId="request-new" onClick={onNew}>Request a part...</Button>}
          {kind === "votes" && <ToolButton icon={IconAdjustments} label="Show and sort" menu on={filteredBy.length > 0 || !!vf.sort || undefined} onClick={(e) => openMenu(e.currentTarget, filterMenu(), { label: "Show and sort", align: "end" })} />}
          <ToolButton icon={IconTable} label="All parts" onClick={() => go({ at: "all", sel: one?.id })} />
        </>}
        filter={{ value: q, onChange: setQ, placeholder: kind === "votes" ? "Filter votes" : kind === "orders" ? "Filter orders" : kind === "order" ? "Filter parts" : "Filter requests", onLeave: () => listRef.current?.focus() }}
        inspector={{ shown: shown || !!formOpen || !!editing, onChange: setShown }}
      />
      <Frame
        shown={shown || !!formOpen || !!editing || !!ui.line}
        list={
          <div className="nx-ag-col">
            {fline}
            <PartList
              a={a} kind={kind} groups={groups} selection={formOpen ? NO_SELECTION : sel} onSelect={setSel} menu={menu} listRef={listRef} label={title} empty={empty}
              onKey={onKey} order={order.filter((i) => i.status === "READY")} onCycle={(id) => { const i = a.byId.get(id); if (i && !a.off && i.status === "READY" && !whyNotVote(i, a.uid, a.rule.selfCounts)) { if (ballot.results.has(id)) retryMark(id); cycleMark(id); } }}
              sort={kind === "votes" && vf.sort ? { id: vf.sort === "oldest" || vf.sort === "newest" ? "waiting" : "total", dir: vf.sort === "newest" || vf.sort === "smallest" ? "asc" : "desc" } : null}
              onSort={kind === "votes" ? (id) => putVf({ sort: id === "waiting" ? (vf.sort === "oldest" ? "newest" : vf.sort === "newest" ? "" : "oldest") : id === "total" ? (vf.sort === "biggest" ? "smallest" : vf.sort === "smallest" ? "" : "biggest") : "" }) : undefined}
              onToggle={(id, c) => setClosed({ ...closed, [`${kind}:${id}`]: c })}
              onOpen={(i) => { if (!sel.hand) setSel(handSelection(i.id)); if (!shown) setShown(true); else if (sel.hand && (kind === "requests" || kind === "team")) setUi({ edit: i.id }); }}
            />
            {foot}
          </div>
        }
        insp={insp} strip={strip} slim={kind === "votes" || formOpen}
      />
    </>
  );
}

function EmptySlip() {
  return <div className="nx-ag-emptyslip" aria-hidden><Slip d={{ title: "", placeholder: "Something the car needs", quantity: 1, unit: null, extra: null, total: null }} /></div>;
}
