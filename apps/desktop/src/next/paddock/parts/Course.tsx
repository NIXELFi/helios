/* The line the car drove, from its GPS. Slow is the quiet ink, fast is the speed trace's own color, as in Sim. */
import { useMemo } from "react";
import type { GpsPath } from "@helios/paddock";
import { tokens, useCanvas, useThemeTick } from "../../kit";

const M_PER_DEG = 111_195;
type P = readonly [x: number, y: number, v: number];

/** All paths in metres from the first one's origin, turned so the longest side lies along the window. */
export function lay(paths: readonly GpsPath[]): P[][] {
  const o = paths[0];
  if (!o) return [];
  const east = M_PER_DEG * Math.cos((o.lat * Math.PI) / 180);
  const strokes: P[][] = [];
  for (const p of paths) {
    const dx = (p.lon - o.lon) * east, dy = (p.lat - o.lat) * M_PER_DEG;
    for (const [x, y, v] of p.points) {
      const q: P = [x / 10 + dx, y / 10 + dy, Math.max(0, v)];
      if (v < 0 || !strokes.length) strokes.push([q]); else strokes[strokes.length - 1]!.push(q);
    }
  }
  const long = strokes.filter((s) => s.length > 5);
  const all = long.flat();
  if (!all.length) return [];
  const mx = all.reduce((a, q) => a + q[0], 0) / all.length, my = all.reduce((a, q) => a + q[1], 0) / all.length;
  let xx = 0, yy = 0, xy = 0;
  for (const q of all) { xx += (q[0] - mx) ** 2; yy += (q[1] - my) ** 2; xy += (q[0] - mx) * (q[1] - my); }
  const a = -0.5 * Math.atan2(2 * xy, xx - yy);
  const c = Math.cos(a), s = Math.sin(a);
  return long.map((k) => k.map(([x, y, v]) => [(x - mx) * c - (y - my) * s, (x - mx) * s + (y - my) * c, v]));
}
const rgb = (h: string): number[] => { const m = /^#?(..)(..)(..)/.exec(h.trim()); return m ? m.slice(1).map((x) => parseInt(x, 16)) : [128, 128, 128]; };

export function Course({ paths, dim = [], pad, label }: { paths: readonly GpsPath[]; /** The rest of the day, drawn faint behind. */ dim?: readonly GpsPath[]; pad: { l: number; r: number; t: number; b: number }; label: string }) {
  const tick = useThemeTick();
  // One frame for the day, so picking a run does not move the course.
  const strokes = useMemo(() => {
    const laid = lay([...paths, ...dim]);
    let n = 0;
    for (const p of paths) n += lay([p]).length;
    return { on: laid.slice(0, n), off: laid.slice(n) };
  }, [paths, dim]);
  const top = useMemo(() => Math.max(10, ...strokes.on.flat().map((q) => q[2])), [strokes]);
  const { ref } = useCanvas((g, W, H) => {
    const all = [...strokes.on, ...strokes.off].flat();
    if (!all.length) return;
    const t = tokens(g.canvas, ["line2", "tr-speed", "glyph"]);
    const lo = rgb(t.glyph), hi = rgb(t["tr-speed"]);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of all) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = W - pad.l - pad.r, h = H - pad.t - pad.b;
    const k = Math.min(w / (x1 - x0 || 1), h / (y1 - y0 || 1));
    const X = (x: number) => pad.l + (w - (x1 - x0) * k) / 2 + (x - x0) * k;
    const Y = (y: number) => pad.t + (h - (y1 - y0) * k) / 2 + (y1 - y) * k;
    g.lineCap = "round";
    g.lineJoin = "round";
    const line = (s: readonly P[], from: number, to: number) => { g.beginPath(); g.moveTo(X(s[from]![0]), Y(s[from]![1])); for (let i = from + 1; i <= to; i++) g.lineTo(X(s[i]![0]), Y(s[i]![1])); g.stroke(); };
    g.strokeStyle = t.line2;
    g.lineWidth = 1.2;
    for (const s of strokes.off) line(s, 0, s.length - 1);
    // Many laps lie over each other: thin and see-through, so the line everyone takes builds up.
    g.globalAlpha = strokes.on.flat().length > 1200 ? 0.5 : 0.85;
    g.lineWidth = strokes.on.flat().length > 1200 ? 1.6 : 2.4;
    for (const s of strokes.on) {
      for (let i = 0; i < s.length - 1; ) {
        const band = Math.round((s[i + 1]![2] / top) * 10);
        let j = i + 1;
        while (j < s.length - 1 && Math.round((s[j + 1]![2] / top) * 10) === band) j++;
        const f = Math.max(0, Math.min(1, band / 10));
        g.strokeStyle = `rgb(${lo.map((v, c) => Math.round(v + (hi[c]! - v) * f)).join(" ")})`;
        line(s, i, j);
        i = j;
      }
    }
    g.globalAlpha = 1;
  }, [strokes, top, tick, pad.l, pad.r, pad.t, pad.b]);
  return (
    <>
      <canvas ref={ref} className="nx-pk-fill" role="img" aria-label={label} />
      {strokes.on.length > 0 && <span className="nx-pk-key nx-num nx-q nx-s12">0<i />{Math.round(top)} km/h</span>}
    </>
  );
}
