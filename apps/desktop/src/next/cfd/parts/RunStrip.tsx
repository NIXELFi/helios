/* A design's runs as pictures of their torque, oldest first, like versions in the Vault. */
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { IconFlame, IconWaveSine } from "@tabler/icons-react";
import { Icon, Mark, Strip, TickLine, cx, dateText, openContextMenu, plural, useMedia, type MenuItem } from "../../kit";
import { scaleOf } from "../Library";
import { changeWords, changes } from "../model/fields";
import { isLive, metric, peak, pointsOf, progress, rpmText, series, statusWord, type Pt, type Run } from "../model/runs";
import { Delta, DiffCurve, MiniCurve, num } from "./Panes";

const TQ = metric("tq");
/** This run less the other, where both were run. */
export const diffOf = (a: readonly Pt[], b: readonly Pt[]): Pt[] => {
  const out: Pt[] = [];
  for (const p of a) {
    const k = b.findIndex((q) => q.x >= p.x);
    if (k < 0) continue;
    const r = b[k]!;
    if (r.x === p.x) { out.push({ x: p.x, y: p.y - r.y }); continue; }
    const l = b[k - 1];
    if (l) out.push({ x: p.x, y: p.y - (l.y + ((r.y - l.y) * (p.x - l.x)) / (r.x - l.x)) });
  }
  return out;
};

export function RunStrip({ runs, numbers, value, refId, onChange, onOpen, menu, command, draft }: {
  runs: readonly Run[];
  numbers: ReadonlyMap<string, number>;
  value: string | null;
  refId: string | null;
  onChange: (id: string) => void;
  onOpen?: (id: string) => void;
  menu: (r: Run) => MenuItem[];
  command?: ReactNode;
  /** Edits not run yet: a dashed picture at the end. */
  draft?: { words: string; on: boolean; onPick: () => void } | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  const low = useMedia("(max-height: 759px)");
  const curves = useMemo(() => new Map(runs.map((r) => [r.id, series(pointsOf(r), TQ, "brake")])), [runs]);
  const scale = useMemo(() => scaleOf([...curves.values()]), [curves]);
  // Runs of one design look alike. Each picture is what it gained or lost against the reference (or the run before it), all to one scale.
  const against = useMemo(() => {
    const out = new Map<string, Run>();
    runs.forEach((r, i) => {
      const ref = runs.find((x) => x.id === refId && x.id !== r.id);
      const b = r.id === refId ? undefined : ref && (curves.get(ref.id)?.length ?? 0) > 1 ? ref : [...runs.slice(0, i)].reverse().find((p) => (curves.get(p.id)?.length ?? 0) > 1);
      if (b && (curves.get(r.id)?.length ?? 0) > 1) out.set(r.id, b);
    });
    return out;
  }, [runs, curves, refId]);
  const most = useMemo(() => Math.max(1, ...[...against].flatMap(([id, b]) => diffOf(curves.get(id)!, curves.get(b.id)!).map((p) => Math.abs(p.y)))), [against, curves]);
  const names = useMemo(() => {
    const out = new Map<string, string>();
    runs.forEach((r, i) => {
      const prev = runs[i - 1];
      const diff = r.config && prev?.config ? changeWords(changes(prev.config, r.config)) : "";
      out.set(r.id, r.name ?? (diff || (r.kind === "single-rpm" ? `${rpmText(r.params.rpm)} rpm` : plural(r.params.rpmList.length, "speed"))));
    });
    return out;
  }, [runs]);
  useLayoutEffect(() => {
    const root = list.current;
    if (root?.contains(document.activeElement) && value) root.querySelector<HTMLElement>(`[data-key="${CSS.escape(value)}"]`)?.focus({ preventScroll: true });
  }, [value]);

  if (low && runs.length) {
    return (
      <TickLine
        label="Runs"
        value={value}
        onChange={onChange}
        items={runs.map((r) => ({ id: r.id, label: `Run ${numbers.get(r.id)}`, date: statusWord(r) || dateText(r.startedAt, { time: true }), describe: `Run ${numbers.get(r.id)}, ${names.get(r.id)}`, note: names.get(r.id) ?? null }))}
      />
    );
  }
  const at = runs.findIndex((r) => r.id === value);
  const go = (n: number) => {
    const r = runs[Math.max(0, Math.min(runs.length - 1, n))];
    if (r && r.id !== value) onChange(r.id);
  };
  return (
    <Strip title="Runs" count={runs.length} command={command} label="Runs" currentKey={value}>
      <div
        ref={list}
        role="listbox"
        aria-label="Runs"
        aria-orientation="horizontal"
        className="nx-cf-runs"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") go(at - 1);
          else if (e.key === "ArrowRight") go(at + 1);
          else if (e.key === "Home") go(0);
          else if (e.key === "End") go(runs.length - 1);
          else if (e.key === "Enter" && value) onOpen?.(value);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {runs.map((r) => {
          const pts = curves.get(r.id) ?? [];
          const b = against.get(r.id);
          const top = peak(pts);
          const was = b ? peak(curves.get(b.id)!) : null;
          const live = isLive(r);
          const p = live ? progress(r) : null;
          const on = r.id === value;
          const n = numbers.get(r.id);
          const st = statusWord(r);
          return (
            <div
              key={r.id}
              data-key={r.id}
              role="option"
              aria-selected={on}
              aria-label={`Run ${n}, ${names.get(r.id)}, ${st || dateText(r.startedAt, { time: true })}${r.id === refId ? ", compared against" : ""}`}
              tabIndex={on || (at < 0 && r === runs[runs.length - 1]) ? 0 : -1}
              data-tile
              className={cx("nx-cf-run", on && "nx-sel")}
              onClick={() => onChange(r.id)}
              onDoubleClick={() => onOpen?.(r.id)}
              onContextMenu={(e) => { onChange(r.id); openContextMenu(e, menu(r)); }}
            >
              <div className="nx-cf-runpic" data-tilepic>
                {r.kind === "single-rpm" ? (
                  <span className="nx-cf-one"><b className="nx-num">{rpmText(r.params.rpm)}</b><i>rpm</i></span>
                ) : pts.length ? (
                  <>
                    {b ? <DiffCurve pts={diffOf(pts, curves.get(b.id)!)} most={most} x0={scale.x0} x1={scale.x1} /> : <MiniCurve pts={pts} {...scale} cut={r.status === "cancelled" || r.status === "error"} />}
                    {top && pts.length > 1 && !live && <span className="nx-cf-runpk nx-num nx-s11" data-tip={b ? `Torque against run ${numbers.get(b.id)}. Peak here ${num(top.y, 1)} Nm.` : `Peak torque ${num(top.y, 1)} Nm`}><span>{num(top.y, 1)} Nm</span>{was && <Delta v={top.y - was.y} d={1} />}</span>}
                  </>
                ) : (
                  <span className="nx-cf-one nx-q nx-s12">{live ? "Starting" : "No points"}</span>
                )}
                {r.id === refId && <span className="nx-cf-pin">Against</span>}
                {live && p && <span className="nx-cf-prog" aria-hidden><i style={{ transform: `scaleX(${p.done / Math.max(1, p.of)})` }} /></span>}
                {r.params.captureWaves && !live && <span className="nx-cf-cap2" data-tip="Waves were saved"><Icon as={IconWaveSine} size={13} /></span>}
                {"dynoRef" in r && r.dynoRef && <span className="nx-cf-cap2 nx-cf-cap3" data-tip={`Dyno: ${r.dynoRef.label}`}><Icon as={IconFlame} size={13} /></span>}
              </div>
              <div className="nx-cf-rl1"><span className="nx-b6">Run {n}</span><span className="nx-q nx-cut">{live && p ? `${p.done} of ${p.of}` : st || dateText(r.startedAt, { column: true })}</span></div>
              <div className="nx-cf-rl2 nx-s12">{live && <Mark name="ask" title="Running" />}{r.status === "error" && <Mark name="blocked" title="Failed" />}<span className="nx-cut">{names.get(r.id)}</span></div>
            </div>
          );
        })}
        {draft && (
          <div data-key="draft" data-tile role="option" aria-selected={draft.on} tabIndex={-1} aria-label={`Not run yet, ${draft.words}`} className={cx("nx-cf-run nx-cf-dash", draft.on && "nx-sel")} onClick={draft.onPick}>
            <div className="nx-cf-runpic" data-tilepic><span className="nx-cf-one nx-q nx-s12">Not run yet</span></div>
            <div className="nx-cf-rl1"><span className="nx-b6">Edited</span></div>
            <div className="nx-cf-rl2 nx-s12"><span className="nx-cut">{draft.words}</span></div>
          </div>
        )}
        {!runs.length && !draft && <p className="nx-q nx-cf-noruns">No runs yet. The first one shows up here as it goes.</p>}
      </div>
    </Strip>
  );
}
