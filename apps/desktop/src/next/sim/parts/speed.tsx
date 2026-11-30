/* A course colored by how fast it was driven: slow is the quiet ink, fast is the speed trace's own color. */
import { tokens } from "../../kit";
import type { Colored } from "../../cfd/parts/Track";
import type { LapTrace } from "../model/trace";

const hex = (c: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c.trim());
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [128, 128, 128];
};
const mix = (a: string, b: string, t: number): string => {
  const x = hex(a), y = hex(b);
  return `rgb(${x.map((v, i) => Math.round(v + (y[i]! - v) * t)).join(" ")})`;
};
const span = (t: LapTrace): [number, number] => {
  const v = t.v.filter(Number.isFinite);
  return v.length ? [Math.min(...v), Math.max(...v)] : [0, 1];
};

export function speedColors(t: LapTrace | null | undefined): Colored[] {
  if (!t || t.s.length < 2) return [];
  const k = tokens(document.querySelector(".nx"), ["line2", "tr-speed"]);
  const [lo, hi] = span(t);
  const end = t.s[t.s.length - 1] || 1;
  const step = Math.max(1, Math.floor(t.s.length / 260));
  const out: Colored[] = [];
  for (let i = 0; i < t.s.length; i += step) {
    const f = Math.max(0, Math.min(1, (t.v[i]! - lo) / (hi - lo || 1)));
    out.push({ frac: t.s[i]! / end, color: mix(k.line2, k["tr-speed"], 0.12 + 0.88 * f), width: 3 + f * 4 });
  }
  return out;
}

export function SpeedKey({ t }: { t: LapTrace }) {
  const [lo, hi] = span(t);
  return <span className="nx-num">{Math.round(lo)}<i style={{ width: 56, background: "linear-gradient(90deg, var(--nx-line2), var(--nx-tr-speed))" }} />{Math.round(hi)} km/h</span>;
}
