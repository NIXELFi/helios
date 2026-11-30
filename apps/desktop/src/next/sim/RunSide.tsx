/* One run beside a list: what it did, against whom, and what can be done with it. */
import { useMemo, useState } from "react";
import { IconDots } from "@tabler/icons-react";
import { DEVICE_CLASSES, deviceClass, hasTrustworthySectors, isRankable, runTheoretical, setupItems, vehicleModelOf, type SimRun } from "../../modules/sim/api";
import { limitsFor } from "../../modules/sim/lib/reach";
import { Button, Command, Face, Facts, Inspector, Section, ToolButton, cx, dateText, openMenu, plural, sizeText, plainError } from "../kit";
import { Delta, linePath } from "../cfd/parts/Panes";
import { useHub, useLap, best } from "./hub";
import { DeleteRun, useRunActions } from "./actions";
import { courseLabel, modelName } from "./model/boards";
import { gapTo, type LapTrace } from "./model/trace";
import { ended, gap, notRanked, ordinal, span, time, who, whose } from "./words";
import { lapCounts, lapSectorPieces } from "../../modules/sim/lib/leaderboard";

export function RunSide({ run, open, filled }: { run: SimRun; open?: boolean; filled?: boolean }) {
  const hub = useHub();
  const { c, isMe } = hub;
  const A = useRunActions(run);
  const { manifest, fileError: error } = A;
  const [del, setDel] = useState(false);
  const me = isMe(run.driverId);
  const st = run.stats;
  const why = notRanked(run);
  const s = A.standing;
  const ref = A.leader && A.leader.runId !== run.runId ? A.leader : A.myBest && A.myBest.runId !== run.runId ? A.myBest : null;
  const mine = useLap(open ? null : run, st.bestLapNumber);
  const theirs = useLap(open ? null : ref, ref?.stats.bestLapNumber ?? null);
  const lim = limitsFor(run.track);
  const shared = me && !run.remote ? c.sharedLapIds.has(run.runId) : null;
  const setup = run.stats.setup ?? null;
  const items = setupItems(manifest?.setup && Object.keys(manifest.setup).length ? manifest.setup : setup, vehicleModelOf(run));
  const aids = [run.assists.traction && "traction control", run.assists.abs && "ABS", run.assists.autoShift && "automatic gearbox"].filter(Boolean).join(", ");
  const place = !isRankable(run) ? null : s?.entry ? `${ordinal(s.entry.rank)}\u00a0of\u00a0${s.board?.entries.length ?? 1}${s.entry.rank > 1 && s.leader ? `, ${gap(s.entry.best - s.leader.best)}` : hub.local ? ", on this computer" : ", the record"}` : null;
  const off = s?.entry && !s.isDriversBest && best(run) !== null ? best(run)! - s.entry.best : null;

  return (
    <Inspector>
      <div className="nx-sm-who">
        <Face name={run.driver} size={24} />
        <h2 className="nx-h-obj nx-cut" data-tip={run.driver}>{run.driver}</h2>
      </div>
      <p className="nx-q">{courseLabel(run.track)}, {dateText(run.startedAt, { time: true })}.{run.session ? ` ${run.session}.` : ""}</p>
      <div className="nx-sm-headline"><b className="nx-num">{time(best(run)) || "No time"}</b><span className="nx-q">{why ? `Not ranked, ${why}.` : off !== null && off > 0 && place ? `${off.toFixed(3)} off ${me ? "your" : "their"} best, which is ${place.split(",")[0]}.` : place ? `${place}.` : ""}</span></div>
      <div className="nx-actions nx-sm-acts">
        {open ? <Button kind={filled ? "filled" : "plain"} why={A.noLap} busy={A.pendingIs("logs")} onClick={() => c.openInLogs(run)}>Open in Logs</Button> : <Button onClick={() => hub.go({ at: "run", run: run.runId })}>Open run</Button>}
        <Button why={A.watchWhy} busy={A.pendingIs("replay")} onClick={() => c.replay(run.runId, null)}>Replay</Button>
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, A.menu(() => setDel(true)), { align: "end" })} />
      </div>
      {A.noLap && <p className="nx-q nx-s12">{A.noLap}.</p>}
      {!A.noLap && A.watchWhy && <p className="nx-q nx-s12">{A.watchWhy}.</p>}
      {!A.noLap && run.remote && !A.busy && <p className="nx-q nx-s12">Opens by fetching {sizeText(run.telemetrySharedBytes ?? 0) || "the lap"}.</p>}
      {c.fetching && A.busy && <p className="nx-q nx-s12">Bringing the lap here.</p>}
      {!open && ref && mine.state === "ready" && (
        <div className="nx-sm-cmp">
          <div className="nx-cf-vsrow"><b className="nx-b6">Against {who(ref, isMe) === "you" ? "your best" : who(ref, isMe)}, {time(best(ref))}</b></div>
          {theirs.state === "ready" ? <MiniCompare a={mine.trace!} b={theirs.trace!} /> : theirs.state === "idle" ? <div className="nx-sm-cmpask"><span className="nx-q">{whose(ref, isMe)} lap is in the team's copy.</span><Command onClick={theirs.load}>Show it</Command></div> : theirs.state === "failed" ? <div className="nx-sm-cmpask"><span className="nx-q nx-seltext">{whose(ref, isMe)} lap could not be fetched. {theirs.error}</span><Command onClick={theirs.load}>Try again</Command></div> : theirs.state === "loading" ? <div className="nx-sm-cmpask nx-q">Reading {whose(ref, isMe)} lap</div> : <div className="nx-sm-cmpask nx-q nx-seltext">{`${whose(ref, isMe)} lap is not kept, only its time.`}</div>}
        </div>
      )}
      {!open && run.laps.length > 0 && <LapTable run={run} />}
      <Section>
        <Facts rows={[
          ["Best sectors", runTheoretical(run) !== null ? time(runTheoretical(run)) : null],
          ["At the wheel", `${span(st.durationS)}, ${(st.distanceM / 1000).toFixed(1)} km`],
          ["Penalties", st.totalCones || st.totalOffCourse ? [st.totalCones && plural(st.totalCones, "cone"), st.totalOffCourse && `${st.totalOffCourse} off course`].filter(Boolean).join(", ") : "none"],
          ["Top speed", `${st.peakSpeedKph.toFixed(0)} km/h`],
          ["Peak", `${st.peakLatG.toFixed(2)} g across, ${st.peakBrakeG.toFixed(2)} braking, ${st.peakAccelG.toFixed(2)} pulling`],
          ["Full throttle", `${(st.fullThrottleFrac * 100).toFixed(0)} % of the run`],
          ["Braking", `${(st.brakingFrac * 100).toFixed(0)} %`],
          ["Engine", `${Math.round(st.peakRpm).toLocaleString("en-US")} rpm most`],
          st.ffbClippedFrac > 0.01 && ["Wheel clipped", `${(st.ffbClippedFrac * 100).toFixed(1)} % of the run`],
          ["Controls", `${DEVICE_CLASSES.find((d) => d.id === deviceClass(run))?.name ?? ""}${run.device ? `, ${run.device}` : ""}`],
          ["Car", `${modelName(vehicleModelOf(run))}${run.simVersion ? `, simulator ${run.simVersion.replace(/^fsae-sim\s+/, "")}` : ""}`],
          ["Aids", aids || "none"],
          ["Ended", ended(run)],
          ["Driver", run.driverId ? null : "Not launched from Helios, so nobody is sure"],
          ["Log", run.samples ? `${run.sampleRateHz !== null ? `${run.sampleRateHz.toFixed(run.sampleRateHz >= 99 ? 0 : 1)} Hz, ` : ""}${manifest?.channels ? `${plural(manifest.channels.length, "channel")}, ` : ""}${run.remote ? (run.telemetryObject ? `${sizeText(run.telemetrySharedBytes ?? 0)} in the team's copy` : "only the time was shared") : sizeText(run.telemetryBytes)}` : null],
          run.sampleRateHz !== null && run.sampleRateHz < 90 && ["", "Logged slower than 100 Hz: the computer could not keep up"],
          shared !== null && ["Shared", shared ? "Time and lap" : `Time only. The team keeps the laps of your best ${lim.best} and latest ${lim.recent} on a ${lim.kind}.`],
          manifest?.truncated && ["Cut short", "The log reached its limit"],
        ]} />
      </Section>
      {items.length > 0 && <Section title="Setup"><Facts rows={items.map((i) => [WORDS[i.label] ?? i.label, i.value.replace(/ ?·/g, ",").replace("N,m", "Nm").replace(/ F$/, " front")] as const)} /></Section>}
      {manifest?.setup && Object.keys(manifest.setup).length > 0 && <AllSetup values={manifest.setup} />}
      {error && !A.gone && <NoFile detail={error} />}
      {del && <DeleteRun run={run} onClose={() => setDel(false)} onGone={() => open && hub.go({ at: "runs" })} />}
    </Inspector>
  );
}
const WORDS: Record<string, string> = { RSD: "Roll stiffness", Bias: "Brake bias", Diff: "Differential", LC: "Launch", FD: "Final drive", Ack: "Ackermann" };

function AllSetup({ values }: { values: Record<string, number> }) {
  const [on, setOn] = useState(false);
  const keys = Object.keys(values).sort();
  return <Section title={<button type="button" className="nx-cf-fold" aria-expanded={on} onClick={() => setOn(!on)}>Every parameter</button>} count={keys.length}>{on && <Facts rows={keys.map((k) => [k, String(values[k])] as const)} />}</Section>;
}

/** Not a loss: the file is elsewhere or unreadable, the times and laps above stand. */
function NoFile({ detail }: { detail: string }) {
  const [copied, setCopied] = useState(false);
  return <p className="nx-q nx-s12 nx-sm-nofile">{plainError(detail) === "Its file is not on this computer." ? "This run's file is not on this computer." : "This run's file could not be read."} <Command onClick={() => void navigator.clipboard?.writeText(detail).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy details"}</Command></p>;
}

export function LapTable({ run, value, onPick, digits = 2 }: { run: SimRun; digits?: number; value?: number | null; onPick?: (lap: number) => void }) {
  // Sector times from before they could be trusted are not shown.
  const n = hasTrustworthySectors(run) ? Math.max(0, ...run.laps.map((l) => l.sectors.length)) : 0;
  const ok = run.laps.filter(lapCounts);
  const bestNo = run.stats.bestLapNumber ?? null;
  const bestS = Array.from({ length: n }, (_, i) => Math.min(...ok.map((l) => lapSectorPieces(l)[i]?.time ?? Infinity)));
  const firstS = bestS.map((b, i) => ok.find((l) => lapSectorPieces(l)[i]?.time === b)?.lap ?? null);
  // No cone and nothing off course: that column says nothing, the times get its room.
  const hits = run.laps.some((l) => l.cones || !lapCounts(l));
  const cols = `22px minmax(${digits > 2 ? 58 : 54}px,1.2fr) ${`minmax(${digits > 2 ? 52 : 44}px,1fr) `.repeat(Math.min(n, 4))}${hits ? "42px" : ""}`;
  return (
    <div className="nx-sm-laps" role={onPick ? "listbox" : "table"} aria-label="Laps">
      <div className="nx-sm-lrow nx-sm-lhead" role={onPick ? "presentation" : "row"} aria-hidden={onPick ? true : undefined} style={{ gridTemplateColumns: cols }}>{["Lap", "Time", ...Array.from({ length: Math.min(n, 4) }, (_, i) => `S${i + 1}`), ...(hits ? ["Cones"] : [])].map((h) => <span key={h} role={onPick ? undefined : "columnheader"}>{h}</span>)}</div>
      {run.laps.map((l) => {
        const counts = lapCounts(l);
        const role = onPick ? undefined : "cell";
        const cells = <><span role={role}>{l.lap}</span><span role={role}>{time(l.total)}</span>{Array.from({ length: Math.min(n, 4) }, (_, i) => { const v = l.sectors[i]; const own = counts ? lapSectorPieces(l)[i]?.time : undefined; return <span key={i} role={role} className={own !== undefined && own === bestS[i] && firstS[i] === l.lap && ok.length > 1 ? "nx-sm-bests" : undefined}>{v === null || v === undefined ? "" : v.toFixed(digits)}</span>; })}{hits && <span role={role}>{counts ? (l.cones || "") : "off"}</span>}</>;
        const cls = cx("nx-sm-lrow nx-num", l.lap === bestNo && "nx-b6", !counts && "nx-sm-off", value === l.lap && "nx-sm-on");
        const tip = counts ? undefined : "It went off course, so it sets no time";
        return onPick ? <button key={l.lap} type="button" role="option" aria-selected={value === l.lap} className={cls} style={{ gridTemplateColumns: cols }} data-tip={tip} onClick={() => onPick(l.lap)}>{cells}</button> : <div key={l.lap} role="row" className={cls} style={{ gridTemplateColumns: cols }} data-tip={tip}>{cells}</div>;
      })}
    </div>
  );
}

function MiniCompare({ a, b }: { a: LapTrace; b: LapTrace }) {
  const g = useMemo(() => gapTo(a, b, 120), [a, b]);
  const W = 320;
  const end = g[g.length - 1]!.s;
  const x = (s: number) => 6 + (s / end) * (W - 12);
  const ext = Math.max(0.05, ...g.map((p) => Math.abs(p.gap)));
  const lo = Math.min(0, ...g.map((p) => p.gap));
  const hi = Math.max(0, ...g.map((p) => p.gap));
  const yg = (v: number) => 62 - ((v - lo) / (hi - lo || ext)) * 40;
  const vs = [...a.v, ...b.v];
  const v0 = Math.min(...vs);
  const v1 = Math.max(...vs);
  const yv = (v: number) => 152 - ((v - v0) / (v1 - v0 || 1)) * 62;
  const pts = (t: LapTrace) => { const k = Math.max(1, Math.floor(t.s.length / 200)); return t.s.filter((_, i) => i % k === 0).map((s, i) => ({ x: s, y: t.v[i * k]! })); };
  const last = g[g.length - 1]!.gap;
  const d = g.map((p, i) => `${i ? "L" : "M"}${x(p.s).toFixed(1)} ${yg(p.gap).toFixed(1)}`).join("");
  return (
    <div className="nx-sm-minicmp">
      <svg viewBox={`0 0 ${W} 160`} role="img" aria-label={`Gap at the end ${gap(last)} seconds`}>
        <path d={`${d}L${x(end)} ${yg(0)}L6 ${yg(0)}z`} style={{ fill: last > 0 ? "var(--nx-loss)" : "var(--nx-gain)" }} opacity={0.2} />
        <line x1={6} x2={W - 6} y1={yg(0)} y2={yg(0)} stroke="var(--nx-line2)" />
        <path d={d} fill="none" stroke="var(--nx-ink)" strokeWidth={1.5} />
        <path d={linePath(pts(b), x, yv)} fill="none" stroke="var(--nx-glyph)" strokeWidth={1.2} />
        <path d={linePath(pts(a), x, yv)} fill="none" stroke="var(--nx-tr-speed)" strokeWidth={1.6} />
      </svg>
      <span className="nx-sm-mclab" style={{ top: 5 }}><i style={{ background: "var(--nx-ink)" }} />Gap <Delta v={last} d={3} less unit="s" /></span>
      <span className="nx-sm-mclab" style={{ top: 70 }}><i style={{ background: "var(--nx-tr-speed)" }} />Speed <span className="nx-q">km/h</span></span>
    </div>
  );
}
