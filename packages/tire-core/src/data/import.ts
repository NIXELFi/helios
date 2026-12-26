// One entry point for every file the user can open: .tir → model, .mat →
// MAT v5 table, anything else → delimited text (TTC .dat, CSV, TSV, TXT).

import { parseTir, type TirParseResult } from "../tir/tir";
import type { RawTable } from "./dataset";
import { readDelimited } from "./delimited";
import { matToTable, readMat5 } from "./mat5";

export type Imported = { kind: "tir"; result: TirParseResult } | { kind: "table"; table: RawTable };

export const ACCEPT = ".tir,.dat,.csv,.txt,.tsv,.mat";

export function importFile(name: string, bytes: Uint8Array): Imported {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const stem = name.replace(/\.[^.]+$/, "");
  if (ext === "tir") {
    return { kind: "tir", result: parseTir(new TextDecoder().decode(bytes), stem) };
  }
  if (ext === "mat") {
    return { kind: "table", table: matToTable(readMat5(bytes), name) };
  }
  // Sniff a MAT file with the wrong extension.
  if (bytes.length > 128 && String.fromCharCode(...bytes.subarray(0, 10)) === "MATLAB 5.0") {
    return { kind: "table", table: matToTable(readMat5(bytes), name) };
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (/^\s*\[(MDI_HEADER|UNITS|MODEL)\]/m.test(text.slice(0, 4000))) {
    return { kind: "tir", result: parseTir(text, stem) };
  }
  return { kind: "table", table: readDelimited(text, name) };
}
