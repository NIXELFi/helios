import { useEffect, useRef } from "react";
import { IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlayerSkipBack, IconPlayerSkipForward } from "@tabler/icons-react";
import { Icon, ToolButton, cx, gapText, openMenu, openPopover, type MenuItem } from "../kit";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { PLAYBACK_SPEEDS } from "../../lib/logs/playback";
import { lapName } from "./compute/lap";
import { clockText, durationText, lapTime, pairName, shortRunName } from "./names";
import { RoleMark } from "./Laps";
import { countedByTime, roleOf } from "../../lib/logs/lap-selection";
import { onRead, readUs, setMain, setRef, stepLap, swapPair, toggleOverlay, usePair, usePlayback, wholeMenu, type Pair } from "./model";

/** Time inside the main lap, else of the run. */
export function Clock({ pair }: { pair: Pair }) {
  const ref = useRef<HTMLSpanElement>(null);
  const main = pair.main;
  useEffect(() => {
    const put = () => {
      const us = readUs();
      const t = main ? clockText(us - (main.lap ? main.startUs : main.startUs)) : "";
      if (ref.current && ref.current.textContent !== t) ref.current.textContent = t;
    };
    put();
    return onRead(put);
  }, [main]);
  return <span ref={ref} className="nx-logs-t nx-num" aria-label="Cursor" />;
}

/** The gap is the two lap times. The end of the delta is the same number. */
export const gapOf = (p: Pair): number | null => (p.main?.lap && p.ref?.lap ? p.main.lap.durationS - p.ref.lap.durationS : null);

export function Transport({ pair }: { pair: Pair }) {
  const { playing, speed } = usePlayback();
  const sessions = useLogs((s) => s.sessions);
  const run = pair.run;
  const canStep = !!run?.laps?.laps.length;
  const gap = gapOf(pair);
  const none = !run ? "Open a log first" : null;
  return (
    <div className="nx-logs-tr" data-no-window-drag role="group" aria-label="Playback and laps">
      <span className="nx-logs-tp">
        <ToolButton icon={IconPlayerSkipBack} label="Previous lap" keys="[" why={none ?? (canStep ? null : "No laps")} onClick={() => stepLap(-1)} />
        <button type="button" className="nx-tb nx-logs-play" data-t="play" aria-label={playing ? "Pause" : "Play"} data-tip={playing ? "Pause" : "Play"} data-chord="Space" aria-disabled={none ? true : undefined} onClick={() => !none && logs.playback.toggle()}>
          <Icon as={playing ? IconPlayerPauseFilled : IconPlayerPlayFilled} />
        </button>
        <ToolButton icon={IconPlayerSkipForward} label="Next lap" keys="]" why={none ?? (canStep ? null : "No laps")} onClick={() => stepLap(1)} />
      </span>
      <Clock pair={pair} />
      <button type="button" className="nx-logs-sp2" aria-haspopup="menu" aria-label={`Speed ${speed}x`} data-tip="Speed" onClick={(e) => openMenu(e.currentTarget, PLAYBACK_SPEEDS.map((s) => ({ label: `${s}x`, checked: s === speed, run: () => logs.playback.setSpeed(s) })))}>{speed}x</button>
      {pair.mainRef && run ? (
        <>
          <span className="nx-logs-pair">
            <button type="button" aria-haspopup="true" data-tip="Main lap" data-chord="m" data-t="lap-main" onClick={(e) => openPair(e.currentTarget, "main")}>
              <i className="nx-logs-mm" /><b className="nx-cut">{pairName(run, pair.mainRef.lapIndex, sessions)}</b><span className="nx-num">{lapTime(pair.main!.lap!.durationS)}</span>
            </button>
            <button type="button" aria-haspopup="true" data-tip="Reference lap" data-chord="r" data-t="lap-ref" onClick={(e) => openPair(e.currentTarget, "ref")}>
              {pair.refRef && pair.ref?.lap ? (
                <><i className="nx-logs-mr" /><span className="nx-cut nx-logs-rl2">{pairName(pair.ref.session, pair.refRef.lapIndex, sessions)}</span><span className="nx-num">{lapTime(pair.ref.lap.durationS)}</span></>
              ) : <><i className="nx-logs-mr nx-dim" /><span className="nx-q">No reference</span></>}
            </button>
          </span>
          {gap !== null && <span className="nx-logs-gap nx-num" style={{ color: Math.abs(gap) < 0.0005 ? undefined : gap < 0 ? "var(--nx-gain-well)" : "var(--nx-loss)" }} data-tip="Main lap time minus reference lap time">{gapText(gap)}</span>}
        </>
      ) : run && sessions.length > 1 && pair.main ? (
        <span className="nx-logs-pair">
          <span className="nx-logs-wl"><i className="nx-logs-mm" /><b className="nx-cut">{pair.ref ? shortRunName(run, sessions) : run.laps && run.laps.bestLapIndex >= 0 ? "Whole run" : "No laps"}</b><span className="nx-num">{durationText(pair.main.endUs - pair.main.startUs)}</span></span>
          <button type="button" aria-haspopup="menu" data-tip="Lay another whole run over this one" data-t="whole-ref" onClick={(e) => openMenu(e.currentTarget, wholeMenu(pair), { align: "start", label: "Compare with" })}>
            {pair.ref ? <><i className="nx-logs-mr nx-logs-whr" /><span className="nx-cut nx-logs-rl2">{shortRunName(pair.ref.session, sessions)}</span><span className="nx-num">{durationText(pair.ref.endUs - pair.ref.startUs)}</span></>
              : <><i className="nx-logs-mr nx-dim" /><span>Compare with...</span></>}
          </button>
        </span>
      ) : run ? <span className="nx-logs-pair nx-logs-wholew nx-q nx-s12">{run.laps && run.laps.bestLapIndex >= 0 ? "Whole run" : "No laps"}</span> : null}
    </div>
  );
}

export function openPair(at: Element, role: "main" | "ref"): void {
  openPopover(at, (close) => <PairPopup role={role} close={close} />, { label: role === "main" ? "Main lap" : "Reference lap", width: 340, align: "start" });
}

function PairPopup({ role, close }: { role: "main" | "ref"; close: () => void }) {
  const pair = usePair();
  const sessions = useLogs((s) => s.sessions);
  const sel = { main: pair.mainRef, ref: pair.refRef, overlays: pair.overlays.map((o) => o.ref) };
  const best = pair.main?.lap?.durationS ?? null;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>(".nx-on, .nx-logs-pr")?.focus({ preventScroll: false }); }, []);
  const keys = (e: React.KeyboardEvent) => {
    const all = [...(box.current?.querySelectorAll<HTMLElement>(".nx-logs-pr") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (d) { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i + d))]?.focus(); }
    const ref = i >= 0 ? (JSON.parse(all[i]!.dataset.ref!) as { sessionId: string; lapIndex: number }) : null;
    if (ref && e.key === "m") { e.preventDefault(); setMain(ref); }
    if (ref && e.key === "r") { e.preventDefault(); setRef(ref); }
    if (ref && e.key === "o") { e.preventDefault(); toggleOverlay(ref); }
  };
  const runs = [...sessions].sort((a, b) => Number(b.id === pair.run?.id) - Number(a.id === pair.run?.id));
  const any = runs.some((s) => countedByTime(s.laps).length);
  return (
    <div ref={box} className="nx-logs-pp" onKeyDown={keys}>
      <div className="nx-logs-pph">
        <span className="nx-b6">{role === "main" ? "Main lap" : "Reference lap"}</span>
        <button type="button" className="nx-cmd" aria-disabled={pair.refRef ? undefined : true} onClick={() => { swapPair(); close(); }}>Swap</button>
        <button type="button" className="nx-cmd" aria-disabled={pair.refRef ? undefined : true} onClick={() => { setRef(null); close(); }}>Clear reference</button>
      </div>
      <div className="nx-logs-ppl nx-scroll">
        {runs.map((s) => {
          const counted = countedByTime(s.laps);
          if (!counted.length) return null;
          const mine = [...counted].sort((a, b) => a - b);
          return (
            <div key={s.id}>
              <div className="nx-mh nx-cut">{s.label}</div>
              {mine.map((i) => {
                const ref = { sessionId: s.id, lapIndex: i };
                const r = roleOf(ref, sel);
                const t = s.laps!.laps[i]!.durationS;
                return (
                  <button key={i} type="button" data-ref={JSON.stringify(ref)} className={cx("nx-logs-pr", r === role && "nx-on")} aria-pressed={r === role}
                    onClick={(e) => {
                      if (e.shiftKey) return toggleOverlay(ref);
                      if (role === "main") setMain(ref);
                      else setRef(r === "ref" ? null : ref);
                      close();
                    }}>
                    <span className="nx-logs-cm"><RoleMark role={r} /></span>
                    <span>{lapName(s.laps!.laps, i)}</span>
                    <span className="nx-num">{lapTime(t)}</span>
                    <span className="nx-q nx-num">{best !== null && r !== "main" ? gapText(t - best) : ""}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {!any && <p className="nx-q">No counted laps in any open run.</p>}
      </div>
      <p className="nx-q nx-s12">M main, R reference, O or Shift click lays it over.</p>
    </div>
  );
}

export const overlayMenu = (p: Pair): MenuItem[] => p.overlays.map((o) => ({ label: `${o.subject.session.label}, ${lapName(o.subject.session.laps?.laps ?? [], o.ref.lapIndex)}`, checked: true, run: () => toggleOverlay(o.ref) }));
