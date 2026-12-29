// CSV writer: the inverse of `readDelimited` for round trips. Header cells are
// "name [unit]" (just "name" when the unit is empty); values are written with
// `String(v)` so they read back exactly. NaN is an empty cell.

import type { RawTable } from "./dataset";

/** Header cells can't hold the delimiter, a newline or the unit brackets' partner. */
const cell = (s: string): string => s.replace(/[,\r\n]+/g, " ").trim();

export function writeCsv(raw: RawTable): string {
  const cols = raw.columns;
  const lines = [cols.map((c) => (c.unit.trim() ? `${cell(c.name)} [${cell(c.unit)}]` : cell(c.name))).join(",")];
  const n = cols.reduce((m, c) => Math.max(m, c.data.length), 0);
  for (let i = 0; i < n; i++) {
    let row = "";
    for (let c = 0; c < cols.length; c++) {
      const v = cols[c].data[i];
      row += (c ? "," : "") + (v === undefined || Number.isNaN(v) ? "" : Object.is(v, -0) ? "-0" : String(v));
    }
    lines.push(row);
  }
  return lines.join("\n") + "\n";
}
