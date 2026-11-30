/* The top of a log file: which units its columns are in, and what its preamble
 * says about the run.
 *
 * The loader names a matched column after the registry and gives it the
 * registry's unit whatever the file said (a `Ground Speed` in km/h arrives as
 * 36 "m/s"). It also strips the preamble. Both are in the first lines of the
 * file, so they are read here, and only there. */

import { readFile, stat } from "@tauri-apps/plugin-fs";

export interface FileHead {
  kind: "motec" | "link" | "plain";
  /** Column header to the unit the file gives it. Empty when it gives none. */
  units: Map<string, string>;
  /** Preamble facts by their own label, such as `Venue`. */
  facts: Record<string, string>;
}

/** Enough for any preamble plus a 400 column header and units row. */
const HEAD_BYTES = 256 * 1024;
/** Beyond this, reading the file a second time costs too much; the units stay unknown. */
export const MAX_REREAD_BYTES = 96 * 1024 * 1024;

export function splitRow(line: string, delim: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { out.push(cell.trim()); cell = ""; } else cell += ch;
  }
  out.push(cell.trim());
  return out;
}

/** Same rule as the loader: the first line with a separator that is not a lone comma. */
function delimiterOf(lines: readonly string[]): string {
  for (const l of lines.slice(0, 16)) {
    if (!l.trim()) continue;
    // Not inside quotes: a Link title has a time written 13;33;03.
    const count = (d: string) => splitRow(l, d).length - 1;
    for (const d of [";", "\t"]) if (count(d) >= 1 && count(d) >= count(",")) return d;
    if (count(",") >= 2) return ",";
  }
  return ",";
}

const isNumber = (s: string | undefined) => s !== undefined && s !== "" && Number.isFinite(Number(s));

/** Header names made unique the way the loader does it: `X`, `X_1`, `X_2`. */
function uniqueNames(cells: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return cells.map((c) => {
    const n = seen.get(c) ?? 0;
    seen.set(c, n + 1);
    return n === 0 ? c : `${c}_${n}`;
  });
}

export function parseFileHead(text: string): FileHead {
  const lines = text.replace(/^\ufeff/, "").split(/\r?\n/);
  const delim = delimiterOf(lines);
  const first = splitRow(lines[0] ?? "", delim);
  const facts: Record<string, string> = {};
  let header = 0;
  let kind: FileHead["kind"] = "plain";
  if (first[0] === "Format" && /motec/i.test(lines[0] ?? "")) {
    kind = "motec";
    header = lines.findIndex((l) => splitRow(l, delim)[0] === "Time");
    if (header < 0) return { kind, units: new Map(), facts };
    for (const l of lines.slice(0, header)) {
      // Pairs across the row: "Log Date","21/11/2026",,"Venue","North Lot"
      const c = splitRow(l, delim);
      for (let i = 0; i + 1 < c.length; i++) {
        const k = c[i]!;
        const v = c[i + 1]!;
        if (k && v && /^[A-Za-z][A-Za-z ]{2,30}$/.test(k) && !(k in facts)) { facts[k] = v; i++; }
      }
    }
  } else if (first[0] === "Name" && /ECU/.test(lines[0] ?? "")) {
    kind = "link";
    header = 1;
    const m = /(\d{4}-\d{2}-\d{2})[ T](\d{2})[;:](\d{2})[;:](\d{2})/.exec(first[1] ?? "");
    if (m) { facts["Log Date"] = m[1]!; facts["Log Time"] = `${m[2]}:${m[3]}:${m[4]}`; }
    if (first[1]) facts.Name = first[1];
  }
  const names = uniqueNames(splitRow(lines[header] ?? "", delim));
  const units = new Map<string, string>();
  for (const l of lines.slice(header + 1, header + 12)) {
    if (!l.trim()) continue;
    const row = splitRow(l, delim);
    if (isNumber(row[0])) break;
    row.forEach((u, i) => {
      const n = names[i];
      if (n && u && !units.has(n)) units.set(n, u);
    });
    break;
  }
  return { kind, units, facts };
}

/** Null when it could not be read: the file's units are then unknown, and said so. */
export async function readFileHead(path: string): Promise<FileHead | null> {
  try {
    const info = await stat(path);
    if (typeof info?.size === "number" && info.size > MAX_REREAD_BYTES) return null;
    const bytes = await readFile(path);
    if (!bytes || typeof (bytes as Uint8Array).subarray !== "function" || bytes.length === 0) return null;
    return parseFileHead(new TextDecoder("utf-8").decode(bytes.subarray(0, HEAD_BYTES)));
  } catch {
    return null;
  }
}

/** What a run may say about itself, from the preamble only. */
export interface RunFacts {
  date?: Date;
  venue?: string;
  event?: string;
  driver?: string;
  car?: string;
  session?: string;
  comment?: string;
}

export function runFacts(head: FileHead | null): RunFacts {
  if (!head) return {};
  const f = head.facts;
  const pick = (...keys: string[]) => keys.map((k) => f[k]?.trim()).find((v) => v) || undefined;
  return {
    date: readDate(f["Log Date"], f["Log Time"]),
    venue: pick("Venue"),
    event: pick("Event"),
    driver: pick("Driver"),
    car: pick("Vehicle", "Vehicle ID"),
    session: pick("Session"),
    comment: pick("Comment"),
  };
}

function readDate(date: string | undefined, time: string | undefined): Date | undefined {
  if (!date) return undefined;
  const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(time ?? "");
  const at = (y: number, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2200) return undefined;
    return new Date(y, m - 1, d, t ? Number(t[1]) : 0, t ? Number(t[2]) : 0, t?.[3] ? Number(t[3]) : 0);
  };
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (iso) return at(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const sl = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date.trim());
  if (!sl) return undefined;
  const a = Number(sl[1]);
  const b = Number(sl[2]);
  const y = Number(sl[3]);
  // MoTeC writes day first. Only a date that cannot be that is read the other way.
  return b > 12 ? at(y, a, b) : at(y, b, a);
}
