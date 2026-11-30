import { useRef, useState } from "react";

/** Minutes after midnight and back, as the prefs store them. */
export const toMinutes = (hhmm: string): number => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return (h * 60 + m) % 1440;
};
export const toHhmm = (min: number): string => {
  const v = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
};
/** `10 PM`, `7:30 AM`. */
export function clock(hhmm: string): string {
  const v = toMinutes(hhmm);
  const h = Math.floor(v / 60);
  const m = v % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}
/** The parts of one day that are quiet, as [from, to] in minutes. A window past midnight is two. */
export function quietParts(start: string, end: string): [number, number][] {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return [];
  return s < e ? [[s, e]] : [[0, e], [s, 1440]];
}

const STEP = 15;

/**
 * One day, midnight to midnight. The shaded part is quiet; its two edges drag,
 * and move with the arrow keys. Saved when the hand lets go.
 */
export function QuietDay({ start, end, on, onChange }: { start: string; end: string; on: boolean; onChange: (p: { start?: string; end?: string }) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ which: "start" | "end"; min: number } | null>(null);
  const s = drag?.which === "start" ? toHhmm(drag.min) : start;
  const e = drag?.which === "end" ? toHhmm(drag.min) : end;
  const at = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1440 - STEP, Math.round((((clientX - r.left) / r.width) * 1440) / STEP) * STEP));
  };
  const pct = (m: number) => `${(m / 1440) * 100}%`;
  const handle = (which: "start" | "end", value: string, label: string) => (
    <div
      role="slider"
      tabIndex={on ? 0 : -1}
      aria-label={label}
      aria-disabled={!on || undefined}
      aria-valuemin={0}
      aria-valuemax={1439}
      aria-valuenow={toMinutes(value)}
      aria-valuetext={clock(value)}
      className="nx-sys-edge"
      style={{ left: pct(toMinutes(value)) }}
      onPointerDown={(ev) => {
        if (!on) return;
        ev.preventDefault();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        ev.currentTarget.focus();
        setDrag({ which, min: toMinutes(value) });
      }}
      onPointerMove={(ev) => drag?.which === which && setDrag({ which, min: at(ev.clientX) })}
      onPointerUp={() => {
        if (drag?.which !== which) return;
        const v = toHhmm(drag.min);
        setDrag(null);
        if (v !== (which === "start" ? start : end)) onChange({ [which]: v });
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(ev) => {
        const d = ev.key === "ArrowRight" || ev.key === "ArrowUp" ? 1 : ev.key === "ArrowLeft" || ev.key === "ArrowDown" ? -1 : 0;
        if (!d || !on) return;
        ev.preventDefault();
        onChange({ [which]: toHhmm(toMinutes(value) + d * (ev.shiftKey ? 60 : STEP)) });
      }}
    >
      <i aria-hidden />
      <span className="nx-sys-edgeword" aria-hidden>{clock(value)}</span>
    </div>
  );
  return (
    <div className="nx-sys-day" data-off={on ? undefined : ""}>
      <div className="nx-sys-hours" aria-hidden>
        {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => <span key={h} style={{ left: pct(h * 60) }}>{clock(`${h}:00`)}</span>)}
      </div>
      <div ref={box} className="nx-sys-daybar">
        {[3, 6, 9, 12, 15, 18, 21].map((h) => <i key={h} className="nx-sys-tick" style={{ left: pct(h * 60) }} aria-hidden />)}
        {quietParts(s, e).map(([a, b]) => <span key={a} className="nx-sys-quiet" style={{ left: pct(a), width: pct(b - a) }} aria-hidden />)}
        {handle("start", s, "Quiet from")}
        {handle("end", e, "Quiet until")}
      </div>
    </div>
  );
}
