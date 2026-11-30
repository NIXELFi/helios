import { useEffect, useMemo, useRef, useState } from "react";
import { IconAdjustmentsHorizontal, IconArrowsSort, IconFlag } from "@tabler/icons-react";
import { TRACKS, hasTelemetry, isRankable, type SimRun } from "../../modules/sim/api";
import { bestPerCourse, sessionResult, type RecordEvent } from "../../modules/sim/lib/leaderboard";
import { ModuleBar } from "../shell";
import { Button, Command, DataList, Empty, ErrorBlock, Face, Icon, Inspector, LoadingRows, ToolButton, coldSelection, cx, dateText, handSelection, only, openMenu, plural, useStored, type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../kit";
import { useHub, best } from "./hub";
import { DeleteRun, useRunActions } from "./actions";
import { Frame } from "./parts/Frame";
import { CoursePic } from "./parts/CoursePic";
import { RunSide } from "./RunSide";
import { SyncFoot } from "./Sync";
import { courseLabel, courses } from "./model/boards";
import { byDay, courseExtra, filterRuns, lapBars, lapLoss, moments, sortRuns, type RunSort } from "./model/runs";
import { gap, notRanked, notRankedShort, ordinal, span, time, whose } from "./words";

const SORTS: readonly { id: RunSort; label: string }[] = [{ id: "when", label: "Newest" }, { id: "best", label: "Quickest" }, { id: "driver", label: "Driver" }, { id: "course", label: "Course" }];

export function RunsScreen() {
  const hub = useHub();
  const { c, isMe, driver } = hub;
  const place = hub.place.at === "runs" ? hub.place : { at: "runs" as const };
  const mine = !!place.mine && !!driver;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useStored<RunSort>("helios.next.sim.runsort", "when");
  // Where you were a moment ago, not a preference: a filter that outlives the window is one nobody remembers.
  const [ranked, setRanked] = useState(false);
  const [track, setTrack] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [sel, setSel] = useState<Selection>(coldSelection(null));
  const [del, setDel] = useState<SimRun | null>(null);
  const list = useRef<DataListHandle>(null);

  const all = useMemo(() => (mine ? c.allRuns.filter((r) => isMe(r.driverId)) : c.allRuns), [c.allRuns, mine, isMe]);
  const shown = useMemo(() => sortRuns(filterRuns(all, { query, mine: false, ranked, track, driverId: driver?.id ?? null }), sort), [all, query, ranked, track, sort, driver]);
  const said = useMemo(() => moments(c.allRuns), [c.allRuns]);
  const groups = useMemo((): ListGroup<SimRun>[] => sort !== "when" ? [{ id: "all", items: shown }] : byDay(shown).map((d) => ({ id: d.id, title: d.at === null ? "Undated" : dayTitle(d.at), collapsed: folded.has(d.id), items: d.runs })), [shown, sort, folded]);

  // Selected from outside: a search hit, the session note.
  const asked = place.run;
  useEffect(() => {
    if (!asked || !hub.byId.has(asked)) return;
    setSel(handSelection(asked));
    setQuery("");
    list.current?.reveal(asked, "center");
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const selId = only(sel) ?? (sel.ids.size ? null : (shown[0]?.runId ?? null));
  const run = selId ? (hub.byId.get(selId) ?? null) : null;
  const two = sel.ids.size === 2 ? [...sel.ids].map((id) => hub.byId.get(id)).filter((r): r is SimRun => !!r) : [];
  const A = useRunActions(run);

  const columns = useMemo((): Column<SimRun>[] => [
    { id: "c", head: "", width: 46, hideBelow: 560, cell: (r) => <CoursePic track={r.track} /> },
    { id: "d", head: "Driver", width: "flex", min: 130, grow: 1.1, sortable: true, cell: (r) => <span className="nx-sm-dr"><Face name={r.driver} size={18} /><span className={cx("nx-cut", r.synthetic && "nx-q")}>{r.driver}</span></span> },
    { id: "t", head: "Course", width: "flex", min: 110, grow: 1, sortable: true, cell: (r) => { const x = courseExtra(r); return <span className="nx-cut">{courseLabel(r.track).replace(/ 2026$/, "")}{x && <span className="nx-q">, {x}</span>}</span>; } },
    { id: "b", head: "Best", width: 76, winWidth: 84, align: "end", sortable: true, cell: (r) => <span className="nx-num nx-b5">{time(best(r)) || <span className="nx-q">none</span>}</span> },
    { id: "l", head: "Laps", headTip: "Quicker is taller", width: 104, hideBelow: 700, cell: (r) => <Bars run={r} /> },
    { id: "n", head: "Note", width: "flex", min: 120, grow: 1.2, hideBelow: 860, cell: (r) => <Note run={r} ev={said.get(r.runId)} /> },
    { id: "w", head: "When", width: 96, winWidth: 104, align: "end", sortable: true, cell: (r) => <span className="nx-q nx-num">{sort === "when" ? (r.startedAt ? new Date(r.startedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "") : dateText(r.startedAt, { column: true })}</span> },
  ], [said, sort]);

  const menu = (r: SimRun, ids: ReadonlySet<string>): MenuItem[] => {
    const pair = ids.size === 2 ? [...ids].map((id) => hub.byId.get(id)).filter((x): x is SimRun => !!x) : [];
    if (pair.length === 2) return [{ label: "Compare in Logs", why: pairWhy(pair), run: () => c.compareRuns(...order(pair), "") }];
    if (ids.size > 2) return [{ label: `${ids.size} runs`, why: "Two can be compared" }];
    return r.runId === run?.runId ? A.menu(() => setDel(r)) : [
      { label: "Open run", run: () => hub.go({ at: "run", run: r.runId }) },
      { label: "Open in Logs", why: hasTelemetry(r) ? null : "Only the time was shared", run: () => c.openInLogs(r) },
      { label: "Watch replay", why: !hasTelemetry(r) ? "Only the time was shared" : c.canReplay ? null : "The simulator is not on this computer", run: () => c.replay(r.runId, null) },
      "-",
      { label: "Delete...", why: !r.remote || isMe(r.driverId) ? null : "Only its driver can take it down", run: () => setDel(r) },
    ];
  };
  const trackList = courses(c.allRuns).filter((t) => t.runs > 0);
  const filtering = ranked || track !== null;
  const first = c.loading && !c.everRead && !c.allRuns.length;
  const empty = first ? <LoadingRows label="Reading the runs on this computer" /> : c.archiveError && !c.allRuns.length ? <ErrorBlock detail={c.archiveError} onRetry={() => void c.refresh()}>The runs on this computer could not be read.</ErrorBlock>
    : all.length ? <Empty action={<Button onClick={() => { setQuery(""); setRanked(false); setTrack(null); }}>Show all</Button>}>Nothing matches.</Empty>
    : <Empty note={mine ? undefined : !driver ? "Sign in to see the team's." : undefined} action={<Button kind="filled" onClick={() => hub.go({ at: "launch" })}>Go to Launch</Button>}>{mine ? "You have not driven yet." : "Nobody has driven yet."}</Empty>;

  return (
    <>
      <ModuleBar title={mine ? "Your runs" : "Runs"} sub={first ? "Reading" : shown.length === all.length ? plural(all.length, "run") : `${shown.length} of ${plural(all.length, "run")}`}
        commands={<>
          <ToolButton icon={IconArrowsSort} label="Sort" tip={`Sorted by ${SORTS.find((s) => s.id === sort)!.label.toLowerCase()}`} menu onClick={(e) => openMenu(e.currentTarget, SORTS.map((s): MenuItem => ({ label: s.label, checked: s.id === sort, run: () => setSort(s.id) })))} />
          <ToolButton icon={IconAdjustmentsHorizontal} label="Which runs" on={filtering} menu onClick={(e) => openMenu(e.currentTarget, [
            { label: "Only ranked", checked: ranked, run: () => setRanked(!ranked) }, "-", { head: "Course" },
            { label: "All courses", checked: track === null, run: () => setTrack(null) },
            ...trackList.map((t): MenuItem => ({ label: `${t.name}, ${t.runs}`, checked: track === t.track, run: () => setTrack(t.track) })),
          ] as MenuItem[])} />
        </>}
        filter={{ value: query, onChange: setQuery, placeholder: "Filter runs", onLeave: () => list.current?.focus() }}
        inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        body={<>
          <SessionCard onSee={(id) => hub.go({ at: "runs", mine: place.mine, run: id }, { replace: true })} />
          <DataList ref={list} label="Runs" head columns={columns} groups={groups} getId={(r) => r.runId} getLabel={(r) => r.driver} describe={(r) => `${courseLabel(r.track)}, ${time(best(r)) || "no time"}, ${dateText(r.startedAt, { time: true })}`} selection={sel.ids.size ? sel : coldSelection(selId)} onSelect={setSel} onOpen={(r) => hub.go({ at: "run", run: r.runId })} menu={menu}
            sort={sort === "when" ? { id: "w", dir: "desc" } : { id: sort === "best" ? "b" : sort === "driver" ? "d" : "t", dir: "asc" }} onSort={(id) => setSort(id === "b" ? "best" : id === "d" ? "driver" : id === "t" ? "course" : "when")}
            onToggleGroup={(id, shut) => setFolded((f) => { const n = new Set(f); if (shut) n.add(id); else n.delete(id); return n; })}
            onKey={(e, lead) => { if ((e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) && lead && (!lead.remote || isMe(lead.driverId))) { setDel(lead); return true; } return false; }}
            empty={empty} persist="sim.runs" />
        </>}
        side={two.length === 2 ? <Pair a={two[0]!} b={two[1]!} /> : sel.ids.size > 2 ? <Inspector><p className="nx-q">{sel.ids.size} runs. Two can be compared.</p></Inspector> : run ? <RunSide run={run} /> : undefined}
        strip={run && run.laps.length > 0 && sel.ids.size < 2 ? <LapStrip run={run} /> : undefined}
        foot={<SyncFoot />}
      />
      {del && <DeleteRun run={del} onClose={() => setDel(null)} onGone={() => setSel(coldSelection(null))} />}
    </>
  );
}
const dayTitle = (at: number): string => { const t = dateText(new Date(at)); const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() === at ? "Today" : t.includes(":") ? "Today" : t; };
const order = (p: SimRun[]): [SimRun, SimRun] => ((best(p[0]) ?? Infinity) <= (best(p[1]) ?? Infinity) ? [p[0]!, p[1]!] : [p[1]!, p[0]!]);
const pairWhy = (p: SimRun[]): string | null => (p.some((r) => !hasTelemetry(r)) ? "One of them is only a time" : p[0]!.track !== p[1]!.track ? "They are on different courses" : null);

function Bars({ run }: { run: SimRun }) {
  const b = useMemo(() => lapBars(run), [run]);
  if (!b.length) return null;
  return <span className="nx-sm-bars" aria-hidden>{b.map((x) => <i key={x.lap} className={cx(x.best && "nx-sm-bb", x.off && "nx-sm-bo")} style={{ height: Math.round(4 + x.h * 14) }} />)}{run.laps.length > b.length && <span className="nx-q nx-s12">{run.laps.length}</span>}</span>;
}
function Note({ run, ev }: { run: SimRun; ev: RecordEvent | undefined }) {
  const no = notRankedShort(run);
  if (no) return <span className="nx-cut" data-tip={notRanked(run) ?? undefined}>Not ranked<span className="nx-q">, {no}</span></span>;
  if (ev) return <span className="nx-sm-dr"><Icon as={IconFlag} size={14} /><span className="nx-cut">{ev.kind === "record" ? "Record" : "Personal best"}{ev.previous !== null ? `, by ${(ev.previous - ev.time).toFixed(3)}` : ""}</span></span>;
  return <span className="nx-q nx-cut">{run.session ?? ""}</span>;
}

function Pair({ a, b }: { a: SimRun; b: SimRun }) {
  const hub = useHub();
  const [x, y] = order([a, b]);
  const why = pairWhy([a, b]);
  const d = best(x) !== null && best(y) !== null ? best(y)! - best(x)! : null;
  return (
    <Inspector>
      <h2 className="nx-h-obj">Two runs</h2>
      {[x, y].map((r) => <div key={r.runId} className="nx-sm-imp"><Face name={r.driver} size={18} /><span className="nx-cut">{r.driver}</span><b className="nx-num">{time(best(r)) || "no time"}</b></div>)}
      <p className="nx-q">{courseLabel(x.track)}{x.track !== y.track ? ` and ${courseLabel(y.track)}` : d !== null ? `, ${d.toFixed(3)} between them` : ""}.{x.track === y.track && !isSameBoard(x, y) ? " They are on different boards, so the times do not compare." : ""}</p>
      <div className="nx-actions nx-sm-acts"><Button why={why} busy={hub.c.pending?.action === "compare"} onClick={() => hub.c.compareRuns(x, y, "")}>Compare in Logs</Button></div>
      {why && <p className="nx-q nx-s12">{why}.</p>}
      {hub.c.fetching && <p className="nx-q nx-s12">Bringing the lap here.</p>}
    </Inspector>
  );
}
const isSameBoard = (a: SimRun, b: SimRun) => courseExtra(a) === courseExtra(b);

/** The sectors of every lap, as long as they took and as high as they lost. */
export function LapStrip({ run, value, onPick }: { run: SimRun; value?: number | null; onPick?: (lap: number) => void }) {
  const laps = useMemo(() => lapLoss(run), [run]);
  const any = laps.some((l) => l.sectors.length);
  const top = Math.max(0.05, ...laps.flatMap((l) => l.sectors.map((s) => Math.min(s.loss, 3))), ...laps.filter((l) => !l.sectors.length && !l.off).map((l) => Math.min(l.loss, 3)));
  const driven = run.stats.durationS;
  // The best stands at two fifths; what a sector or lap lost stands on top of it.
  const most = Math.max(top, ...laps.filter((l) => !l.off).map((l) => Math.min(3, l.loss)));
  const barOf = (loss: number, lap: number) => 40 + 60 * Math.sqrt(Math.min(3, Math.max(loss, 0.4 * Math.max(0, lap))) / (most || 1));
  return (
    <div className="nx-sm-lapstrip">
      <div className="nx-striphead"><span className="nx-b6">Laps</span><span className="nx-q nx-num">{plural(run.laps.length, "lap")}, {span(driven)}, by {run.driver}</span>{any && <span className="nx-sm-key"><span><i style={{ background: "var(--nx-best)" }} />best sector</span><span><i style={{ background: "var(--nx-loss)" }} />time lost</span></span>}</div>
      <div className="nx-sm-lapbars nx-scroll">
        {laps.map((l) => (
          <button key={l.lap} type="button" tabIndex={onPick ? 0 : -1} className={cx("nx-sm-lapbar", value === l.lap && "nx-sel", l.off && "nx-sm-off")} aria-label={`Lap ${l.lap}, ${time(l.total)}`} aria-pressed={onPick ? value === l.lap : undefined} onClick={() => onPick?.(l.lap)} style={{ cursor: onPick ? undefined : "default" }}>
            <span className="nx-sm-lapsecs">
              {l.sectors.length ? l.sectors.map((s, i) => <i key={i} data-tip={`S${i + 1} ${s.time.toFixed(3)}${s.loss > 0.0005 ? `, ${gap(s.loss)}` : ", the best of the run"}`} style={{ flexGrow: s.time, height: `${barOf(s.loss, l.loss)}%`, background: l.off ? "var(--nx-line2)" : s.best ? "var(--nx-best)" : s.loss > 0.0005 ? "var(--nx-loss)" : "var(--nx-glyph)" }} />) : <i style={{ flexGrow: 1, height: `${barOf(Math.max(0, l.loss), l.loss)}%`, background: l.off ? "var(--nx-line2)" : l.best ? "var(--nx-best)" : "var(--nx-loss)" }} />}
            </span>
            <span className="nx-sm-lapcap nx-num"><b>{time(l.total)}</b><span className="nx-q">{l.off ? "off course" : l.best ? "Best" : gap(l.loss)}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** What just happened, where the runs are. It never takes the window over. */
function SessionCard({ onSee }: { onSee: (id: string) => void }) {
  const hub = useHub();
  const { c, isMe } = hub;
  if (!c.session) return null;
  const runs = c.sessionRuns;
  const close = () => c.setSession(null);
  if (!runs.length) return <div className="nx-sm-session"><p>The simulator closed without filing a run.<span className="nx-q"> A run is filed when a lap is finished and recording is on.</span></p><Command onClick={close}>Dismiss</Command></div>;
  const by = bestPerCourse(runs);
  const head = by[0] ?? null;
  const r = head ? (runs.find((x) => x.runId === head.runId) ?? null) : null;
  const res = r ? sessionResult([...c.allRuns], r) : null;
  const why = r && !isRankable(r) ? notRanked(r) : null;
  const laps = runs.reduce((n, x) => n + (x.stats.laps ?? 0), 0);
  const cones = runs.reduce((n, x) => n + (x.stats.totalCones ?? 0), 0);
  const off = runs.reduce((n, x) => n + (x.stats.totalOffCourse ?? 0), 0);
  const unranked = runs.filter((x) => !isRankable(x)).length;
  const line = !r ? "No lap set a time." : why ? `Not ranked, ${why}.` : res?.record ? `The record on this board${res.previousBest !== null && res.improvement! > 0 ? `, ${res.improvement!.toFixed(3)} off ${whose(r, isMe)} best` : ""}.` : res?.previousBest === null ? `${whose(r, isMe) === "your" ? "Your" : whose(r, isMe)} first time on this board.` : res!.improvement! > 0.0005 ? `${res!.improvement!.toFixed(3)} better than ${whose(r, isMe)} best.` : `${Math.abs(res!.improvement ?? 0).toFixed(3)} off ${whose(r, isMe)} best.`;
  const standing = res?.standing.entry && !res.record && res.standing.isDriversBest ? ` ${ordinal(res.standing.entry.rank)} of ${res.standing.board?.entries.length ?? 1}.` : "";
  return (
    <div className="nx-sm-session" role="status">
      <div className="nx-sm-sesmain">
        <p><b>The session is over.</b> {r ? <>{courseLabel(r.track)} <b className="nx-num">{time(best(r))}</b>. </> : null}{line}{standing}</p>
        <p className="nx-q nx-s12 nx-num">{plural(runs.length, "run")}, {plural(laps, "lap")}, {span(runs.reduce((n, x) => n + x.stats.durationS, 0))}, {plural(cones, "cone")}{off ? `, ${off} off course` : ""}{unranked ? `, ${unranked} not ranked` : ""}.{by.slice(1).map((x) => ` ${TRACKS.find((t) => t.id === x.track)?.name ?? courseLabel(x.track)} ${time(x.best)}.`).join("")}</p>
      </div>
      {r && <Button onClick={() => onSee(r.runId)}>Show it</Button>}
      {r && <Button why={!hasTelemetry(r) ? "This run has no log" : c.canReplay ? null : "The simulator is not on this computer"} onClick={() => c.replay(r.runId, null)}>Replay</Button>}
      <Command onClick={close}>Dismiss</Command>
    </div>
  );
}
