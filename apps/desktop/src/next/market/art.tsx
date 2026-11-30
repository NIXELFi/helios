import { forwardRef, type CSSProperties } from "react";
import { IconActivity, IconBattery3, IconBolt, IconBoxMultiple, IconDisc, IconEngine, IconFlag, IconPuzzle, IconSettings, IconSteeringWheel, IconStopwatch, IconVectorTriangle, IconWaveSquare, IconWind, type TablerIcon } from "@tabler/icons-react";
import { Icon, SubteamGlyph, cx, subteamColor } from "../kit";
import type { Item } from "./model";

type Draw = Pick<Item, "code" | "icon" | "name"> & { id?: string; about?: string };

/*
 * What a plugin works on, drawn as plainly as a manual would: a frame, a linkage,
 * a rotor, a lap. Chosen from its id and name only. One that matches nothing gets
 * the plain kind tile; a manifest that carries an icon always wins.
 */
const SUBJECTS: readonly [RegExp, string][] = [
  [/coast|space ?frame|chassis|torsion/i, "frame"],
  [/achilles|kinematic|hardpoint|wishbone/i, "linkage"],
  [/brake|rotor|caliper/i, "rotor"],
  [/ymd|yaw moment/i, "yaw"],
  [/lap[ -]?sim|lap ?time|\blap\b/i, "lap"],
  [/downforce|aero|wing|foil/i, "foil"],
  [/aether|antenna|\brf\b|fdtd/i, "antenna"],
  [/batter|accumulator|\bcell/i, "cells"],
  [/tire|tyre/i, "tire"],
  [/damper|shock|spring/i, "damper"],
];
const subject = (i: Draw): string | null => SUBJECTS.find(([re]) => re.test(`${i.id ?? ""} ${i.name}`))?.[1] ?? null;

const pts = (n: number, f: (t: number) => [number, number]) => Array.from({ length: n + 1 }, (_, k) => f(k / n).map((v) => v.toFixed(1)).join(" ")).join("L");
/** 160 by 108. `l` is the line, `h` the hue, `f` a quiet fill. */
function Subject({ kind }: { kind: string }) {
  switch (kind) {
    case "frame": return (
      <g>
        <path className="f" d="M70 34h30l8 46H62z" />
        <path className="l" d="M14 78L36 60 62 80 108 80 146 70M14 62L36 46 70 34 100 34 146 52M14 62V78M36 46V60M62 80L70 34M108 80L100 34M146 52V70" />
        <path className="l2" d="M14 78L36 46M36 60L70 34M36 46L62 80M62 80L100 34M108 80L70 34M108 80L146 52M100 34L146 70" />
        <path className="h" d="M70 34Q72 12 85 12T100 34M62 80L70 34H100L108 80" />
        {[[14, 62], [14, 78], [36, 46], [36, 60], [70, 34], [100, 34], [62, 80], [108, 80], [146, 52], [146, 70]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.4" className="d" />)}
      </g>);
    case "linkage": return (
      <g>
        <path className="f" d="M112 22h16a8 8 0 018 8v50a8 8 0 01-8 8h-16z" />
        <path className="l" d="M104 34L46 40M104 34L48 28M104 76L38 74M104 76L40 88" />
        <path className="l" d="M104 34l6 21-6 21M110 55h14" />
        <path className="h" d="M100 74L56 24" />
        <path className="l2" d="M46 20v30M36 66v30" />
        <path className="h2" d="M20 96Q34 40 24 14" />
        {[[104, 34], [104, 76], [46, 40], [48, 28], [38, 74], [40, 88], [56, 24], [100, 74]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3" className="d" />)}
      </g>);
    case "rotor": return (
      <g>
        <circle className="f" cx="76" cy="54" r="42" /><circle className="l" cx="76" cy="54" r="42" /><circle className="l" cx="76" cy="54" r="25" /><circle className="l2" cx="76" cy="54" r="9" />
        {Array.from({ length: 18 }, (_, k) => { const a = (k / 18) * Math.PI * 2, r = k % 2 ? 37 : 30; return <circle key={k} className="l2" cx={76 + r * Math.cos(a)} cy={54 + r * Math.sin(a)} r="2.4" />; })}
        {Array.from({ length: 6 }, (_, k) => { const a = (k / 6) * Math.PI * 2; return <path key={k} className="l2" d={`M${76 + 9 * Math.cos(a)} ${54 + 9 * Math.sin(a)}L${76 + 25 * Math.cos(a + 0.25)} ${54 + 25 * Math.sin(a + 0.25)}`} />; })}
        <path className="hf" d="M104 24q18 6 20 30t-20 30l-9-8q10-10 10-22t-10-22z" /><path className="h" d="M104 24q18 6 20 30t-20 30l-9-8q10-10 10-22t-10-22z" />
      </g>);
    case "yaw": return (
      <g>
        <path className="l2" d="M12 54H148M80 8V100" />
        {[-3, -2, -1, 0, 1, 2, 3].map((k) => <path key={`a${k}`} className={k === 0 ? "h" : "l"} d={`M${24 + (k + 3) * 3} ${56 + k * 11}Q80 ${40 + k * 9} ${118 + (k + 3) * 3} ${30 + k * 10}`} />)}
        {[-2, -1, 0, 1, 2].map((k) => <path key={`b${k}`} className="l2" d={`M${78 + k * 21} ${14 + Math.abs(k) * 4}Q${84 + k * 20} 54 ${72 + k * 21} ${94 - Math.abs(k) * 4}`} />)}
      </g>);
    case "lap": return (
      <g>
        <path className="l w" d="M26 78Q10 40 40 30T74 46 96 26 138 34 126 66 88 70 58 90 26 78Z" />
        <path className="h w" d="M40 30Q66 20 74 46T96 26 138 34" />
        <path className="l2" d="M22 70l10-6" /><circle className="dh" cx="126" cy="66" r="4" />
      </g>);
    case "foil": return (
      <g>
        <path className="f" d="M22 62Q40 34 78 40T142 70Q96 62 22 62Z" /><path className="l" d="M22 62Q40 34 78 40T142 70Q96 62 22 62Z" />
        <path className="l" d="M108 44Q126 40 148 56 128 52 108 44Z" />
        <path className="l2" d="M8 40Q40 12 88 24T152 52M8 76Q60 76 100 80T152 90" />
        <path className="h" d="M78 62V98M72 92l6 7 6-7" />
      </g>);
    case "antenna": return (
      <g>
        <path className="l" d="M80 100V44M66 100h28M80 44l-16 22M80 44l16 22" /><circle className="dh" cx="80" cy="38" r="5" />
        {[18, 30, 42].map((r) => <path key={r} className={r === 18 ? "h" : r === 30 ? "h2" : "l2"} d={`M${80 - r * 0.87} ${38 - r * 0.6}A${r} ${r} 0 00${80 - r * 0.87} ${38 + r * 0.6}M${80 + r * 0.87} ${38 - r * 0.6}A${r} ${r} 0 01${80 + r * 0.87} ${38 + r * 0.6}`} />)}
      </g>);
    case "cells": return <g>{Array.from({ length: 24 }, (_, k) => <circle key={k} className={k % 7 === 3 ? "h" : "l"} cx={29 + (k % 8) * 14.6 + (Math.floor(k / 8) % 2) * 7} cy={30 + Math.floor(k / 8) * 22} r="8.2" />)}</g>;
    case "tire": return <g><ellipse className="f" cx="80" cy="54" rx="34" ry="42" /><ellipse className="l" cx="80" cy="54" rx="34" ry="42" /><ellipse className="l" cx="80" cy="54" rx="18" ry="23" /><path className="h" d={`M${pts(40, (t) => [12 + t * 136, 54 - 34 * Math.sin(1.4 * Math.atan(6 * (t * 2 - 1)))])}`} /></g>;
    default: return <g><path className="l" d="M80 8v14M80 86v14M62 22h36M62 86h36" /><path className="h" d="M66 28l28 8-28 8 28 8-28 8 28 8-28 8" /><path className="l2" d="M74 22v34h12V22" /></g>;
  }
}

/** A picture of what it works on, or the plain kind tile with the subteam's mark in its hue. The ground is always the neutral one. */
export function PluginArt({ item, size = 40, className }: { item: Draw; size?: number; className?: string }) {
  const kind = item.icon ? null : subject(item);
  return (
    <span className={cx("nx-store-art", className)} style={item.code ? ({ "--c": subteamColor(item.code, "glyph") } as CSSProperties) : undefined}>
      {item.icon ? <img src={item.icon} alt="" draggable={false} style={{ width: size * 1.6, height: size * 1.6 }} /> : kind ? <svg className="nx-store-subj" viewBox="0 0 160 108" aria-hidden><Subject kind={kind} /></svg> : item.code ? <SubteamGlyph code={item.code} size={size} /> : <Icon as={IconPuzzle} size={size} stroke={1.5} />}
    </span>
  );
}

export const PluginMini = ({ item, size = 18 }: { item: Draw; size?: number }) =>
  item.icon ? <img src={item.icon} alt="" width={size} height={size} /> : item.code ? <SubteamGlyph code={item.code} size={size} /> : <Icon as={IconPuzzle} size={size} />;

/** The coilover the kit draws for Suspension, as an icon for the sidebar. */
const Coilover = forwardRef<SVGSVGElement, { size?: number | string; stroke?: number | string; className?: string }>(function Coilover({ size = 24, stroke = 1.75, ...p }, ref) {
  return (
    <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 2.5v3M12 18.5v3M7 5.5h10M7 18.5h10M7.5 8l9 2.2l-9 2.2l9 2.2l-9 2.2" fill="none" style={{ fill: "none" }} />
    </svg>
  );
}) as unknown as TablerIcon;
const ROW: Record<string, TablerIcon> = {
  AED: IconWind, AEM: IconBoxMultiple, BAT: IconBattery3, BRK: IconDisc, CHA: IconVectorTriangle, DAQ: IconActivity, DRI: IconSteeringWheel, DRV: IconSettings, ENG: IconEngine, HV: IconBolt, LV: IconWaveSquare, OPS: IconFlag, PER: IconStopwatch, SUS: Coilover,
};
/** A row under Tools takes its subteam's mark, so two plugins are not two puzzles. */
export const rowIcon = (code: string | null): TablerIcon => ROW[(code ?? "").toUpperCase()] ?? IconPuzzle;
