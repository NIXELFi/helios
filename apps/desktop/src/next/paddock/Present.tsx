/* The season on one screen, for the judges. Full window, no controls but a way out. */
import { useEffect, useRef } from "react";
import { IconX } from "@tabler/icons-react";
import { CORNERS, averageFuel, isThin, patternText, reliability } from "@helios/paddock";
import { CarPicture } from "../today/Hero";
import { Portal, ToolButton, dateText, plural, useLayer } from "../kit";
import { useHub } from "./hub";
import { SeasonStrip } from "./parts/SeasonStrip";
import { TreadPic } from "./parts/Tread";
import { hours, l100, mm } from "./words";

export function Present({ onClose }: { onClose: () => void }) {
  const hub = useHub();
  const { total, sessions, tires, issues, parts, dist } = hub;
  const box = useRef<HTMLDivElement>(null);
  useLayer(true, "panel", onClose);
  useEffect(() => {
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  const fuel = averageFuel(sessions);
  const r = reliability(issues, total.km);
  const on = CORNERS.flatMap((c) => tires.filter((t) => t.tire.status === "active" && t.tire.corner === c && t.readings.length).slice(0, 1));
  const worst = parts.filter((p) => p.on_car && p.used != null).sort((a, b) => b.used! - a.used!).slice(0, 4);
  const facts: [string, string][] = [
    ["Test days", String(sessions.filter((s) => s.km > 0).length)], ["Engine", hours(total.engine_h)],
    ...(fuel != null ? [["Fuel", l100(fuel)] as [string, string]] : []),
    ...(r.km_per_failure != null ? [["Between failures", dist(r.km_per_failure)] as [string, string]] : []),
    ...(issues.length ? [["Problems fixed", `${issues.length - r.open} of ${issues.length}`] as [string, string]] : []),
    ...(tires.length ? [["Tires tracked", String(tires.length)] as [string, string]] : []),
  ];
  return (
    <Portal>
      <div ref={box} className="nx-pk-present nx-stage nx-onstage" role="dialog" aria-modal aria-label="Season, full window" tabIndex={-1}>
        <span className="nx-pk-out1"><ToolButton icon={IconX} label="Close" onClick={onClose} /></span>
        <div className="nx-pk-ptop">
          <div>
            <h1>{hub.car || "Season"}</h1>
            <p className="nx-pk-pbig nx-num">{dist(total.km)}</p>
            <p className="nx-q">{plural(total.runs, "run")} since {dateText([...sessions].reverse().find((s) => s.km > 0)?.session.date)}, measured from the car's own logs</p>
            <dl>{facts.map(([k, v]) => <div key={k}><dt className="nx-q">{k}</dt><dd className="nx-num">{v}</dd></div>)}</dl>
          </div>
          <div className="nx-pk-pcar"><CarPicture /></div>
        </div>
        <SeasonStrip big height={190} />
        <div className="nx-pk-pfoot">
          {on.length > 0 && <section><h2 className="nx-h-pane">{on[0]!.tire.set_name || "Tires"}, tread now over tread when first measured</h2><div className="nx-pk-ptires">{on.map((t) => { const full = t.readings.filter((m) => m.inner_mm != null && m.middle_mm != null && m.outer_mm != null); return <div key={t.tire.id}><b>{t.tire.corner.toUpperCase()}</b><TreadPic corner={t.tire.corner} now={full[full.length - 1] ?? null} first={full.length > 1 ? full[0]! : null} min={t.tire.min_depth_mm} danger={isThin(t)} /><span className="nx-num">{t.depth_mm != null ? mm(t.depth_mm) : ""}</span><span className="nx-q">{t.pattern ? patternText(t.pattern) : ""}</span></div>; })}</div></section>}
          {worst.length > 0 && <section><h2 className="nx-h-pane">Part life used</h2><div className="nx-pk-pparts">{worst.map((p) => <div key={p.part.id}><span>{p.part.name}</span><span className="nx-pk-life"><span><i className={p.used! >= 1 ? "nx-bad" : undefined} style={{ width: `${Math.min(100, p.used! * 100)}%` }} /></span></span><span className="nx-num">{Math.round(p.used! * 100)} %</span></div>)}</div></section>}
        </div>
      </div>
    </Portal>
  );
}
