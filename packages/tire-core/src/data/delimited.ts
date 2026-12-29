// Delimited text reader: FSAE TTC (Calspan) ASCII run files and generic
// CSV / TSV / whitespace tables.
//
// TTC .dat layout: a free-text description line, a row of channel names, a row
// of units, then tab-separated numbers. Generic files may have any number of
// preamble lines, an optional units row, and units embedded in headers
// ("SA (deg)"). The reader finds the header as the first row of mostly
// non-numeric tokens whose following rows are numeric.

import type { RawTable } from "./dataset";

export type Delimiter = "\t" | "," | ";" | "ws";

function detectDelimiter(lines: string[]): Delimiter {
  const sample = lines.slice(0, 40);
  const count = (d: string) => sample.reduce((s, l) => s + (l.split(d).length - 1), 0);
  const tabs = count("\t");
  const commas = count(",");
  const semis = count(";");
  if (tabs >= commas && tabs >= semis && tabs > 0) return "\t";
  if (commas >= semis && commas > 0) return ",";
  if (semis > 0) return ";";
  return "ws";
}

function split(line: string, d: Delimiter): string[] {
  const parts = d === "ws" ? line.trim().split(/\s+/) : line.split(d);
  return parts.map((p) => p.trim().replace(/^"(.*)"$/, "$1"));
}

const isNum = (s: string): boolean => s !== "" && Number.isFinite(Number(s));

/** Share of the filled-in cells that are numbers; blank cells say nothing either way. */
function numericFraction(tokens: string[]): number {
  const filled = tokens.filter((t) => t !== "");
  return filled.length ? filled.filter(isNum).length / filled.length : 0;
}

/** A row of data for a header of `width` cells: at least half filled in, nearly all of it numbers. */
const isDataRow = (t: string[], width: number): boolean => t.length >= width - 1 && t.filter((x) => x !== "").length >= t.length / 2 && numericFraction(t) >= 0.8;

export interface DelimitedOptions {
  delimiter?: Delimiter;
  /** Force the header row index (0-based); auto when omitted. */
  headerRow?: number;
  /** The text is exactly what `writeCsv` wrote: names on the first line, a row on every other one, nothing to guess. */
  exact?: boolean;
}

export function readDelimited(text: string, source = "data", opts: DelimitedOptions = {}): RawTable {
  const warnings: string[] = [];
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  // In an exact file an empty line is a row (of one blank column); only the last line break ends the file.
  if (opts.exact) {
    if (lines[lines.length - 1] === "") lines.pop();
  } else while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length < (opts.exact ? 1 : 2)) throw new Error("The file has fewer than two lines — nothing to read.");
  const d = opts.exact ? "," : (opts.delimiter ?? detectDelimiter(lines));

  // Header: first line with ≥ 2 tokens, < 50 % numeric, followed (within two
  // lines — a units row may sit between) by a ≥ 80 % numeric row of the same
  // width.
  let header = opts.exact ? 0 : (opts.headerRow ?? -1);
  if (header < 0) {
    for (let i = 0; i < Math.min(lines.length - 1, 60); i++) {
      const t = split(lines[i], d);
      if (t.length < 2 || numericFraction(t) >= 0.5) continue;
      const next1 = split(lines[i + 1] ?? "", d);
      const next2 = split(lines[i + 2] ?? "", d);
      if (isDataRow(next1, t.length) || isDataRow(next2, t.length)) {
        header = i;
        break;
      }
    }
  }
  if (header < 0) throw new Error("Could not find a header row followed by numeric data.");

  let names = split(lines[header], d).map((n, i) => n || `col${i + 1}`);
  let dataStart = header + 1;
  let units: string[] = names.map(() => "");
  const maybeUnits = split(lines[dataStart] ?? "", d);
  if (!opts.exact && numericFraction(maybeUnits) < 0.5) {
    units = names.map((_, i) => maybeUnits[i] ?? "");
    dataStart++;
  } else {
    // No units row: take "name [unit]" headers (what `writeCsv` writes) apart.
    // Square brackets only; "SA (deg)" style headers stay whole, as before.
    const br = names.map((n) => /^(.*\S)\s*\[([^\]]*)\]$/.exec(n));
    if (br.some(Boolean)) {
      units = br.map((m) => (m ? m[2].trim() : ""));
      names = names.map((n, i) => br[i]?.[1].trim() || n);
    }
  }
  const description = lines.slice(0, header).join("\n").trim();

  // De-duplicate names.
  const seen = new Map<string, number>();
  const uniq = names.map((n) => {
    const k = seen.get(n) ?? 0;
    seen.set(n, k + 1);
    return k === 0 ? n : `${n}_${k + 1}`;
  });

  const rows = lines.length - dataStart;
  const cols = uniq.map(() => new Float64Array(rows));
  let bad = 0;
  let r = 0;
  for (let i = dataStart; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() && !opts.exact) continue;
    const t = split(line, d);
    let rowBad = false;
    for (let c = 0; c < cols.length; c++) {
      const v = Number(t[c]);
      cols[c][r] = t[c] === undefined || t[c] === "" ? NaN : v;
      if (!Number.isFinite(cols[c][r])) rowBad = true;
    }
    if (rowBad) bad++;
    r++;
  }
  if (bad > 0) warnings.push(`${bad} row(s) had missing or non-numeric values (kept as NaN).`);
  return {
    source,
    description,
    columns: uniq.map((name, c) => ({ name, unit: units[c] ?? "", data: cols[c].subarray(0, r) })),
    warnings,
  };
}
