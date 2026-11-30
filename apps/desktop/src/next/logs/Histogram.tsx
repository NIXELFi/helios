/* How often a channel had each value, in the channel's own hue, and the lap times as a table. The counting is the shipped widgets'. */
import { useMemo, useSyncExternalStore } from "react";
import { computeSummary, histogramBins, lowerBoundUs, type HistogramConfig, type OverlaySession, type TimeReportConfig } from "@helios/widgets";
import { formatLapTime } from "@helios/lib";
import { logs } from "../../lib/logs/logs-store";
import type { LoadedSession } from "../../lib/session";
import { cx, plural, tokens, useCanvas, useThemeTick } from "../kit";
import { hueOf, tokenHue } from "./hues";
import { fmtValue, unitOf } from "./names";
import type { WidgetPane } from "./layouts";

const viewNow = () => logs.view.get().zoomRange;
const subView = (cb: () => void) => logs.view.subscribe(cb);

export function Histogram({ pane, run, overlays }: { pane: WidgetPane; run: LoadedSession; overlays: readonly OverlaySession[] }) {
  const c = pane.config as unknown as HistogramConfig;
  const zoom = useSyncExternalStore(subView, viewNow, viewNow);
  const meta = run.store.get(c.channelId);
  const tick = useThemeTick();
  const sets = useMemo(() => overlays.flatMap((session) => {
    const data = session.slice.data.get(c.channelId);
    if (!data?.length) return [];
    const iStart = zoom ? lowerBoundUs(session.slice.time, zoom.startUs) : 0;
    const iEnd = zoom ? lowerBoundUs(session.slice.time, zoom.endUs) : data.length;
    return iEnd > iStart ? [{ session, data, iStart, iEnd }] : [];
  }), [overlays, c.channelId, zoom]);
  const h = useMemo(() => (sets.length ? histogramBins(sets, c) : null), [sets, c]);
  const src = meta ?? null;
  const unit = src ? unitOf(src) : "";
  const total = sets[0] ? sets[0].iEnd - sets[0].iStart : 0;
  const digits = h && h.span > 50 ? 0 : h && h.span > 5 ? 1 : 2;
  const { ref } = useCanvas((g, w, ht) => {
    if (!h || !total) return;
    const hue = tokenHue(hueOf(c.channelId));
    const t = tokens(g.canvas, [hue, "glyph", "line", "line2", "ink2", "font"] as const) as Record<string, string>;
    const L = 44, R = 16, T = 10, B = 24, pw = w - L - R, ph = ht - T - B;
    if (pw < 40 || ph < 24) return;
    // Each run against its own number of samples, so a long one does not bury a short one.
    const share = sets.map((s, k) => Array.from(h.counts[k]!, (n) => n / Math.max(1, s.iEnd - s.iStart)));
    const top = Math.max(1e-9, ...share.flat());
    const y = (v: number) => T + ph * (1 - v / top);
    g.font = `11px ${t.font}`;
    g.textBaseline = "middle";
    const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5].find((s) => top / s <= Math.max(2, ph / 44)) ?? 1;
    for (let v = 0; v <= top + 1e-9; v += step) {
      if (v > 0) { g.strokeStyle = t.line!; g.lineWidth = 1; g.beginPath(); g.moveTo(L, Math.round(y(v)) + 0.5); g.lineTo(L + pw, Math.round(y(v)) + 0.5); g.stroke(); }
      g.fillStyle = t.ink2!;
      g.textAlign = "right";
      if (v > 0 && y(v) > T + 3) g.fillText(`${Math.round(v * 100)} %`, L - 6, y(v));
    }
    const split = h.splitOn ? L + pw * (h.negSpan / h.span) : L;
    const bound = (i: number): [number, number] => {
      if (!h.splitOn) return [L + (i * pw) / h.bins, L + ((i + 1) * pw) / h.bins];
      if (i < h.nNeg) { const b = (split - L) / h.nNeg; return [L + i * b, L + (i + 1) * b]; }
      const b = (L + pw - split) / h.nPos;
      return [split + (i - h.nNeg) * b, split + (i - h.nNeg + 1) * b];
    };
    sets.forEach((_, k) => {
      const color = k === 0 ? t[hue]! : t.glyph!;
      const line = new Path2D();
      line.moveTo(L, T + ph);
      for (let i = 0; i < h.bins; i++) { const [a, b] = bound(i); line.lineTo(a, y(share[k]![i]!)); line.lineTo(b, y(share[k]![i]!)); }
      line.lineTo(L + pw, T + ph);
      if (k === 0) { g.globalAlpha = 0.2; g.fillStyle = color; g.fill(line); g.globalAlpha = 1; }
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.setLineDash(k === 0 ? [] : [4, 3]);
      g.stroke(line);
      g.setLineDash([]);
    });
    if (h.splitOn) { g.strokeStyle = t.line2!; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(Math.round(split) + 0.5, T); g.lineTo(Math.round(split) + 0.5, T + ph); g.stroke(); g.setLineDash([]); }
    g.strokeStyle = t.line2!;
    g.beginPath(); g.moveTo(L, T + ph + 0.5); g.lineTo(L + pw, T + ph + 0.5); g.stroke();
    g.fillStyle = t.ink2!;
    const at = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ x: L + pw * f, v: h.lo + h.span * f })).filter((m) => !h.splitOn || Math.abs(m.x - split) > 40);
    if (h.splitOn) at.push({ x: split, v: c.splitAt! });
    for (const m of at) { g.textAlign = m.x - L < 12 ? "left" : L + pw - m.x < 12 ? "right" : "center"; g.fillText(fmtValue(m.v, { decimals: digits }), m.x, T + ph + 13); }
  }, [h, sets, c, total, digits, tick]);
  if (!meta || !h) return <div className="nx-lg nx-lg-none nx-q">{c.channelId ? (meta ? "No samples here" : "Not in this run") : "No channel chosen"}</div>;
  const s = h.sideStats[0]!;
  const side = (n: number, sum: number, word: string) => (n ? `${Math.round((100 * n) / Math.max(1, s.negN + s.posN))} % ${word}, ${fmtValue(sum / n, { decimals: digits })} on average` : `nothing ${word}`);
  const words = h.splitOn
    ? `${side(s.negN, s.negSum, `under ${fmtValue(c.splitAt!, { decimals: digits })}`)}. ${side(s.posN, s.posSum, "over it")}.`
    : `${plural(total, "sample")}${zoom ? " in view" : ""}${unit ? `, ${unit}` : ""}${sets.length > 1 ? ". Dashed is the other run" : ""}`;
  return (
    <div className="nx-lg-hist">
      <div className="nx-q nx-s12 nx-cut nx-num">{words}</div>
      <div className="nx-lg-histbox"><canvas ref={ref} role="img" aria-label={`How often each value came up. ${words}`} /></div>
    </div>
  );
}

const lapTime = (s: number) => (Number.isFinite(s) ? formatLapTime(s * 1_000_000) : "");
const gap = (d: number) => (!Number.isFinite(d) ? "" : d === 0 ? "0.000" : `${d > 0 ? "+" : "-"}${Math.abs(d).toFixed(3)}`);

export function TimeReport({ pane, overlays }: { pane: WidgetPane; overlays: readonly OverlaySession[] }) {
  const c = pane.config as unknown as TimeReportConfig;
  const blocks = useMemo(() => overlays.filter((s) => c.perSession || s.isPrimary).map((session) => {
    const all = session.laps?.laps ?? [];
    const sum = computeSummary(all, c.rollingWindow);
    const counted = all.map((l, i) => (l.trusted ? i : -1)).filter((i) => i >= 0);
    const rolling = new Set(sum.rollingStartIndex >= 0 ? counted.slice(sum.rollingStartIndex, sum.rollingStartIndex + c.rollingWindow) : []);
    return { session, sum, rows: all.map((lap, i) => ({ lap, run: rolling.has(i) })).filter((r) => r.lap.trusted || !c.hideUntrusted) };
  }).filter((b) => b.rows.length), [overlays, c.perSession, c.hideUntrusted, c.rollingWindow]);
  if (!blocks.length) return <div className="nx-lg nx-lg-none nx-q">No laps were found in this run</div>;
  return (
    <div className="nx-lg-times nx-scroll">
      {blocks.map(({ session, sum, rows }) => (
        <div key={session.id}>
          {blocks.length > 1 && <div className="nx-b6 nx-lg-timeshead">{session.label}</div>}
          <table>
            <thead><tr><th scope="col">Lap</th><th scope="col">Time</th><th scope="col">To the best</th><th scope="col">To the average</th><th scope="col">Distance</th></tr></thead>
            <tbody>
              {rows.map(({ lap, run }) => {
                const best = lap.trusted && lap.durationS === sum.best;
                return (
                  <tr key={lap.index} className={cx(best && "nx-b6", !lap.trusted && "nx-q", run && "nx-lg-inrun")}>
                    <td>{lap.index}{best && <span className="nx-q nx-lg-bestw">best</span>}{!lap.trusted && <span className="nx-lg-bestw">not counted</span>}</td>
                    <td>{lapTime(lap.durationS)}</td>
                    <td>{lap.trusted ? gap(lap.durationS - sum.best) : ""}</td>
                    <td>{lap.trusted ? gap(lap.durationS - sum.mean) : ""}</td>
                    <td className="nx-q">{Number.isFinite(lap.distanceM) ? `${(lap.distanceM / 1000).toFixed(2)} km` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="nx-q nx-s12 nx-num nx-lg-timesfoot">
            {plural(sum.count, "counted lap")}, {lapTime(sum.mean)} on average{sum.count > 1 ? `, spread ${sum.stddev.toFixed(3)} s` : ""}.
            {Number.isFinite(sum.rollingBest) && ` Best ${c.rollingWindow} in a row ${lapTime(sum.rollingBest)} each, shaded.`}
          </p>
        </div>
      ))}
    </div>
  );
}
