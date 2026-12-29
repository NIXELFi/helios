// .tir property-file reader/writer (ADAMS / TNO / OptimumTire / MFeval format).
//
// PROPRIETARY-DATA RULE: real .tir files are team-confidential and are never
// committed. This is a runtime loader; tests use synthetic coefficients.
//
// Grammar (same line rules as lapsim-core's parseTirText, but section-aware):
//   [SECTION]                       section header
//   KEY = value   $ comment         entry; value is a number or a quoted /
//                                   bare string
//   $ ... | ! ...                   comment lines
//   { ... } / table rows            kept but not interpreted
// Non-SI [UNITS] are converted to SI on read for the dimensional entries the
// model uses; the writer always emits SI.

import { COEFFS, COEFF_BY_NAME, usedBy } from "../coeffs/registry";
import { keepsDefault, resolve } from "../model/mf";
import { VARIANT_FITTYP, variantFromFittyp, type MfVariant, type TireModel } from "../model/types";

export interface TirEntry {
  section: string;
  key: string;
  value: number | string;
  comment: string;
}

export interface TirParseResult {
  model: TireModel;
  entries: TirEntry[];
  warnings: string[];
}

const LENGTH_TO_M: Record<string, number> = {
  meter: 1, metre: 1, m: 1, millimeter: 1e-3, millimetre: 1e-3, mm: 1e-3,
  centimeter: 1e-2, centimetre: 1e-2, cm: 1e-2, inch: 0.0254, in: 0.0254, foot: 0.3048, ft: 0.3048,
};
const FORCE_TO_N: Record<string, number> = {
  newton: 1, n: 1, kilonewton: 1000, kn: 1000, pound_force: 4.4482216152605, lbf: 4.4482216152605,
  kg_force: 9.80665, kgf: 9.80665,
};
const PRESSURE_TO_PA: Record<string, number> = {
  pascal: 1, pa: 1, kpa: 1000, kilopascal: 1000, bar: 1e5, psi: 6894.757293168, mpa: 1e6,
};
const TIME_TO_S: Record<string, number> = { second: 1, s: 1, sec: 1, millisecond: 1e-3, ms: 1e-3, minute: 60 };
const ANGLE_TO_RAD: Record<string, number> = { radian: 1, radians: 1, rad: 1, degree: Math.PI / 180, degrees: Math.PI / 180, deg: Math.PI / 180 };

const LENGTH_KEYS = ["UNLOADED_RADIUS", "WIDTH", "RIM_RADIUS", "RIM_WIDTH"];
const FORCE_KEYS = ["FNOMIN", "FZMIN", "FZMAX"];
const PRESSURE_KEYS = ["NOMPRES", "INFLPRES", "PRESMIN", "PRESMAX"];
const ANGLE_KEYS = ["ALPMIN", "ALPMAX", "CAMMIN", "CAMMAX"];

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1);
  return t;
}

function splitComment(line: string): [string, string] {
  // A `$` inside quotes is not a comment.
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === q) q = null;
    } else if (ch === "'" || ch === '"') q = ch;
    else if (ch === "$") return [line.slice(0, i), line.slice(i + 1).trim()];
  }
  return [line, ""];
}

function variantFromFormat(format: string | undefined): MfVariant | null {
  const f = (format ?? "").toUpperCase();
  return f.includes("62") ? "mf62" : f.includes("61") ? "mf61" : f.includes("PAC2002") || f.includes("52") ? "mf52" : null;
}

/** Parse .tir text into a model. Throws only if the text has no recognisable
 *  entries at all; anything odd becomes a warning. */
export function parseTir(text: string, name = "Imported tire"): TirParseResult {
  const entries: TirEntry[] = [];
  const warnings: string[] = [];
  let section = "";
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("$") || line.startsWith("!")) continue;
    if (line.startsWith("[")) {
      const m = /^\[([^\]]+)\]/.exec(line);
      section = m ? m[1].trim().toUpperCase() : section;
      continue;
    }
    if (line.startsWith("{")) continue; // table header row
    const [body, comment] = splitComment(line);
    const eq = body.indexOf("=");
    if (eq < 0) continue; // table data rows etc.
    const key = body.slice(0, eq).trim().toUpperCase();
    const rawVal = body.slice(eq + 1).trim();
    if (!key) continue;
    const num = Number(rawVal.replace(/[dD]/, "e"));
    const isQuoted = /^['"]/.test(rawVal);
    entries.push({ section, key, value: !isQuoted && rawVal !== "" && Number.isFinite(num) ? num : unquote(rawVal), comment });
  }
  if (entries.length === 0) throw new Error("No KEY = value entries found — this does not look like a .tir file.");

  const units = new Map<string, string>();
  for (const e of entries) if (e.section === "UNITS" && typeof e.value === "string") units.set(e.key, e.value.toLowerCase());

  const factor = (table: Record<string, number>, unitKey: string): number => {
    const u = units.get(unitKey);
    if (!u) return 1;
    const f = table[u.replace(/\s+/g, "_")];
    if (f === undefined) {
      warnings.push(`Unknown ${unitKey} unit '${u}' — assumed SI.`);
      return 1;
    }
    return f;
  };
  const fL = factor(LENGTH_TO_M, "LENGTH");
  const fF = factor(FORCE_TO_N, "FORCE");
  const fP = units.has("PRESSURE") ? factor(PRESSURE_TO_PA, "PRESSURE") : fF / (fL * fL);
  const fT = factor(TIME_TO_S, "TIME");
  const fA = factor(ANGLE_TO_RAD, "ANGLE");
  if (fA !== 1) warnings.push("ANGLE unit is not radians: angle limits were converted, but 1/rad-type coefficients are taken as-is.");

  const coeffs: Record<string, number> = {};
  const strings: Record<string, string> = {};
  const sections: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const e of entries) {
    if (e.section === "UNITS" || e.section === "MDI_HEADER") {
      if (typeof e.value === "string") strings[`${e.section}.${e.key}`] = e.value;
      continue;
    }
    if (typeof e.value === "string") {
      strings[e.key] = e.value;
      continue;
    }
    const prev = seen.get(e.key);
    if (prev !== undefined && prev !== e.section) warnings.push(`${e.key} appears in both [${prev}] and [${e.section}] — last one wins.`);
    seen.set(e.key, e.section);
    let v = e.value;
    if (LENGTH_KEYS.includes(e.key)) v *= fL;
    else if (FORCE_KEYS.includes(e.key)) v *= fF;
    else if (PRESSURE_KEYS.includes(e.key)) v *= fP;
    else if (ANGLE_KEYS.includes(e.key)) v *= fA;
    else if (e.key === "VERTICAL_STIFFNESS") v *= fF / fL;
    else if (e.key === "LONGVL") v *= fL / fT;
    coeffs[e.key] = v;
    if (!COEFF_BY_NAME.has(e.key) && e.key !== "FITTYP") sections[e.key] = e.section;
  }

  let variant = variantFromFittyp(coeffs.FITTYP);
  if (!variant) {
    variant = variantFromFormat(strings.PROPERTY_FILE_FORMAT);
    if (!variant) {
      variant = "PPY1" in coeffs || "PKY4" in coeffs ? "mf61" : "mf52";
      warnings.push(`FITTYP ${coeffs.FITTYP ?? "missing"} not recognised — treated as ${variant === "mf61" ? "MF6.1" : "MF5.2"}.`);
    }
  }
  delete coeffs.FITTYP;
  if (!("FNOMIN" in coeffs)) warnings.push("FNOMIN missing — the default nominal load will be used.");
  if (!("UNLOADED_RADIUS" in coeffs)) warnings.push("UNLOADED_RADIUS missing — the default radius will be used.");

  return { model: { name, variant, coeffs, strings, sections }, entries, warnings };
}

const SECTION_ORDER = [
  "MODEL",
  "DIMENSION",
  "OPERATING_CONDITIONS",
  "VERTICAL",
  "LONG_SLIP_RANGE",
  "SLIP_ANGLE_RANGE",
  "INCLINATION_ANGLE_RANGE",
  "VERTICAL_FORCE_RANGE",
  "INFLATION_PRESSURE_RANGE",
  "SCALING_COEFFICIENTS",
  "LONGITUDINAL_COEFFICIENTS",
  "OVERTURNING_COEFFICIENTS",
  "LATERAL_COEFFICIENTS",
  "ROLLING_COEFFICIENTS",
  "ALIGNING_COEFFICIENTS",
];

/** Not read by the equations: a missing one is left out rather than written with a made-up value. */
const INFORMATIONAL = new Set(["WIDTH", "RIM_RADIUS", "ASPECT_RATIO", "VERTICAL_DAMPING"]);

const fmtNum = (v: number): string => String(v);

function line(key: string, value: string, comment: string): string {
  const c = comment.length > 70 ? `${comment.slice(0, 67)}...` : comment;
  return `${key.padEnd(26)}= ${value.padEnd(24)}$ ${c}`;
}

export interface WriteTirOptions {
  /** Free text for the header comment (e.g. data source, fit date). */
  note?: string;
  /** Write only coefficients the variant uses (default true). */
  onlyUsed?: boolean;
}

/** Serialise a model as a standard SI .tir file. */
export function writeTir(model: TireModel, opts: WriteTirOptions = {}): string {
  const variant: MfVariant = model.variant;
  const onlyUsed = opts.onlyUsed ?? true;
  const out: string[] = [];
  out.push("[MDI_HEADER]");
  out.push(line("FILE_TYPE", "'tir'", ""));
  out.push(line("FILE_VERSION", "3.0", ""));
  out.push(line("FILE_FORMAT", "'ASCII'", ""));
  out.push(`$ ${model.name} — written by Helios Tire Lab`);
  if (opts.note) for (const l of opts.note.split(/\r?\n/)) out.push(`$ ${l}`);
  out.push("$" + "-".repeat(70) + "units");
  out.push("[UNITS]");
  for (const [k, v] of [["LENGTH", "meter"], ["FORCE", "newton"], ["ANGLE", "radians"], ["MASS", "kg"], ["TIME", "second"]]) {
    out.push(line(k, `'${v}'`, ""));
  }

  const bySection = new Map<string, string[]>();
  const push = (sec: string, l: string) => {
    const arr = bySection.get(sec) ?? [];
    arr.push(l);
    bySection.set(sec, arr);
  };
  push("MODEL", line("FITTYP", String(VARIANT_FITTYP[variant]), "Magic Formula version number"));
  const fmt = variant === "mf52" ? "PAC2002" : variant === "mf61" ? "MF_61" : "MF_62";
  // An imported file's own format name is kept unless it names another variant than this model now is.
  const named = model.strings.PROPERTY_FILE_FORMAT;
  push("MODEL", line("PROPERTY_FILE_FORMAT", `'${named && [null, variant].includes(variantFromFormat(named)) ? named : fmt}'`, ""));
  for (const [k, v] of Object.entries(model.strings)) {
    if (k.includes(".") || k === "PROPERTY_FILE_FORMAT") continue;
    push("MODEL", line(k, `'${v}'`, ""));
  }

  const written = new Set<string>();
  const used = resolve(model).c;
  for (const info of COEFFS) {
    const v = model.coeffs[info.name];
    if (onlyUsed && !usedBy(info, variant)) continue;
    if (v === undefined) {
      // Other programs read a missing entry as 0, so write any default the model is evaluated with here.
      if (usedBy(info, variant) && keepsDefault(info.name) && used[info.name] !== 0 && !INFORMATIONAL.has(info.name)) push(info.section, line(info.name, fmtNum(used[info.name]), "not set in the model: Tire Lab's default"));
      continue;
    }
    push(info.section, line(info.name, fmtNum(v), info.desc.split(".")[0] ?? ""));
    written.add(info.name);
  }
  // Coefficients the registry doesn't know (kept from an imported file).
  for (const [k, v] of Object.entries(model.coeffs)) {
    if (written.has(k) || COEFF_BY_NAME.has(k)) continue;
    push(model.sections?.[k] || "MODEL", line(k, fmtNum(v), "carried over from the imported file"));
  }

  const extraSections = [...bySection.keys()].filter((s) => !SECTION_ORDER.includes(s));
  for (const sec of [...SECTION_ORDER, ...extraSections]) {
    const lines = bySection.get(sec);
    if (!lines?.length) continue;
    out.push("$" + "-".repeat(70));
    out.push(`[${sec}]`);
    out.push(...lines);
  }
  return out.join("\n") + "\n";
}
