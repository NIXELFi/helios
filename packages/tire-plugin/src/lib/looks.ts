// How a plot tells its curves apart. Each thing that varies (the tires, load,
// camber…) is shown by hue, saturation, luminosity and / or line type. Every
// colour channel belongs to one variation at a time, so the channels combine:
// hue = tire and luminosity = load gives two tires in two shades each.

import type { DashStyle } from "../charts/plotSpec";
import type { InputId, PlotItem, VaryBy, VaryColor, VaryLook } from "../project/types";
import { shade } from "./color";

export const LOAD_COLORS = ["--nx-tr-speed", "--nx-tr-aps", "--nx-tr-brake", "--nx-tr-tps", "--nx-tr-damper", "--nx-tr-rpm", "--nx-tr-lat", "--nx-tr-steer"];
export const DASH_ORDER: DashStyle[] = ["solid", "dash", "dot", "dashdot", "longdash"];

/** One active variation: what varies, its values, and how they are shown. */
export interface Vary {
  by: VaryBy;
  /** Stable key per value (model id, or the rounded number), used for overrides. */
  keys: string[];
  /** Default hue per value. */
  hues: string[];
  color: VaryColor;
  line: boolean;
  look: VaryLook;
}

type Input = { by: VaryBy; keys: string[]; hues: string[] };

const SPREAD: Record<"sat" | "light", [number, number]> = { sat: [25, 95], light: [78, 42] };

/** Channels for each variation: what the user chose, the rest filled from what is free. */
export function assignLooks(plot: PlotItem, active: Input[]): Vary[] {
  const looks = plot.looks ?? {};
  // Plots from before `looks` showed curve sets by line type once hue was taken; keep that.
  const free: (VaryColor | "line")[] = plot.looks ? ["hue", "light", "line", "sat"] : ["hue", "line", "light", "sat"];
  const take = (c: VaryColor | "line") => {
    const i = free.indexOf(c);
    if (i >= 0) free.splice(i, 1);
  };
  for (const a of active) {
    const l = looks[a.by];
    if (l?.color && l.color !== "none") take(l.color);
    if (l?.line) take("line");
  }
  return active.map((a) => {
    const look = looks[a.by] ?? {};
    if (look.color !== undefined || look.line !== undefined) return { ...a, look, color: look.color ?? "none", line: !!look.line };
    const c = free.shift();
    return { ...a, look, color: c === undefined || c === "line" ? "none" : c, line: c === "line" };
  });
}

/** Saturation or luminosity (0–100) of value i. */
export function levelOf(v: Vary, i: number): number {
  const own = v.look.levels?.[v.keys[i]];
  if (own !== undefined) return own;
  const [a, b] = SPREAD[v.color === "sat" ? "sat" : "light"];
  const n = v.keys.length;
  return n < 2 ? Math.round((a + b) / 2) : Math.round(a + ((b - a) * i) / (n - 1));
}

export const hueOf = (v: Vary, i: number): string => v.look.colors?.[v.keys[i]] ?? v.hues[i];
export const dashOfValue = (v: Vary, i: number): DashStyle => v.look.dashes?.[v.keys[i]] ?? DASH_ORDER[i % DASH_ORDER.length];

/** Colour and line type of the curve at these value keys. `skip` leaves a variation out (data has no tire). */
export function paint(vs: Vary[], base: string, at: Partial<Record<VaryBy, string>>, skip?: VaryBy): { color: string; dash: DashStyle } {
  let color = base;
  let s: number | undefined;
  let l: number | undefined;
  let dash: DashStyle = "solid";
  for (const v of vs) {
    if (v.by === skip) continue;
    const i = v.keys.indexOf(at[v.by] ?? "");
    if (i < 0) continue;
    if (v.color === "hue") color = hueOf(v, i);
    else if (v.color === "sat") s = levelOf(v, i);
    else if (v.color === "light") l = levelOf(v, i);
    if (v.line) dash = dashOfValue(v, i);
  }
  return { color: shade(color, { s, l }), dash };
}

/** The colour a single value has on its own (legend entries, editor swatches). */
export function sampleOf(v: Vary, i: number, base: string): { color: string; dash: DashStyle } {
  return paint([v], base, { [v.by]: v.keys[i] });
}

/** Set one variation's look. A colour channel or line type in use elsewhere swaps places with what this one had. */
export function withLook(plot: PlotItem, all: Vary[], by: VaryBy, patch: Partial<VaryLook>): PlotItem {
  const cur = all.find((v) => v.by === by);
  const next: Partial<Record<VaryBy, VaryLook>> = { ...plot.looks };
  // Pin what is shown now when a channel changes (or on old plots), so the others don't move.
  const channels = patch.color !== undefined || patch.line !== undefined;
  if (channels || !plot.looks) for (const v of all) next[v.by] = { ...next[v.by], color: v.color, line: v.line };
  if (cur && patch.color && patch.color !== "none") {
    const other = all.find((v) => v.by !== by && v.color === patch.color);
    if (other) next[other.by] = { ...next[other.by], color: cur.color };
  }
  if (cur && patch.line) for (const v of all) if (v.by !== by && v.line) next[v.by] = { ...next[v.by], line: false };
  next[by] = { ...next[by], ...patch };
  return { ...plot, looks: next };
}

/** Drop a variation's look (when it is removed). */
export function withoutLook(plot: PlotItem, by: VaryBy): PlotItem {
  if (!plot.looks?.[by]) return plot;
  const { [by]: _gone, ...rest } = plot.looks;
  return { ...plot, looks: rest };
}

/** Move a value's overrides when the value itself is edited. */
export function renameLookKey(plot: PlotItem, by: InputId, from: string, to: string): PlotItem {
  const l = plot.looks?.[by];
  if (!l || from === to) return plot;
  const mv = <T,>(r?: Record<string, T>) => {
    if (!r || !(from in r)) return r;
    const { [from]: x, ...rest } = r;
    return { ...rest, [to]: x };
  };
  return { ...plot, looks: { ...plot.looks, [by]: { ...l, colors: mv(l.colors), levels: mv(l.levels), dashes: mv(l.dashes) } } };
}
