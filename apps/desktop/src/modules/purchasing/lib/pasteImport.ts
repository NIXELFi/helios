import { useMemo, useState } from "react";
import { parseCents } from "./money";
import { looksLikeHeader, mapHeaders, toRows, type NewRow, type PasteField } from "./paste";

/** What on a row will not come in as written, in words. Pure. */
export function rowProblems(values: readonly string[], mapping: readonly (PasteField | null)[], row: NewRow | undefined): string[] {
  const out: string[] = [];
  const raw = (f: PasteField) => { const k = mapping.indexOf(f); return k >= 0 ? (values[k] ?? "").trim() : ""; };
  if (!row) return ["No name, left out"];
  const q = raw("quantity");
  if (q && row.quantity === undefined) out.push(`Quantity ${q} left out`);
  for (const [f, k, what] of [["unit_price", "unit_price_cents", "Price"], ["tax_shipping", "tax_shipping_cents", "Tax"], ["total", "total_estimate_cents", "Total"]] as const) {
    const v = raw(f);
    if (v && (parseCents(v) === null || row[k] === undefined)) out.push(`${what} ${v} left out`);
  }
  const d = raw("needed_by");
  if (d && !row.needed_by) out.push(`Date ${d} not read`);
  const p = raw("priority");
  if (p && !row.priority) out.push(`Priority ${p} not read`);
  const s = raw("status");
  if (s && !row.status) out.push(`Status ${s} not read`);
  return out;
}

/**
 * Rows pasted or read from a CSV, on their way to becoming parts: which column
 * is which, what is skipped, and what will be added.
 */
export function usePasteImport({ matrix, startFields, existingTitles, canSetStatus = false }: {
  matrix: string[][]; startFields: (PasteField | null)[]; existingTitles?: Set<string>; canSetStatus?: boolean;
}) {
  const width = Math.max(...matrix.map((r) => r.length));
  const detectedHeader = looksLikeHeader(matrix[0] ?? []);
  const [header, setHeader] = useState(detectedHeader);
  const [mapping, setMapping] = useState<(PasteField | null)[]>(() =>
    Array.from({ length: width }, (_, k) => (detectedHeader ? mapHeaders(matrix[0] ?? [])[k] : startFields[k]) ?? null));
  const [vendor, setVendor] = useState("");
  const [ready, setReady] = useState(false);
  const [includeDups, setIncludeDups] = useState(false);

  const body = useMemo(() => (header ? matrix.slice(1) : matrix), [header, matrix]);
  const all = useMemo(() => toRows(body, mapping, vendor), [body, mapping, vendor]);
  const dups = all.filter((r) => existingTitles?.has(r.title.trim().toLowerCase()));
  const blocked = canSetStatus ? [] : all.filter((r) => r.status && r.status !== "PLANNED" && r.status !== "READY");
  const rows = all.filter((r) => (includeDups || !dups.includes(r)) && !blocked.includes(r));
  /** The row each line of the body became (none: it has no name). */
  const lines = useMemo(() => body.map((values) => ({ values, row: toRows([values], mapping, vendor)[0] })), [body, mapping, vendor]);
  return { width, header, setHeader, mapping, setMapping, vendor, setVendor, ready, setReady, includeDups, setIncludeDups, body, all, dups, blocked, rows, lines };
}
