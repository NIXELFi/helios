import { useEffect, useMemo, useRef, useState } from "react";
import { IconChartBar, IconSettings } from "@tabler/icons-react";
import { Button, Command, DataList, Empty, ErrorBlock, Inspector, NO_SELECTION, Section, SubteamGlyph, coldSelection, dateText, handSelection, moneyText, only, openMenu, plural, subteamColor, type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../../kit";
import { ModuleBar, useFocusOnShow } from "../../shell";
import type { BudgetRow } from "../../../modules/purchasing/lib/api";
import { remaining } from "../../../modules/purchasing/lib/queue";
import { fetchBudgetDetail, type BudgetShare } from "../../../modules/purchasing/finance/api";
import { fetchSeasons, type Season } from "../../../modules/purchasing/lib/api";
import { today } from "../../../modules/purchasing/lib/dates";
import type { PageProps } from "../View";
import { budgetLines, teamsView } from "../place";
import type { AgoraServices } from "../services";
import { errText } from "../act";
import { Frame } from "../parts/Frame";
import { OverMark, Tile, Two } from "../parts/bits";
import { StepLine, StripHead, type Point } from "../parts/charts";
import { kindIcon, roundMoney } from "../model/words";
import { lineKey } from "../votes/ballot";
import { BudgetSetup } from "./BudgetSetup";

const codeOf = (a: AgoraServices, b: BudgetRow) => a.pur.subteams.find((s) => s.id === b.subteam_ids[0])?.code;

/** Spent, on order, still on the list, left: one line to scale. */
export function LineBar({ b, code, scale, height = 14 }: { b: BudgetRow; code?: string; scale: number; height?: number }) {
  const spent = Math.max(0, b.spent_cents), com = Math.max(0, b.committed_cents), plan = Math.max(0, b.planned_cents);
  const left = Math.max(0, b.budget_cents - spent - com);
  const planIn = Math.min(plan, left);
  const over = Math.max(0, spent + com + plan - b.budget_cents);
  const w = (v: number) => `${(v / Math.max(1, scale)) * 100}%`;
  const inBudget = (v: number, before: number) => Math.max(0, Math.min(v, b.budget_cents - before));
  return (
    <span className="nx-ag-lb" style={{ height, "--c": subteamColor(code), "--s": subteamColor(code, "soft") } as React.CSSProperties} role="img" aria-label={`${moneyText(spent)} spent, ${moneyText(com)} on order, ${moneyText(plan)} still on the list, of ${moneyText(b.budget_cents)}`}>
      <i className="nx-spd" style={{ width: w(inBudget(spent, 0)) }} />
      <i className="nx-com" style={{ width: w(inBudget(com, spent)) }} />
      <i className="nx-pln" style={{ width: w(planIn) }} />
      <i className="nx-lft" style={{ width: w(left - planIn) }} />
      {over > 0 && <i className="nx-ovr" style={{ width: w(over) }} />}
    </span>
  );
}

/** Money without dates is no line over time: one bar against where an even pace would be today. */
function NoDates({ b, code, season }: { b: BudgetRow; code?: string; season: Season | null }) {
  const scale = Math.max(1, b.budget_cents, b.spent_cents + b.committed_cents + b.planned_cents);
  const day = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00`);
  const t = season?.starts_on && season.ends_on && b.budget_cents > 0 ? Math.max(0, Math.min(1, (day(today()) - day(season.starts_on)) / Math.max(1, day(season.ends_on) - day(season.starts_on)))) : null;
  const pace = t === null ? null : Math.round(b.budget_cents * t);
  return (
    <div className="nx-ag-nodates">
      <div className="nx-ag-nodbar">
        <LineBar b={b} code={code} scale={scale} height={20} />
        {pace !== null && <i className="nx-ag-nodpace" style={{ left: `${(pace / scale) * 100}%` }} aria-hidden />}
      </div>
      <p className="nx-q">{moneyText(b.spent_cents)} spent, {moneyText(b.committed_cents)} on order, {moneyText(b.planned_cents)} on the list, of {moneyText(b.budget_cents)}.{pace !== null ? ` Spent evenly it would be ${moneyText(pace)} by today, the mark.` : ""}</p>
    </div>
  );
}

const cache = new Map<string, { at: number; rows: BudgetShare[] }>();
/** What is in a line, read when it is looked at and again when the lists were. */
function useDetail(a: AgoraServices, b: BudgetRow | null): { rows: BudgetShare[] | null; error: string | null; retry: () => void } {
  const key = b ? `${a.uid}:${lineKey(b)}` : "";
  const [state, set] = useState<{ key: string; rows: BudgetShare[] | null; error: string | null }>({ key: "", rows: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!b) return;
    let on = true;
    const c = cache.get(key);
    set({ key, rows: c?.rows ?? null, error: null });
    fetchBudgetDetail(a.client, b.project_id, b.subteam_ids).then((rows) => { cache.set(key, { at: Date.now(), rows: rows ?? [] }); if (on) set({ key, rows: rows ?? [], error: null }); }, (e: unknown) => on && set((s) => ({ ...s, error: errText(e) })));
    return () => { on = false; };
  }, [key, a.purAt, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return state.key === key ? { rows: state.rows, error: state.error, retry: () => setTick((t) => t + 1) } : { rows: cache.get(key)?.rows ?? null, error: null, retry: () => setTick((t) => t + 1) };
}

export function BudgetsPage({ a, place, go, cold, stale, shown, setShown }: PageProps) {
  const setup = place.view === "setup" && a.can.approve;
  const [q, setQ] = useState("");
  const [car, setCar] = useState<string | null>(null);
  const listRef = useRef<DataListHandle>(null);
  const rows = useMemo(() => a.pur.budgets.filter((b) => (!car || b.project_id === car) && (!q.trim() || `${b.project_code} ${b.name}`.toLowerCase().includes(q.trim().toLowerCase()))), [a.pur.budgets, car, q]);
  const scale = Math.max(1, ...a.pur.budgets.map((b) => Math.max(b.budget_cents, b.spent_cents + b.committed_cents + b.planned_cents)));
  const find = (k: string | null | undefined) => (k ? (a.pur.budgets.find((b) => lineKey(b) === k || b.budget_line_id === k || b.name === k) ?? null) : null);
  const [sel, setSelRaw] = useState<Selection>(() => { const b = find(place.sel); return b ? (cold ? coldSelection(lineKey(b)) : handSelection(lineKey(b))) : NO_SELECTION; });
  useEffect(() => { const b = find(place.sel); if (b && only(sel) !== lineKey(b)) { setSelRaw(handSelection(lineKey(b))); requestAnimationFrame(() => listRef.current?.reveal(lineKey(b))); } }, [place.sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo<ListGroup<BudgetRow>[]>(() => {
    const order = (p: string | null) => (p ? a.pur.projects.findIndex((x) => x.id === p) : 99);
    const by = new Map<string | null, BudgetRow[]>();
    for (const b of rows) by.set(b.project_id, [...(by.get(b.project_id) ?? []), b]);
    return [...by].sort((x, y) => order(x[0]) - order(y[0])).map(([p, xs]) => {
      const left = xs.reduce((s, b) => s + remaining(b), 0);
      return { id: p ?? "team", title: p ? (a.pur.projects.find((x) => x.id === p)?.car_code ?? "") : "Whole team", items: [...xs].sort((x, y) => y.budget_cents - x.budget_cents), command: <span className="nx-q nx-num nx-ag-w4">{roundMoney(xs.reduce((s, b) => s + b.budget_cents, 0))}, {left < 0 ? `${moneyText(-left)} over` : `${moneyText(left)} left`}</span> };
    });
  }, [rows, a.pur.projects]);
  const all = groups.flatMap((g) => g.items);
  useEffect(() => { if (sel.ids.size === 0 && all[0]) setSelRaw(coldSelection(lineKey(all[0]))); }, [all.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusOnShow(() => listRef.current?.focus());
  const b = all.find((x) => lineKey(x) === only(sel)) ?? null;
  const detail = useDetail(a, b);
  const [seasons, setSeasons] = useState<Season[] | null>(null);
  useEffect(() => { let on = true; fetchSeasons(a.client).then((s) => on && setSeasons(s), () => {}); return () => { on = false; }; }, [a.client]);
  const season = seasons?.find((s) => s.is_current) ?? null;

  const columns = useMemo<Column<BudgetRow>[]>(() => [
    { id: "g", head: "", width: 18, cell: (x) => <SubteamGlyph code={codeOf(a, x)} /> },
    { id: "name", head: "Budget", width: 168, winWidth: 184, cell: (x) => <Two a={x.name} b={x.budget_line_id ? (x.subteam_ids.length > 1 ? plural(x.subteam_ids.length, "subteam") : undefined) : "No budget line"} /> },
    { id: "bar", head: "Spent, on order, on the list, left", width: "flex", min: 90, cell: (x) => <LineBar b={x} code={codeOf(a, x)} scale={scale} /> },
    { id: "budget", head: "Budget", width: 78, winWidth: 88, align: "end", hideBelow: 600, cell: (x) => <span className="nx-q nx-num">{roundMoney(x.budget_cents)}</span> },
    { id: "spent", head: "Spent", width: 92, winWidth: 104, align: "end", hideBelow: 520, cell: (x) => <span className="nx-num">{moneyText(x.spent_cents)}</span> },
    { id: "left", head: "Left", headTip: "Budget less spent and on order", width: 112, winWidth: 124, align: "end", cell: (x) => {
      const left = remaining(x);
      const after = left - x.planned_cents;
      return <span className={`nx-ag-after${left < 0 ? " nx-danger" : ""}`}><span className="nx-num">{moneyText(left)}</span>{left >= 0 && after < 0 && <em className="nx-danger" data-tip={`${moneyText(-after)} over when everything on the list is bought`}>over with the list</em>}{left < 0 && <em><OverMark size={11} /> over</em>}</span>;
    } },
  ], [a, scale]);

  // One subteam is the sheet's own filter. Several go along with the place: the saved filter, which the classic look reads too, holds one.
  const parts = (x: BudgetRow) => { try { localStorage.setItem("helios:agora:abacus", JSON.stringify({ ...JSON.parse(localStorage.getItem("helios:agora:abacus") ?? "{}"), view: "builtin:all", tab: x.subteam_ids.length === 1 ? x.subteam_ids[0] : null })); if (x.project_id) localStorage.setItem("helios:purchasing:project", x.project_id); } catch { /* private mode */ } go(x.subteam_ids.length > 1 ? { at: "all", view: teamsView(x.subteam_ids) } : { at: "all" }); };
  const menu = (x: BudgetRow): MenuItem[] => [
    { label: "Its parts", run: () => parts(x) },
    a.can.books && { label: "Its ledger lines", run: () => go({ at: "ledger", view: budgetLines(x.project_id, x.subteam_ids) }) },
    a.can.approve && "-", a.can.approve && { label: "Set budgets...", run: () => go({ at: "budgets", view: "setup" }) },
  ];
  const tot = a.pur.budgets.reduce((t, x) => ({ b: t.b + x.budget_cents, s: t.s + x.spent_cents }), { b: 0, s: 0 });

  const spentPts = useSpent(detail.rows);
  if (setup) return (
    <>
      <ModuleBar title="Set budgets" sub="Seasons and their budget lines" commands={<Button onClick={() => go({ at: "budgets" })}>Done</Button>} />
      <Frame list={<BudgetSetup a={a} />} />
    </>
  );

  const t0 = season?.starts_on ?? spentPts[0]?.[0] ?? today();
  const t1 = season?.ends_on ?? today();
  return (
    <>
      <ModuleBar
        title="Budgets" sub={stale ?? (a.pur.budgets.length ? `${moneyText(tot.s)} spent of ${roundMoney(tot.b)}` : "No budget lines")}
        commands={<>
          {a.can.approve && <Button icon={IconSettings} onClick={() => go({ at: "budgets", view: "setup" })}>Set budgets...</Button>}
          {a.pur.projects.length > 1 && <Command className="nx-ag-carpick" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: "Both cars", checked: !car, run: () => setCar(null) }, ...a.pur.projects.map((p): MenuItem => ({ label: p.car_code, checked: car === p.id, run: () => setCar(p.id) }))])}>{a.pur.projects.find((p) => p.id === car)?.car_code ?? "Both cars"}</Command>}
        </>}
        filter={{ value: q, onChange: setQ, placeholder: "Filter budgets", onLeave: () => listRef.current?.focus() }} inspector={{ shown, onChange: setShown }}
      />
      <Frame
        shown={shown} stripId="chart" stripHeight={164}
        list={
          <div className="nx-ag-listwrap">
            <DataList ref={listRef} help="agora.budget" onOpen={() => setShown(true)} label="Budgets" groups={groups} getId={lineKey} getLabel={(x) => x.name} describe={(x) => `${moneyText(remaining(x))} left of ${moneyText(x.budget_cents)}`} columns={columns} rowHeight={44} multi={false} selection={sel} onSelect={(s) => { setSelRaw(s); go({ at: "budgets", sel: only(s) ?? undefined }, { replace: true }); }} menu={menu} pad={6}
              empty={q ? <Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing here matches that.</Empty> : <Empty action={a.can.approve ? <Button onClick={() => go({ at: "budgets", view: "setup" })}>Set budgets...</Button> : undefined}>No budget lines you can see. Execs set them per car and season.</Empty>} />
          </div>
        }
        insp={b ? (
          <Inspector label={b.name}>
            <div className="nx-ag-head nx-ag-headtop">
              <h2 className="nx-h-obj nx-ag-tn"><SubteamGlyph code={codeOf(a, b)} size={18} />{[b.project_code, b.name].filter(Boolean).join(" ")}</h2>
              <p className="nx-ag-bigm"><b className={remaining(b) < 0 ? "nx-danger" : ""}>{moneyText(Math.abs(remaining(b)))}</b><span className="nx-q">{remaining(b) < 0 ? "over" : "left of"} {remaining(b) < 0 ? `a budget of ${moneyText(b.budget_cents)}` : moneyText(b.budget_cents)}</span></p>
              <LineBar b={b} code={codeOf(a, b)} scale={Math.max(b.budget_cents, b.spent_cents + b.committed_cents + b.planned_cents)} height={12} />
            </div>
            <div className="nx-ag-body">
              <dl className="nx-ag-legend" style={{ "--c": subteamColor(codeOf(a, b)), "--s": subteamColor(codeOf(a, b), "soft") } as React.CSSProperties}>
                <dt><i className="nx-spd" />Spent</dt><dd>{moneyText(b.spent_cents)}</dd>
                <dt><i className="nx-com" />On order, not charged</dt><dd>{moneyText(b.committed_cents)}</dd>
                <dt><i className="nx-pln" />Still on the list</dt><dd>{moneyText(b.planned_cents)}</dd>
                <dt className="nx-q">Left after the list</dt><dd className={remaining(b) - b.planned_cents < 0 ? "nx-danger" : ""}>{moneyText(remaining(b) - b.planned_cents)}</dd>
              </dl>
              {b.subteam_ids.length > 1 && <p className="nx-q">{b.subteam_ids.map((id) => a.pur.subteams.find((s) => s.id === id)?.name).filter(Boolean).join(", ")}</p>}
              {!b.budget_line_id && <p className="nx-b5">This spending is tagged to a subteam no budget line covers.{a.can.approve ? " Add a line for it, or tag the charges again in the ledger." : ""}</p>}
              <div className="nx-actions"><Button onClick={() => parts(b)}>Its parts</Button>{a.can.books && <Button onClick={() => go({ at: "ledger", view: budgetLines(b.project_id, b.subteam_ids) })}>Its lines</Button>}</div>
              {detail.error && !detail.rows ? <ErrorBlock detail={detail.error} onRetry={detail.retry}>What is in it could not be read.</ErrorBlock>
                : !detail.rows ? <p className="nx-q">Reading what is in it</p>
                : detail.rows.length === 0 ? <p className="nx-q">Nothing in this line yet.</p>
                : (["spent", "committed", "planned"] as const).map((k) => <Shares key={k + lineKey(b)} title={k === "spent" ? "Spent" : k === "committed" ? "On order" : "On the list"} rows={detail.rows!.filter((r) => r.bucket === k)} open={(r) => (r.source === "part" && r.item_id ? go({ at: "all", sel: r.item_id }) : r.source === "part" ? go({ at: "all", sel: a.pur.items.find((i) => i.code === r.ref)?.id }) : r.txn_id && a.can.books ? go({ at: "ledger", sel: String(r.txn_id) }) : undefined)} canOpen={(r) => r.source === "part" || (!!r.txn_id && a.can.books)} />)}
            </div>
          </Inspector>
        ) : undefined}
        strip={b ? (
          <div className="nx-ag-chart">
            <StripHead title={`${b.name}, spent`} note={spentPts.length ? (season?.starts_on && season.ends_on && b.budget_cents > 0 ? `Against the same budget spent evenly over ${season.name}` : undefined) : detail.rows ? (b.spent_cents > 0 ? "What was spent carries no dates here." : "Nothing charged yet this season.") : ""} />
            {!spentPts.length && b.spent_cents > 0 ? <NoDates b={b} code={codeOf(a, b)} season={season} /> : <StepLine t0={t0} t1={t1} pts={spentPts} plan={season?.starts_on && season.ends_on && b.budget_cents > 0 ? [[season.starts_on, 0], [season.ends_on, b.budget_cents]] : undefined} planLabel={season?.starts_on && season.ends_on ? `Spent evenly, ${roundMoney(b.budget_cents)}` : undefined} color={subteamColor(codeOf(a, b))} today={today()} />}
          </div>
        ) : undefined}
      />
    </>
  );
}

function useSpent(rows: BudgetShare[] | null): Point[] {
  return useMemo(() => {
    const xs = (rows ?? []).filter((r) => r.bucket === "spent" && r.on_date).sort((x, y) => (x.on_date! < y.on_date! ? -1 : 1));
    let s = 0;
    return xs.map((r): Point => [r.on_date!, (s += r.cents)]);
  }, [rows]);
}

function Shares({ title, rows, open, canOpen }: { title: string; rows: BudgetShare[]; open: (r: BudgetShare) => void; canOpen: (r: BudgetShare) => boolean }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const xs = [...rows].sort((x, y) => y.cents - x.cents);
  return (
    <Section title={title} count={rows.length} className="nx-ag-sec" command={xs.length > 5 ? <Command onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all"}</Command> : undefined}>
      {xs.slice(0, all ? 200 : 5).map((r, k) => (
        <button key={k} type="button" className="nx-ag-lr" aria-disabled={!canOpen(r) || undefined} onClick={() => canOpen(r) && open(r)}>
          <Tile icon={r.source === "ledger" ? IconChartBar : kindIcon(r.label)} /><Two a={r.label || r.ref} b={[r.source === "part" ? r.ref : "Card or bank", r.on_date && dateText(r.on_date)].filter(Boolean).join(", ")} /><span className="nx-num">{moneyText(r.cents)}</span>
        </button>
      ))}
      {all && xs.length > 200 && <p className="nx-q">and {xs.length - 200} more.</p>}
    </Section>
  );
}
