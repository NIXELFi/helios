/* Who is quickest on a course, where the chosen driver gains and loses, and how the record fell. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconAdjustmentsHorizontal, IconPlayerPlayFilled } from "@tabler/icons-react";
import { CONSISTENCY_MIN_RUNS, CONSISTENCY_WINDOW, buildActivity, buildImprovements, compareOwnSector, compareRecord, type ConsistencyEntry, type DriverEntry } from "../../modules/sim/lib/leaderboard";
import { hasTelemetry, type SimRun } from "../../modules/sim/api";
import { ModuleBar } from "../shell";
import { OS, Button, Command, DataList, Empty, ErrorBlock, Face, Inspector, LoadingRows, Section, ToolButton, coldSelection, cx, dateText, firstName, handSelection, only, openMenu, plural, tokens, useMedia, useSize, useStored, useThemeTick, type Column, type DataListHandle, type MenuItem, type Selection } from "../kit";
import { TrackRibbon, type Colored } from "../cfd/parts/Track";
import { SpeedKey, speedColors } from "./parts/speed";
import { useHub, useLap, best } from "./hub";
import { DeleteRun, useRunActions } from "./actions";
import { Frame } from "./parts/Frame";
import { tracedLine } from "./parts/CoursePic";
import { boardFor, courseLabel, deviceName, modelName, recordSteps, type Board as B } from "./model/boards";
import { gapTo, outline, slope } from "./model/trace";
import { RunSide } from "./RunSide";
import { SyncFoot } from "./Sync";
import { gap, ordinal, time, who, whose } from "./words";

type Mode = "fastest" | "average";

export function BoardScreen() {
  const hub = useHub();
  const { c, isMe } = hub;
  const track = hub.place.at === "board" ? (hub.place.track ?? "autocross") : "autocross";
  const [mode, setMode] = useStored<Mode>("helios.next.sim.mode", "fastest");
  const b = useMemo(() => boardFor(c.allRuns, track, hub.pick), [c.allRuns, track, hub.pick]);
  const entries = b.board?.entries ?? [];
  const avg = b.average?.entries ?? [];
  const [sel, setSel] = useState<Selection>(coldSelection(null));
  const list = useRef<DataListHandle>(null);
  const boardKey = `${track}|${b.device}|${b.model}|${b.era}`;
  useEffect(() => setSel(coldSelection(null)), [boardKey]);
  const meRow = entries.find((e) => isMe(e.driverId));
  const rows: readonly (DriverEntry | ConsistencyEntry)[] = mode === "average" ? avg : entries;
  const selId = only(sel) ?? (mode === "average" ? (avg.find((e) => isMe(e.driverId)) ?? avg[0])?.driverId : (meRow ?? entries[0])?.driverId) ?? null;
  const entry = rows.find((e) => e.driverId === selId) ?? null;
  const run = entry ? (hub.byId.get(entry.runId) ?? null) : null;
  const leaderE = entries[0] ?? null;
  const leaderRun = leaderE ? (hub.byId.get(leaderE.runId) ?? null) : null;
  const A = useRunActions(run);
  const [del, setDel] = useState<SimRun | null>(null);

  const boardMenu = (): MenuItem[] => [
    { head: "Controls" },
    ...b.devices.map((d): MenuItem => ({ label: deviceName(d), checked: d === b.device, run: () => hub.setPick({ device: d, model: null, era: null }) })),
    "-",
    { head: "Car" },
    ...b.models.map((m): MenuItem => ({ label: modelName(m), checked: m === b.model, run: () => hub.setPick({ model: m, era: null }) })),
    ...(b.eras.length > 1 ? (["-", { head: "Physics" }, ...b.eras.map((e): MenuItem => ({ label: e === b.currentEra ? `Now, revision ${e}` : `Revision ${e}`, checked: e === b.era, run: () => hub.setPick({ era: e }) }))] as MenuItem[]) : []),
  ];
  const first = c.loading && !c.everRead && !c.allRuns.length;
  const sub = first ? "Reading" : !b.runs.length ? "Nobody yet" : `${plural(entries.length, "driver")}, ${deviceName(b.device).toLowerCase()}${b.models.length > 1 || b.model === 3 ? `, ${modelName(b.model).toLowerCase()}` : ""}${b.era !== b.currentEra ? `, revision ${b.era}` : ""}`;

  const nS = Math.max(0, ...entries.map((e) => e.bestSectors.length));
  const fastCols = useMemo((): Column<DriverEntry>[] => {
    const span = Math.max(0.001, entries.length > 1 ? entries[Math.min(entries.length - 1, 12)]!.best - entries[0]!.best : 1);
    return [
      { id: "r", head: "", width: 30, align: "end", cell: (e) => <span className="nx-q nx-num">{e.rank}</span> },
      { id: "d", head: "Driver", width: "flex", min: 150, cell: (e) => <span className="nx-sm-dr"><Face name={e.driver} size={18} /><span className="nx-cut">{e.driver}</span>{isMe(e.driverId) && <span className="nx-q">you</span>}</span> },
      { id: "b", head: "Best", width: 70, winWidth: 78, align: "end", cell: (e) => <span className="nx-num nx-b5">{time(e.best)}</span> },
      { id: "g", head: leaderE ? `Gap to ${isMe(leaderE.driverId) ? "you" : firstName(leaderE.driver)}` : "Gap", width: 128, hideBelow: 600, cell: (e) => (e.rank === 1 ? "" : <span className="nx-sm-gap"><i style={{ width: Math.max(4, Math.min(60, ((e.best - entries[0]!.best) / span) * 60)) }} /><span className="nx-q nx-num">{gap(e.best - entries[0]!.best)}</span></span>) },
      ...Array.from({ length: Math.min(4, nS) }, (_, i): Column<DriverEntry> => ({ id: `s${i}`, head: `S${i + 1}`, headTip: "Their best in this sector, cones included", width: 58, winWidth: 64, align: "end", hideBelow: 800, cell: (e) => { const s = e.bestSectors[i]; const rec = b.board?.sectorRecords[i]; return s ? <span className={cx("nx-num", rec && s.runId === rec.runId && s.lap === rec.lap && "nx-sm-bests")}>{s.time.toFixed(3)}</span> : ""; } })),
      { id: "th", head: "Best sectors", headTip: "Their own best sectors added up", width: 88, winWidth: 96, align: "end", hideBelow: 940, cell: (e) => <span className="nx-q nx-num">{e.theoretical === null ? "" : time(e.theoretical)}</span> },
      { id: "n", head: "Runs", width: 46, align: "end", hideBelow: 680, cell: (e) => <span className="nx-q nx-num">{e.runs}</span> },
      { id: "w", head: "Set", width: 86, align: "end", hideBelow: 520, cell: (e) => <span className="nx-q">{dateText(e.when, { column: true })}</span> },
    ];
  }, [entries, nS, leaderE, b.board, isMe]);
  const avgCols = useMemo((): Column<ConsistencyEntry>[] => [
    { id: "r", head: "", width: 30, align: "end", cell: (e) => <span className="nx-q nx-num">{e.rank}</span> },
    { id: "d", head: "Driver", width: "flex", min: 150, cell: (e) => <span className="nx-sm-dr"><Face name={e.driver} size={18} /><span className="nx-cut">{e.driver}</span>{isMe(e.driverId) && <span className="nx-q">you</span>}</span> },
    { id: "a", head: "Average", headTip: `Of their newest ${CONSISTENCY_WINDOW} clean runs`, width: 76, align: "end", cell: (e) => <span className="nx-num nx-b5">{time(e.average)}</span> },
    { id: "g", head: "Gap", width: 66, align: "end", cell: (e) => (e.rank === 1 ? "" : <span className="nx-q nx-num">{gap(e.gap)}</span>) },
    { id: "s", head: "Spread", headTip: "How far a typical run is from the average", width: 70, align: "end", cell: (e) => <span className="nx-q nx-num">{e.spread.toFixed(3)}</span> },
    { id: "b", head: "Best", width: 70, align: "end", hideBelow: 520, cell: (e) => <span className="nx-q nx-num">{time(e.best)}</span> },
    { id: "n", head: "Runs", width: 60, align: "end", hideBelow: 480, cell: (e) => <span className="nx-q nx-num">{e.counted} of {CONSISTENCY_WINDOW}</span> },
    { id: "w", head: "Latest", width: 90, align: "end", hideBelow: 600, cell: (e) => <span className="nx-q">{dateText(e.latest, { column: true })}</span> },
  ], [isMe]);

  const openRun = (e: { runId: string }) => hub.go({ at: "run", run: e.runId });
  const rowMenu = (e: { runId: string; driverId: string }): MenuItem[] => { const r = hub.byId.get(e.runId); return r ? rowItems(r) : []; };
  const rowItems = (r: SimRun): MenuItem[] => [
    { label: "Open run", run: () => hub.go({ at: "run", run: r.runId }) },
    { label: "Open in Logs", why: hasTelemetry(r) ? null : "Only the time was shared", run: () => c.openInLogs(r) },
    { label: "Watch replay", why: !hasTelemetry(r) ? "Only the time was shared" : c.canReplay ? null : "The simulator is not on this computer", run: () => c.replay(r.runId, null) },
    { label: `Drive against ${isMe(r.driverId) ? "your" : whose(r, isMe)} ${time(best(r))}`, why: !hub.driver ? "Sign in to drive" : !hasTelemetry(r) ? "Only the time was shared" : c.canReplay ? null : "The simulator is not on this computer", run: () => c.chase(r) },
    ...sectorMenu(b, r, hub),
  ];
  const average = b.average;
  const empty = first ? <LoadingRows label="Reading the runs on this computer" /> : c.archiveError && !c.allRuns.length ? <ErrorBlock detail={c.archiveError} onRetry={() => void c.refresh()}>The runs on this computer could not be read.</ErrorBlock> : (
    <Empty note={b.runs.length ? `Driven, but not ranked: ${b.unranked}.` : !hub.driver ? "Sign in to see the team's times." : undefined} action={<Button kind="filled" onClick={() => hub.go({ at: "launch", track })}>Drive it</Button>}>
      {mode === "average" && entries.length ? `Nobody has ${CONSISTENCY_MIN_RUNS} clean runs here yet.` : `Nobody has a time on ${courseLabel(track)} yet.`}
    </Empty>
  );
  const body = mode === "average" ? (
    <DataList ref={list} label="Average" head columns={avgCols} groups={[{ id: "a", items: avg }]} getId={(e) => e.driverId} getLabel={(e) => e.driver} selection={only(sel) ? sel : coldSelection(selId)} onSelect={setSel} multi={false} onOpen={openRun} menu={rowMenu} empty={empty} />
  ) : (
    <DataList ref={list} label="Fastest lap" head columns={fastCols} groups={[{ id: "f", items: entries }]} getId={(e) => e.driverId} getLabel={(e) => e.driver} describe={(e) => `${ordinal(e.rank)}, ${time(e.best)}`} selection={only(sel) ? sel : coldSelection(selId)} onSelect={setSel} multi={false} onOpen={openRun} menu={rowMenu} empty={empty} persist="sim.board" />
  );

  const [colored, setColored] = useState(false);
  const wide = useMedia("(min-width: 1800px)");
  const low = useMedia("(max-height: 799px)");
  const stageH = low ? 208 : wide ? 320 : 268;

  return (
    <>
      <ModuleBar<Mode> title={courseLabel(track)} sub={sub} views={{ items: [{ id: "fastest", label: "Fastest lap" }, { id: "average", label: `Last ${CONSISTENCY_WINDOW} laps` }], value: mode, onChange: setMode, label: "Ranked by" }} commands={<ToolButton icon={IconAdjustmentsHorizontal} label="Which board" tip={`${deviceName(b.device)}, ${modelName(b.model)}, physics ${b.era}`} menu onClick={(e) => openMenu(e.currentTarget, boardMenu())} />} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        fill={colored && entries.length > 0 && entries.length < 10}
        stageHeight={colored ? undefined : stageH}
        bodyHeight={ROW + 44 + entries.length * ROW + (mode === "average" && average && average.pending.length > 0 ? 28 : 0)}
        stage={entries.length > 0 || tracedLine(track) ? <BoardStage b={b} run={run} leader={leaderRun} entry={entries.find((e) => e.driverId === selId) ?? null} onColored={setColored} /> : undefined}
        body={<>{body}{mode === "average" && average && average.pending.length > 0 && <p className="nx-sm-pend nx-q nx-s12 nx-cut" data-tip={average.pending.map((p) => `${p.driver} ${p.counted} of ${CONSISTENCY_MIN_RUNS}`).join(", ")}>Not enough clean runs yet: {average.pending.map((p) => `${p.driver} ${p.counted} of ${CONSISTENCY_MIN_RUNS}`).join(", ")}</p>}</>}
        side={run ? <RunSide run={run} /> : c.allRuns.length ? <Inspector><Season b={b} /></Inspector> : undefined}
        strip={entries.length > 0 ? <RecordStrip runs={b.runs} focus={selId} onPick={(id) => { const e = entries.find((x) => x.runId === id); const r = hub.byId.get(id); if (e) setSel(handSelection(e.driverId)); else if (r) hub.go({ at: "run", run: id }); }} /> : undefined}
        foot={<SyncFoot extra={b.unranked ? `${plural(b.board?.unrankedCount ?? 0, "run")} not ranked` : undefined} extraTip={b.unranked} />}
      />
      {del && <DeleteRun run={del} onClose={() => setDel(null)} />}
    </>
  );
}

const ROW = OS === "win" ? 32 : 28;

function sectorMenu(b: B, r: SimRun, hub: ReturnType<typeof useHub>): MenuItem[] {
  const board = b.board;
  if (!board || !hub.driver) return [];
  const me = hub.driver.id;
  const own = r.driverId === me;
  const n = board.sectorRecords.length;
  if (!n) return [];
  return ["-", { label: own ? "Your sectors" : "Record sectors", items: Array.from({ length: n }, (_, i): MenuItem => {
    const cmp = own ? compareOwnSector(b.runs, board, i, me) : compareRecord(b.runs, board, i, me);
    if (!cmp) return { label: `S${i + 1}`, why: "No clean time" };
    const t = `S${i + 1}, ${cmp.target.time.toFixed(3)} by ${cmp.target.driverId === me ? "you" : firstName(cmp.target.driver)}`;
    return { label: t, items: [
      { label: "Watch it in the simulator", why: hub.c.canReplay ? null : "The simulator is not on this computer", run: () => hub.c.watchSector(cmp) },
      { label: "Beside yours in Logs", why: cmp.against ? null : "You have no lap here to put beside it", run: () => hub.c.compareSector(cmp) },
    ] };
  }) }];
}

/** The quickest anyone has done a sector, against yours. */
function sectorItems(b: B, i: number, hub: ReturnType<typeof useHub>): MenuItem[] {
  const cmp = b.board && hub.driver ? compareRecord(b.runs, b.board, i, hub.driver.id) : null;
  if (!cmp) return [{ label: `S${i + 1}`, why: hub.driver ? "No clean time" : "Sign in" }];
  return [
    { head: `S${i + 1}, ${cmp.target.time.toFixed(3)} by ${cmp.target.driverId === hub.driver!.id ? "you" : cmp.target.driver}` },
    { label: "Watch it in the simulator", why: hub.c.canReplay ? null : "The simulator is not on this computer", run: () => hub.c.watchSector(cmp) },
    { label: "Beside yours in Logs", why: cmp.against ? null : "You have no lap here to put beside it", run: () => hub.c.compareSector(cmp) },
  ];
}

function BoardStage({ b, run, leader, entry, onColored }: { b: B; run: SimRun | null; leader: SimRun | null; entry: DriverEntry | null; onColored: (v: boolean) => void }) {
  const hub = useHub();
  const { c, isMe } = hub;
  const tick = useThemeTick();
  const mine = useLap(run, run?.stats.bestLapNumber ?? null);
  const isLeader = !!run && !!leader && run.runId === leader.runId;
  const theirs = useLap(isLeader ? null : leader, leader?.stats.bestLapNumber ?? null);
  const traced = tracedLine(b.track);
  const line = useMemo(() => traced?.line ?? (mine.trace ? outline(mine.trace) : theirs.trace ? outline(theirs.trace) : null), [traced, mine.trace, theirs.trace]);
  const both = mine.trace && theirs.trace && !isLeader;
  // A bare outline needs little: it is fitted to the width under the time, and the table gets the rest.
  const colored = !!(mine.trace || theirs.trace);
  useLayoutEffect(() => { onColored(colored); }, [colored, onColored]);
  // Sector gaps stand under the time: the course keeps to the right of them, for every driver alike.
  const beside = colored || (b.board?.sectorRecords.length ?? 0) > 1;
  const [play, setPlay] = useState<number | null>(null);
  useEffect(() => setPlay(null), [run?.runId, leader?.runId]);
  const colors = useMemo((): Colored[] => {
    void tick;
    if (!both) return speedColors(mine.trace ?? theirs.trace);
    const t = tokens(document.querySelector(".nx"), ["gain", "loss", "glyph"]);
    const g = gapTo(mine.trace!, theirs.trace!, 200);
    const sl = slope(g);
    const end = g[g.length - 1]!.s || 1;
    const top = Math.max(1e-6, ...sl.map(Math.abs));
    return g.map((p, i) => { const k = Math.abs(sl[i]!) / top; return { frac: p.s / end, color: k < 0.06 ? t.glyph : sl[i]! > 0 ? t.loss : t.gain, width: 3 + Math.round(k * 4) * 1.6 }; });
  }, [both, mine.trace, theirs.trace, tick]);
  const marks = useMemo(() => { const s = b.board?.sectorRecords.length ?? 0; return s > 1 && mine.trace && run ? sectorFracs(run, mine.trace) : []; }, [b.board, mine.trace, run]);
  const A = useRunActions(run);
  const pb = A.myBest;
  const me = !!run && isMe(run.driverId);
  const L = leader;
  const status = entry && L ? (entry.rank === 1 ? (hub.local ? "The quickest on this computer." : "The record.") : `${ordinal(entry.rank)}, ${(entry.best - (b.board?.entries[0]?.best ?? entry.best)).toFixed(3)} behind ${who(L, isMe)}.`) : "";
  const secs = entry && b.board ? entry.bestSectors.map((s, i) => { const r = b.board!.sectorRecords[i]; return s && r ? { i, d: s.time - r.time, t: s.time } : null; }).filter((x): x is { i: number; d: number; t: number } => !!x).slice(0, 4) : [];
  return (
    <section className="nx-stage nx-onstage nx-sm-stage" aria-label="Course">
      {line && line.length > 1 ? <TrackRibbon line={line} closed={traced?.closed ?? false} colors={colors} marks={marks} at={play} pad={beside ? { l: 300, r: 70, t: 40, b: 40 } : { l: 60, r: 60, t: 100, b: 60 }} label={`${courseLabel(b.track)}${both ? `, colored by where ${who(run!, isMe)} gains and loses` : ""}`} onAt={both ? setPlay : undefined} /> : <div className="nx-sm-noline nx-q">{mine.state === "idle" || theirs.state === "idle" ? <><span>The course is drawn from a lap.</span><Command onClick={() => (theirs.state === "idle" ? theirs : mine).load()}>Show {whose(theirs.state === "idle" ? L! : run!, isMe)} lap</Command></> : mine.state === "loading" || theirs.state === "loading" ? "Reading the lap" : "No lap of this course is here to draw it from."}</div>}
      <div className="nx-sm-hero">
        <div className="nx-h-big nx-num">{entry ? time(entry.best) : "No time yet"}</div>
        {run && <div className="nx-sm-who"><Face name={run.driver} size={24} /><b className="nx-h-pane nx-cut">{me ? "You" : run.driver}</b></div>}
        <p className="nx-q">{status}</p>
        {secs.length > 1 && entry && entry.rank > 1 && <div className="nx-sm-secs">{secs.map((s) => <button type="button" key={s.i} aria-haspopup="menu" data-tip={`${s.t.toFixed(3)}, the best is ${(s.t - s.d).toFixed(3)}`} onClick={(e) => openMenu(e.currentTarget, sectorItems(b, s.i, hub))}><span className="nx-q">S{s.i + 1}</span><b className={cx("nx-num", s.d > 0.0005 ? "nx-cf-dn" : "nx-sm-bests")}>{gap(s.d)}</b></button>)}</div>}
      </div>
      {entry && <div className="nx-sm-heroacts">
        {pb && !A.driveWhy(pb) ? <Button kind="filled" icon={IconPlayerPlayFilled} onClick={() => c.chase(pb)}>Drive against your best</Button> : !hub.driver ? <Button kind="filled" onClick={hub.signIn}>Sign in to drive</Button> : <Button kind="filled" icon={IconPlayerPlayFilled} onClick={() => hub.go({ at: "launch", track: b.track })}>Drive it</Button>}
        {run && <Button why={A.noLap} busy={A.pendingIs("logs")} onClick={() => c.openInLogs(run)}>Open in Logs</Button>}
      </div>}
      <div className="nx-sm-stagekey">
        {both ? <><span><i style={{ background: "var(--nx-gain)" }} />faster</span><span><i style={{ background: "var(--nx-loss)" }} />slower than {who(L!, isMe)}</span></>
          : run && !isLeader && L ? (
            mine.state === "idle" || theirs.state === "idle" ? <Command onClick={() => { mine.load(); theirs.load(); }}>{mine.state === "idle" && theirs.state === "idle" ? "Show where the time is" : `Show ${whose(mine.state === "idle" ? run : L, isMe)} lap`}</Command>
              : mine.state === "loading" || theirs.state === "loading" ? <span>Reading the laps</span>
              : [mine, theirs].some((x) => x.state === "failed") ? <><span className="nx-seltext" data-tip={[mine, theirs].find((x) => x.state === "failed")?.error ?? undefined}>The lap could not be fetched</span><Command onClick={() => { mine.load(); theirs.load(); }}>Try again</Command></>
              : <span>{(mine.state === "none" ? `${whose(run, isMe)} lap is not kept, only its time` : theirs.state === "none" ? `${whose(L, isMe)} lap is not kept, only its time` : "The log does not hold that lap")}</span>
          ) : null}
        {!both && (mine.trace || theirs.trace) && <SpeedKey t={(mine.trace ?? theirs.trace)!} />}
        {!both && !mine.trace && !theirs.trace && isLeader && traced && <span>{mine.state === "idle" ? <Command onClick={mine.load}>Color it by speed</Command> : mine.state === "loading" ? "Reading the lap" : "The course. No lap is here to color it by speed"}</span>}
      </div>
    </section>
  );
}
/** Where the sectors end on this lap, from the times the simulator gave them. */
export function sectorFracs(run: SimRun, t: { s: number[]; t: number[]; lap: number }): number[] {
  const lap = run.laps.find((l) => l.lap === t.lap);
  if (!lap || lap.sectors.some((s) => s === null)) return [];
  const end = t.s[t.s.length - 1]! || 1;
  const out: number[] = [];
  let sum = 0;
  for (const s of lap.sectors.slice(0, -1)) {
    sum += s!;
    const i = t.t.findIndex((x) => x >= sum);
    if (i > 0) out.push(t.s[i]! / end);
  }
  return out;
}

/** How the record fell, and one driver's own best over the same time. */
function RecordStrip({ runs, focus, onPick }: { runs: readonly SimRun[]; focus: string | null; onPick: (runId: string) => void }) {
  const hub = useHub();
  const [box, size] = useSize<HTMLDivElement>();
  const { record, own } = useMemo(() => recordSteps(runs, focus), [runs, focus]);
  const w = size.w;
  const H = 118;
  if (!record.length) return <div ref={box} className="nx-sm-rec" />;
  const now = Date.now();
  const t0 = Math.min(record[0]!.at, own[0]?.at ?? Infinity);
  const all = [...record, ...own];
  const lo = Math.min(...all.map((s) => s.time));
  const hi = Math.max(...all.map((s) => s.time));
  const x = (t: number) => 28 + ((t - t0) / (now - t0 || 1)) * Math.max(1, w - 148);
  const y = (v: number) => 14 + ((hi - v) / (hi - lo || 1)) * (H - 52);
  const path = (s: readonly { at: number; time: number }[]) => s.map((p, i) => `${i ? `H${x(p.at).toFixed(1)}V` : `M${x(p.at).toFixed(1)} `}${y(p.time).toFixed(1)}`).join("") + `H${x(now).toFixed(1)}`;
  const ticks = timeTicks(t0, now, Math.max(2, Math.floor(w / 150)));
  const found = record.length > 1 ? record[0]!.time - record[record.length - 1]!.time : 0;
  const focusRun = own[own.length - 1];
  const last = record[record.length - 1]!;
  const same = focusRun?.runId === last.runId;
  return (
    <div className="nx-sm-recwrap">
      <div className="nx-striphead"><span className="nx-b6">The record</span><span className="nx-q nx-num">{record.length > 1 ? `${plural(record.length, "step")}, ${found.toFixed(3)} s found since ${dateText(record[0]!.at)}` : `set ${dateText(record[0]!.at)}`}</span></div>
      <div ref={box} className="nx-sm-rec">
        {w > 0 && (
          <svg width={w} height={H} aria-hidden>
            {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={4} y2={H - 22} className="nx-cf-grid" /><text x={x(t)} y={H - 6} textAnchor="middle" className="nx-cf-axt">{dayText(t)}</text></g>)}
            {own.length > 0 && !same && <path d={path(own)} fill="none" stroke="var(--nx-glyph)" strokeWidth={1.4} />}
            {own.length > 0 && !same && own.map((p) => <circle key={p.runId} cx={x(p.at)} cy={y(p.time)} r={2.8} fill="var(--nx-glyph)" />)}
            <path d={path(record)} fill="none" stroke="var(--nx-ink)" strokeWidth={2} />
          </svg>
        )}
        {w > 0 && record.map((s) => <button key={s.runId} type="button" className="nx-sm-step" style={{ left: x(s.at), top: y(s.time) }} aria-label={`${s.driver}, ${time(s.time)}, ${dateText(s.at)}`} data-tip={`${s.driver}, ${time(s.time)}, ${dateText(s.at)}`} onClick={() => onPick(s.runId)}><Face name={s.driver} size={20} /></button>)}
        {w > 0 && <span className="nx-sm-reclab nx-num nx-b6" style={{ left: x(now) + 8, top: Math.min(H - 34, y(last.time)) }}>{time(last.time)}</span>}
        {w > 0 && focusRun && !same && Math.abs(y(focusRun.time) - y(last.time)) > 14 && <span className="nx-sm-reclab nx-num nx-q" style={{ left: x(now) + 8, top: y(focusRun.time) }}>{hub.isMe(focusRun.driverId) ? "You" : firstName(focusRun.driver)} {time(focusRun.time)}</span>}
      </div>
    </div>
  );
}
/** A midnight is a day, not a time of day. */
const dayText = (t: number): string => { const d = new Date(t); return dateText(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); };
function timeTicks(a: number, b: number, want: number): number[] {
  const D = 864e5;
  const step = [1, 2, 7, 14, 30, 60, 90, 180, 365].find((d) => (b - a) / (d * D) <= want) ?? 365;
  const d0 = new Date(a);
  let t = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 1).getTime();
  const out: number[] = [];
  for (; t < b - step * D * 0.25; t += step * D) out.push(t);
  return out;
}

function Season({ b }: { b: B }) {
  const hub = useHub();
  const a = useMemo(() => buildActivity(hub.c.allRuns), [hub.c.allRuns]);
  const imp = useMemo(() => buildImprovements([...b.runs]).slice(0, 6), [b.runs]);
  if (!a.runs) return <Section title="Sim"><p className="nx-q">Nothing has been driven yet.</p></Section>;
  return (
    <>
      <Section title="The team"><p className="nx-q nx-num">{plural(a.runs, "run")} by {plural(a.drivers, "driver")}, {plural(a.laps, "lap")}, {(a.metresDriven / 1000).toFixed(0)} km, {plural(a.cones, "cone")} hit.</p></Section>
      {imp.length > 0 && <Section title="Found the most">{imp.map((i) => <div key={i.driverId} className="nx-sm-imp"><Face name={i.driver} size={18} /><span className="nx-cut">{i.driver}</span><span className="nx-num nx-cf-up">{gap(-i.gained)}</span></div>)}</Section>}
    </>
  );
}
