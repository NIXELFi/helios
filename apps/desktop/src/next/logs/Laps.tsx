import { useEffect, useMemo, useRef, useState } from "react";
import { Command, Icon, TextField, cx, gapText, openContextMenu, openMenu, type MenuItem } from "../kit";
import { IconChevronDown } from "@tabler/icons-react";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { roleOf } from "../../lib/logs/lap-selection";
import type { LoadedSession } from "../../lib/session";
import { bestTogether, evenEdges, sectorTimes } from "./compute/compare";
import { lapName, subjectOf } from "./compute/lap";
import { lapTime, pairName } from "./names";
import { did, setMain, setRef, setUi, showWhole, toggleOverlay, useUi, type Pair } from "./model";

export interface LapRow {
  i: number;
  name: string;
  time: number;
  counted: boolean;
  note: string | undefined;
  sectors: number[] | null;
  best: boolean;
}

/** The one lap list. Sector times sum to each lap; the best of each is only taken from counted laps. */
export function lapRows(run: LoadedSession, sectors: number): { rows: LapRow[]; together: number | null; best: number[] | null; bestTime: number | null; mean: number | null; spread: number | null } {
  const set = run.laps;
  if (!set) return { rows: [], together: null, best: null, bestTime: null, mean: null, spread: null };
  const edges = evenEdges(sectors);
  const rows: LapRow[] = set.laps.map((l, i) => {
    const s = l.trusted ? subjectOf(run, i) : null;
    return { i, name: lapName(set.laps, i), time: l.durationS, counted: l.trusted, note: l.note, sectors: s ? sectorTimes(s, edges) : null, best: i === set.bestLapIndex };
  });
  const good = rows.filter((r) => r.counted);
  const t = bestTogether(good.map((r) => r.sectors));
  const mean = good.length ? good.reduce((a, r) => a + r.time, 0) / good.length : null;
  return {
    rows, together: t ? t.total : null, best: t ? t.best : null,
    bestTime: set.bestLapIndex >= 0 ? set.laps[set.bestLapIndex]!.durationS : null,
    mean, spread: good.length > 1 ? Math.max(...good.map((r) => r.time)) - Math.min(...good.map((r) => r.time)) : null,
  };
}

/** Lowest mean of three counted laps in a row. */
export function bestThree(rows: readonly LapRow[]): { mean: number; from: string } | null {
  let best: { mean: number; from: string } | null = null;
  for (let k = 0; k + 2 < rows.length; k++) {
    const w = rows.slice(k, k + 3);
    if (!w.every((r) => r.counted)) continue;
    const m = (w[0]!.time + w[1]!.time + w[2]!.time) / 3;
    if (!best || m < best.mean) best = { mean: m, from: w[0]!.name };
  }
  return best;
}

export function lapMenu(run: LoadedSession, i: number, pair: Pair, onNote: () => void): MenuItem[] {
  const l = run.laps!.laps[i]!;
  const r = { sessionId: run.id, lapIndex: i };
  const role = roleOf(r, { main: pair.mainRef, ref: pair.refRef, overlays: pair.overlays.map((o) => o.ref) });
  return [
    { label: "Main lap", keys: "m", checked: role === "main", run: () => setMain(r) },
    { label: "Reference lap", keys: "r", checked: role === "ref", why: role === "main" ? "It is the main lap" : null, run: () => setRef(role === "ref" ? null : r) },
    { label: "Lay over", checked: role === "overlay", why: role === "main" || role === "ref" ? "It is already on screen" : null, run: () => toggleOverlay(r) },
    "-",
    { label: "Not counted", checked: !l.trusted, run: () => setCounted(run, i, !l.trusted) },
    { label: l.note ? "Edit the note..." : "Add a note...", run: onNote },
    "-",
    { label: "Show it inside the whole run", run: () => { showWhole(true); logs.view.setZoom({ startUs: Math.round(l.startUs), endUs: Math.round(l.endUs) }); } },
    { label: "Copy lap time", run: () => void navigator.clipboard?.writeText(lapTime(l.durationS)) },
  ];
}

export function setCounted(run: LoadedSession, i: number, counted: boolean): void {
  const l = run.laps?.laps[i];
  if (!l) return;
  const before = run.lapConfig;
  const trust = { ...(before.trustByIndex ?? {}) };
  trust[l.index] = counted;
  logs.setLapConfig(run.id, { ...before, trustByIndex: trust });
  did(`${lapName(run.laps!.laps, i)} ${counted ? "counted" : "not counted"}.`, () => logs.setLapConfig(run.id, before));
}

export function setNote(run: LoadedSession, i: number, note: string): void {
  const l = run.laps?.laps[i];
  if (!l || (l.note ?? "") === note.trim()) return;
  const before = run.lapConfig;
  const notes = { ...(before.notesByIndex ?? {}) };
  if (note.trim()) notes[l.index] = note.trim().slice(0, 120);
  else delete notes[l.index];
  logs.setLapConfig(run.id, { ...before, notesByIndex: notes });
  did(note.trim() ? "Note kept." : "Note removed.", () => logs.setLapConfig(run.id, before));
}

export const RoleMark = ({ role }: { role: ReturnType<typeof roleOf> }) =>
  role === "main" ? <i className="nx-logs-mm" role="img" aria-label="Main lap" /> : role === "ref" ? <i className="nx-logs-mr" role="img" aria-label="Reference lap" /> : role === "overlay" ? <i className="nx-logs-mo" role="img" aria-label="Laid over" /> : null;

export function Laps({ pair, extra }: { pair: Pair; extra?: React.ReactNode }) {
  const run = pair.run!;
  const sessions = useLogs((s) => s.sessions);
  const sectors = useUi((s) => s.sectors);
  const whole = useUi((s) => s.whole);
  const [note, setNoteAt] = useState<number | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const data = useMemo(() => lapRows(run, sectors), [run, sectors, run.store.revision]);
  const worst = useMemo(() => {
    let w = 0.001;
    for (const r of data.rows) r.sectors?.forEach((s, k) => { if (data.best) w = Math.max(w, s - data.best[k]!); });
    return w;
  }, [data]);
  const sel = { main: pair.mainRef, ref: pair.refRef, overlays: pair.overlays.map((o) => o.ref) };
  const roleAt = (i: number) => roleOf({ sessionId: run.id, lapIndex: i }, sel);
  const mainHere = pair.mainRef?.sessionId === run.id ? pair.mainRef.lapIndex : -1;
  const tabAt = focus ?? (mainHere >= 0 ? mainHere : 0);

  useEffect(() => {
    if (mainHere >= 0) list.current?.querySelector(`[data-lap="${mainHere}"]`)?.scrollIntoView({ block: "nearest" });
  }, [mainHere, run.id]);

  const go = (i: number) => {
    const n = Math.max(0, Math.min(data.rows.length - 1, i));
    setFocus(n);
    list.current?.querySelector<HTMLElement>(`[data-lap="${n}"]`)?.focus();
  };
  const keys = (e: React.KeyboardEvent, i: number) => {
    const r = { sessionId: run.id, lapIndex: i };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(data.rows.length - 1);
    else if (e.key === "Enter" || (e.key === "m" && !e.metaKey && !e.ctrlKey)) setMain(r);
    else if (e.key === "r" && !e.metaKey && !e.ctrlKey) setRef(roleAt(i) === "ref" ? null : r);
    else if (e.key === "o" && !e.metaKey && !e.ctrlKey) toggleOverlay(r);
    else if (e.key === "Delete") setCounted(run, i, !data.rows[i]!.counted);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const three = bestThree(data.rows);

  return (
    <section className="nx-logs-laps" aria-label="Laps">
      <div className="nx-logs-h">
        {extra ?? <h2 className="nx-b6 nx-cut">{run.facts?.driver ?? (sessions.length > 1 ? run.label : "Laps")}</h2>}
        <button type="button" className="nx-logs-hb nx-q nx-s12" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [
          { head: "Sectors, equal distance" },
          ...[2, 3, 4, 5, 6].map((n) => ({ label: `${n} sectors`, checked: n === sectors, run: () => setUi({ sectors: n }) })),
          "-",
          { label: "Whole run", checked: whole, run: () => showWhole(!whole) },
          { label: "How laps are found...", run: () => setUi({ panel: true, panelTab: "run" }) },
          "-",
          { head: data.mean !== null ? `Mean ${lapTime(data.mean)}${data.spread !== null ? `, spread ${data.spread.toFixed(3)}` : ""}` : "No counted laps" },
          three && { head: `Best three in a row ${lapTime(three.mean)}, from ${three.from}` },
        ])}>
          <span className="nx-cut">{data.together !== null ? `Best sectors together ${lapTime(data.together)}` : data.rows.length ? `${data.rows.filter((r) => r.counted).length} counted` : ""}</span>
          <Icon as={IconChevronDown} size={12} />
        </button>
      </div>
      <div ref={list} className="nx-logs-ll nx-scroll" role="listbox" aria-label={`Laps of ${run.label}`}>
        {data.rows.map((r) => {
          const role = whole ? null : roleAt(r.i);
          const on = !whole && r.i === mainHere;
          const words = r.note ?? (r.name === "Out" || r.name === "In" ? "" : !r.counted ? "Not counted" : "");
          return (
            <div key={r.i} role="option" aria-selected={on} tabIndex={tabAt === r.i ? 0 : -1} data-lap={r.i} data-t={role === "main" ? "lap-main" : role === "ref" ? "lap-ref" : undefined}
              aria-label={`${pairName(run, r.i, [run])}, ${lapTime(r.time)}${role === "main" ? ", main" : role === "ref" ? ", reference" : role === "overlay" ? ", laid over" : ""}${r.best ? ", best" : ""}${words ? `, ${words}` : ""}`}
              className={cx("nx-logs-lap", on && "nx-sel", !r.counted && "nx-dim")}
              style={{ gridTemplateColumns: `18px 50px 62px repeat(${sectors}, minmax(${sectors > 4 ? 34 : 46}px, 1fr)) 58px` }}
              onFocus={() => setFocus(r.i)}
              onClick={(e) => {
                const ref = { sessionId: run.id, lapIndex: r.i };
                if (e.shiftKey) toggleOverlay(ref);
                else if (e.metaKey || e.ctrlKey) setRef(role === "ref" ? null : ref);
                else setMain(ref);
              }}
              onKeyDown={(e) => keys(e, r.i)}
              onContextMenu={(e) => openContextMenu(e, lapMenu(run, r.i, pair, () => setNoteAt(r.i)))}>
              <span className="nx-logs-cm"><RoleMark role={role} /></span>
              <span className="nx-logs-cn2">{r.name}</span>
              <span className="nx-logs-ct nx-num">{lapTime(r.time)}</span>
              {note === r.i ? (
                <span className="nx-logs-cw" style={{ gridColumn: `4 / -1` }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <NoteField value={r.note ?? ""} onDone={(v) => { setNoteAt(null); if (v !== null) setNote(run, r.i, v); }} />
                </span>
              ) : r.sectors && r.counted ? (
                <>
                  {r.sectors.map((s, k) => {
                    const lost = data.best ? s - data.best[k]! : 0;
                    const best = !!data.best && lost < 0.0005;
                    return (
                      <span key={k} className={cx("nx-logs-cs nx-num", best && "nx-best")}>
                        <b>{s.toFixed(sectors > 4 ? 2 : 3)}</b>
                        <i style={{ transform: `scaleX(${best ? 1 : Math.max(0.02, lost / worst).toFixed(3)})` }} />
                      </span>
                    );
                  })}
                  <span className="nx-logs-cg nx-num">{r.note ? <span data-tip={r.note} className="nx-logs-hasnote">{r.best ? "Best" : gapText(r.time - (data.bestTime ?? r.time))}</span> : r.best ? "Best" : gapText(r.time - (data.bestTime ?? r.time))}</span>
                </>
              ) : r.counted ? (
                <span className="nx-logs-cg nx-num" style={{ gridColumn: "4 / -1" }}>{r.best ? "Best" : gapText(r.time - (data.bestTime ?? r.time))}</span>
              ) : (
                <span className="nx-logs-cw nx-cut" style={{ gridColumn: "4 / -1" }}>{words}</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function NoteField({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [v, set] = useState(value);
  const done = useRef(false);
  const end = (x: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(x);
  };
  return <TextField small value={v} onChange={set} placeholder="Spin, traffic, left rear flat" autoFocus label="Lap note" maxLength={120} onBlur={() => end(v)}
    onKeyDown={(e) => { if (e.key === "Enter") end(v); else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(null); } }} />;
}

/** No usable laps: what to do about it, in the place of the laps. */
export function NoLaps({ pair, hasTrack }: { pair: Pair; hasTrack: boolean }) {
  const picking = useUi((s) => s.picking);
  const run = pair.run!;
  const whole = run.store.extentUs();
  return (
    <section className="nx-logs-laps" aria-label="Laps">
      <div className="nx-logs-h"><h2 className="nx-b6">No start line{run.facts?.venue ? ` for ${run.facts.venue}` : ""}</h2></div>
      <div className="nx-logs-gate">
        <p className="nx-q">{run.laps && run.laps.laps.length > 1 ? "The line it is set to cuts no full lap." : hasTrack ? "Click the track where the line is, and the laps are cut there." : "This run has no position. A beacon, an expression or typed times can cut it into laps."}</p>
        <div className="nx-actions">
          {hasTrack && <Command onClick={() => setUi({ picking: !picking })}>{picking ? "Cancel" : "Set start line"}</Command>}
          <Command onClick={() => setUi({ panel: true, panelTab: "run" })}>Other ways...</Command>
        </div>
        <p className="nx-q nx-s12">{Math.round((whole.endUs - whole.startUs) / 1e6).toLocaleString("en-US")} s of data, shown by time.</p>
      </div>
    </section>
  );
}
