// Normalised tire test dataset + the mapping step that turns any raw table
// (TTC .dat/.mat, CSV) into it.
//
// Internal convention: canonical SI units (see units.ts) and ISO-W axes, the
// convention the Magic Formula equations are written in. FZ is therefore a
// POSITIVE load. Raw data arrives in whatever convention the rig used; TTC
// (Calspan) data is SAE: z down, so its FZ is negative.
//
// SAE → ISO-W is a 180° rotation about x: y and z flip. Slip angle (a
// rotation about z) and FY, FZ, MZ flip sign; inclination angle and MX (about
// x), FX and slip ratio are unchanged.

import { converter, type UnitKind } from "./units";

export type ChannelId =
  | "ET" | "SA" | "SL" | "FZ" | "IA" | "P" | "V"
  | "FX" | "FY" | "MZ" | "MX" | "RL" | "RE" | "N" | "TSTC" | "AMBTMP";

export interface ChannelDef {
  id: ChannelId;
  label: string;
  kind: UnitKind;
  /** Flips sign going SAE → ISO-W. */
  saeFlip: boolean;
  /** Required for any fitting. */
  required?: boolean;
  /** Spellings recognised when auto-mapping columns (lower-case). */
  aliases: string[];
  /** Unit assumed for TTC SI run files when the file carries none. */
  ttcSi: string;
}

export const CHANNEL_DEFS: ChannelDef[] = [
  { id: "ET", label: "Elapsed time", kind: "time", saeFlip: false, aliases: ["et", "time", "t", "elapsed time"], ttcSi: "s" },
  { id: "SA", label: "Slip angle α", kind: "angle", saeFlip: true, required: true, aliases: ["sa", "slip angle", "slipangle", "alpha", "slip_angle"], ttcSi: "deg" },
  { id: "SL", label: "Slip ratio κ", kind: "ratio", saeFlip: false, aliases: ["sl", "slip ratio", "slipratio", "kappa", "slip_ratio", "sr_re"], ttcSi: "-" },
  { id: "FZ", label: "Normal load Fz", kind: "force", saeFlip: true, required: true, aliases: ["fz", "load", "normal load", "vertical load", "normal_force"], ttcSi: "N" },
  { id: "IA", label: "Inclination / camber γ", kind: "angle", saeFlip: false, aliases: ["ia", "camber", "inclination", "inclination angle", "gamma"], ttcSi: "deg" },
  { id: "P", label: "Pressure", kind: "pressure", saeFlip: false, aliases: ["p", "pressure", "inflation pressure", "pres"], ttcSi: "kPa" },
  { id: "V", label: "Road speed", kind: "speed", saeFlip: false, aliases: ["v", "speed", "velocity", "road speed"], ttcSi: "kph" },
  { id: "FX", label: "Longitudinal force Fx", kind: "force", saeFlip: false, aliases: ["fx", "longitudinal force", "drive force"], ttcSi: "N" },
  { id: "FY", label: "Lateral force Fy", kind: "force", saeFlip: true, aliases: ["fy", "lateral force", "side force"], ttcSi: "N" },
  { id: "MZ", label: "Aligning moment Mz", kind: "moment", saeFlip: true, aliases: ["mz", "aligning moment", "aligning torque", "sat"], ttcSi: "N-m" },
  { id: "MX", label: "Overturning moment Mx", kind: "moment", saeFlip: false, aliases: ["mx", "overturning moment"], ttcSi: "N-m" },
  { id: "RL", label: "Loaded radius", kind: "length", saeFlip: false, aliases: ["rl", "loaded radius"], ttcSi: "cm" },
  { id: "RE", label: "Effective radius", kind: "length", saeFlip: false, aliases: ["re", "effective radius", "rolling radius"], ttcSi: "cm" },
  { id: "N", label: "Wheel speed", kind: "rotation", saeFlip: false, aliases: ["n", "wheel speed", "rpm"], ttcSi: "rpm" },
  { id: "TSTC", label: "Tread temp (center)", kind: "temperature", saeFlip: false, aliases: ["tstc", "tread temp", "surface temp"], ttcSi: "degC" },
  { id: "AMBTMP", label: "Ambient temp", kind: "temperature", saeFlip: false, aliases: ["ambtmp", "ambient", "ambient temp"], ttcSi: "degC" },
];

export const CHANNEL_DEF: Record<ChannelId, ChannelDef> = Object.fromEntries(CHANNEL_DEFS.map((d) => [d.id, d])) as Record<ChannelId, ChannelDef>;

/** What a reader produces: named numeric columns, units as found (may be
 *  empty), plus any description text. */
export interface RawTable {
  source: string;
  description: string;
  columns: { name: string; unit: string; data: Float64Array }[];
  warnings: string[];
}

export type SignConvention = "SAE" | "ISO-W";

export interface ColumnMapping {
  column: string;
  unit: string;
  /** Extra sign flip on top of the convention conversion. */
  invert?: boolean;
}

export type Mapping = Partial<Record<ChannelId, ColumnMapping>>;

export interface TireDataset {
  name: string;
  source: string;
  n: number;
  ch: Partial<Record<ChannelId, Float64Array>>;
  warnings: string[];
  /** Raw columns NOT used by the mapping, in file units, keyed by `extraRef(raw column name)`; same length n, rows aligned with ch. */
  extra?: Record<string, Float64Array>;
  /** 0-based row in the source file for each sample (rows dropped for NaN are skipped). */
  row?: Int32Array;
  /** Set by applyCollection: which source dataset each sample came from and its position in it. */
  origin?: { src: Uint16Array; pos: Int32Array };
}

/** How an unmapped raw column is referred to. One named like a channel ("P") gets a prefix: its values are in
 *  the file's units, and the plain name means the mapped channel. */
export const extraRef = (column: string): string => (column in CHANNEL_DEF ? `raw ${column}` : column);

/** Split a header like "SA (deg)", "Fz_N", "FY [lb]" into name + unit. */
export function splitHeaderUnit(header: string): { name: string; unit: string } {
  const h = header.trim();
  const br = /^(.*?)[\s_]*[([]\s*([^)\]]*)\s*[)\]]\s*$/.exec(h);
  if (br) return { name: br[1].trim(), unit: br[2].trim() };
  return { name: h, unit: "" };
}

/** Guess a mapping from column names (TTC names match exactly; common
 *  spellings match by alias). Units come from the file when present,
 *  otherwise the TTC SI defaults. */
export function autoMap(raw: RawTable): Mapping {
  const map: Mapping = {};
  const used = new Set<string>();
  for (const def of CHANNEL_DEFS) {
    const hit = raw.columns.find((c) => {
      if (used.has(c.name)) return false;
      const { name } = splitHeaderUnit(c.name);
      const n = name.toLowerCase().replace(/[_\s]+/g, " ").trim();
      return n === def.id.toLowerCase() || def.aliases.some((a) => a.replace(/_/g, " ") === n);
    });
    if (!hit) continue;
    used.add(hit.name);
    const headerUnit = splitHeaderUnit(hit.name).unit;
    const unit = hit.unit || headerUnit;
    map[def.id] = { column: hit.name, unit: unit && converter(def.kind, unit) ? unit : def.ttcSi };
  }
  return map;
}

/** Mapped channels whose unit the file doesn't state in a way we can read, so the TTC SI default was
 *  taken. Slip ratio and time are left out: they have one sensible unit. */
export function assumedUnits(raw: RawTable, map: Mapping): { id: ChannelId; unit: string }[] {
  const out: { id: ChannelId; unit: string }[] = [];
  for (const def of CHANNEL_DEFS) {
    const m = map[def.id];
    if (!m || def.kind === "ratio" || def.kind === "time" || m.unit !== def.ttcSi) continue;
    const col = raw.columns.find((c) => c.name === m.column);
    if (!col) continue;
    const stated = col.unit || splitHeaderUnit(col.name).unit;
    if (!stated || !converter(def.kind, stated)) out.push({ id: def.id, unit: m.unit });
  }
  return out;
}

export function assumedUnitsText(list: { id: ChannelId; unit: string }[]): string {
  return `The file doesn't say which units it uses for ${list.map((a) => `${a.id} (read as ${a.unit})`).join(", ")}. Check them under Channels.`;
}

/** Best guess at the raw sign convention: rigs that report load as negative
 *  are SAE (TTC); positive load means ISO-W-like. */
export function guessConvention(raw: RawTable, map: Mapping): SignConvention {
  const fz = map.FZ ? raw.columns.find((c) => c.name === map.FZ!.column) : undefined;
  if (!fz) return "SAE";
  let neg = 0;
  let pos = 0;
  for (let i = 0; i < fz.data.length; i += Math.max(1, Math.floor(fz.data.length / 2000))) {
    const v = fz.data[i];
    if (v < 0) neg++;
    else if (v > 0) pos++;
  }
  return neg > pos ? "SAE" : "ISO-W";
}

/** Apply a mapping: select columns, convert units and sign convention, drop
 *  rows where a required channel is not finite. */
export function buildDataset(raw: RawTable, map: Mapping, convention: SignConvention, name = raw.source): TireDataset {
  const warnings: string[] = [];
  const cols: Partial<Record<ChannelId, Float64Array>> = {};
  let n = Infinity;
  for (const def of CHANNEL_DEFS) {
    const m = map[def.id];
    if (!m) continue;
    const col = raw.columns.find((c) => c.name === m.column);
    if (!col) {
      warnings.push(`${def.label}: column '${m.column}' not found.`);
      continue;
    }
    const conv = converter(def.kind, m.unit);
    if (!conv) {
      warnings.push(`${def.label}: unit '${m.unit}' not recognised — values used as-is.`);
    }
    const sign = (convention === "SAE" && def.saeFlip ? -1 : 1) * (m.invert ? -1 : 1);
    const out = new Float64Array(col.data.length);
    for (let i = 0; i < out.length; i++) out[i] = sign * (conv ? conv(col.data[i]) : col.data[i]);
    cols[def.id] = out;
    n = Math.min(n, out.length);
  }
  for (const def of CHANNEL_DEFS) if (def.required && !cols[def.id]) warnings.push(`${def.label} is not mapped — fitting needs it.`);
  if (!Number.isFinite(n)) n = 0;
  const assumed = assumedUnits(raw, map);
  if (assumed.length) warnings.push(assumedUnitsText(assumed));

  const mapped = new Set(Object.values(map).filter(Boolean).map((m) => m!.column));
  let extra: Record<string, Float64Array> = {};
  for (const c of raw.columns) if (!mapped.has(c.name)) extra[extraRef(c.name)] = c.data;
  let row: Int32Array = new Int32Array(n);
  for (let i = 0; i < n; i++) row[i] = i;

  // Drop rows where a required channel is NaN.
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    let ok = true;
    for (const id of ["SA", "FZ"] as const) {
      const c = cols[id];
      if (c && !Number.isFinite(c[i])) ok = false;
    }
    if (ok) keep.push(i);
  }
  if (keep.length < n) {
    warnings.push(`${n - keep.length} rows dropped (missing slip angle or load).`);
    for (const id of Object.keys(cols) as ChannelId[]) {
      const src = cols[id]!;
      const dst = new Float64Array(keep.length);
      for (let j = 0; j < keep.length; j++) dst[j] = src[keep[j]];
      cols[id] = dst;
    }
    const ex: Record<string, Float64Array> = {};
    for (const k of Object.keys(extra)) {
      const src = extra[k];
      const dst = new Float64Array(keep.length);
      for (let j = 0; j < keep.length; j++) dst[j] = src[keep[j]];
      ex[k] = dst;
    }
    extra = ex;
    const r2 = new Int32Array(keep.length);
    for (let j = 0; j < keep.length; j++) r2[j] = row[keep[j]];
    row = r2;
    n = keep.length;
  } else {
    for (const id of Object.keys(cols) as ChannelId[]) if (cols[id]!.length !== n) cols[id] = cols[id]!.slice(0, n);
    for (const k of Object.keys(extra)) if (extra[k].length !== n) extra[k] = extra[k].slice(0, n);
  }

  // Sanity: load should be positive in ISO-W.
  const fz = cols.FZ;
  if (fz && n > 0) {
    let neg = 0;
    for (let i = 0; i < n; i++) if (fz[i] < 0) neg++;
    if (neg > n / 2) warnings.push("Most loads are negative after conversion — the sign convention is probably wrong (TTC data is SAE).");
  }
  return { name, source: raw.source, n, ch: cols, warnings: [...raw.warnings, ...warnings], extra, row };
}

/** New dataset with only the rows in `idx`. */
export function subset(ds: TireDataset, idx: ArrayLike<number>, name = ds.name): TireDataset {
  const ch: Partial<Record<ChannelId, Float64Array>> = {};
  for (const [k, v] of Object.entries(ds.ch) as [ChannelId, Float64Array][]) {
    const out = new Float64Array(idx.length);
    for (let j = 0; j < idx.length; j++) out[j] = v[idx[j]];
    ch[k] = out;
  }
  const out: TireDataset = { name, source: ds.source, n: idx.length, ch, warnings: ds.warnings };
  if (ds.extra) {
    const extra: Record<string, Float64Array> = {};
    for (const [k, v] of Object.entries(ds.extra)) extra[k] = pick64(v, idx);
    out.extra = extra;
  }
  if (ds.row) {
    const row = new Int32Array(idx.length);
    for (let j = 0; j < idx.length; j++) row[j] = ds.row[idx[j]];
    out.row = row;
  }
  if (ds.origin) {
    const src = new Uint16Array(idx.length);
    const pos = new Int32Array(idx.length);
    for (let j = 0; j < idx.length; j++) {
      src[j] = ds.origin.src[idx[j]];
      pos[j] = ds.origin.pos[idx[j]];
    }
    out.origin = { src, pos };
  }
  return out;
}

function pick64(v: Float64Array, idx: ArrayLike<number>): Float64Array {
  const out = new Float64Array(idx.length);
  for (let j = 0; j < idx.length; j++) out[j] = v[idx[j]];
  return out;
}

/** Read as 0 when a run on its own doesn't have them, so also when it is appended to runs that do. */
const ZERO_WHEN_MISSING: ReadonlySet<ChannelId> = new Set(["SL", "IA"]);

/** What appending these runs does to channels that only some of them have. */
export function combineWarnings(list: TireDataset[]): string[] {
  const out: string[] = [];
  for (const def of CHANNEL_DEFS) {
    const lack = list.filter((d) => !d.ch[def.id]).map((d) => d.name);
    if (!lack.length || lack.length === list.length) continue;
    const who = lack.slice(0, 3).join(", ") + (lack.length > 3 ? ` and ${lack.length - 3} more` : "");
    out.push(ZERO_WHEN_MISSING.has(def.id) ? `${def.label} (${def.id}) isn't in ${who}, so it is read as 0 there.` : `${def.label} (${def.id}) is left out, because it isn't in ${who}.`);
  }
  return out;
}

/** Concatenate datasets. Slip ratio and camber missing in some inputs are 0 there; other channels missing in
 *  any input are dropped, with a warning. `renumber` makes the result one
 *  continuous run: row 0…n−1, ET continuous from 0 (each source starts one median dt after the previous
 *  one ends), origin src all 0 / pos 0…n−1. */
export function concatDatasets(list: TireDataset[], name = "Combined", opts?: { renumber?: boolean }): TireDataset {
  const out = concatRaw(list, name);
  return opts?.renumber ? renumberDataset(out, list) : out;
}

function medianDt(t: ArrayLike<number>, n: number): number {
  const d: number[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const v = t[i + 1] - t[i];
    if (Number.isFinite(v) && v > 0) d.push(v);
  }
  if (!d.length) return 0;
  d.sort((a, b) => a - b);
  const m = d.length >> 1;
  return d.length % 2 ? d[m] : (d[m - 1] + d[m]) / 2;
}

function renumberDataset(ds: TireDataset, list: TireDataset[]): TireDataset {
  const n = ds.n;
  const out: TireDataset = { ...ds };
  const row = new Int32Array(n);
  const pos = new Int32Array(n);
  for (let i = 0; i < n; i++) row[i] = pos[i] = i;
  out.row = row;
  out.origin = { src: new Uint16Array(n), pos };
  if (list.length && list.every((d) => d.ch.ET) && ds.ch.ET) {
    const et = new Float64Array(n);
    let o = 0;
    let next = 0;
    for (const d of list) {
      const src = d.ch.ET!;
      if (d.n === 0) continue;
      const shift = next - src[0];
      for (let i = 0; i < d.n; i++) et[o + i] = src[i] + shift;
      next = et[o + d.n - 1] + medianDt(src, d.n);
      o += d.n;
    }
    out.ch = { ...ds.ch, ET: et };
  }
  return out;
}

function concatRaw(list: TireDataset[], name: string): TireDataset {
  if (list.length === 1) return { ...list[0], name };
  const ids = CHANNEL_DEFS.map((d) => d.id).filter((id) => list.length > 0 && (list.every((d) => d.ch[id]) || (ZERO_WHEN_MISSING.has(id) && list.some((d) => d.ch[id]))));
  const n = list.reduce((s, d) => s + d.n, 0);
  const ch: Partial<Record<ChannelId, Float64Array>> = {};
  for (const id of ids) {
    const out = new Float64Array(n);
    let o = 0;
    for (const d of list) {
      const src = d.ch[id];
      if (src) out.set(src.subarray(0, d.n), o);
      o += d.n;
    }
    ch[id] = out;
  }
  const out: TireDataset = { name, source: list.map((d) => d.source).join(" + "), n, ch, warnings: [...new Set([...combineWarnings(list), ...list.flatMap((d) => d.warnings)])] };
  if (list.length && list.every((d) => d.extra)) {
    const names = Object.keys(list[0].extra!).filter((k) => list.every((d) => d.extra![k]));
    const extra: Record<string, Float64Array> = {};
    for (const k of names) {
      const o = new Float64Array(n);
      let p = 0;
      for (const d of list) {
        o.set(d.extra![k].subarray(0, d.n), p);
        p += d.n;
      }
      extra[k] = o;
    }
    out.extra = extra;
  }
  if (list.length && list.every((d) => d.row)) {
    const row = new Int32Array(n);
    let p = 0;
    for (const d of list) {
      row.set(d.row!.subarray(0, d.n), p);
      p += d.n;
    }
    out.row = row;
  }
  if (list.length && list.every((d) => d.origin)) {
    const src = new Uint16Array(n);
    const pos = new Int32Array(n);
    let p = 0;
    for (const d of list) {
      src.set(d.origin!.src.subarray(0, d.n), p);
      pos.set(d.origin!.pos.subarray(0, d.n), p);
      p += d.n;
    }
    out.origin = { src, pos };
  }
  return out;
}

/** Data for a channel reference: a ChannelId present in ds.ch, else a raw extra column. */
export function channelData(ds: TireDataset, ref: string): Float64Array | undefined {
  if (CHANNEL_DEF[ref as ChannelId] && ds.ch[ref as ChannelId]) return ds.ch[ref as ChannelId];
  return ds.extra?.[ref];
}

/** Present ChannelIds in CHANNEL_DEFS order, then extra column names. */
export function channelRefs(ds: TireDataset): string[] {
  const out: string[] = CHANNEL_DEFS.filter((d) => ds.ch[d.id]).map((d) => d.id);
  if (ds.extra) out.push(...Object.keys(ds.extra));
  return out;
}
