import { useMemo, useState } from "react";
import { clearPartsForRestore, importItems, type Item } from "../lib/api";
import { mapHeaders, looksLikeHeader, parseCsv, toRows, type NewRow } from "../lib/paste";
import { guessCar, guessSubteam } from "../lib/airtableFiles";
import { normalizeVendor } from "./importers";
import { restoreLedger, type RestoreResult } from "./api";
import type { FinanceProps } from "./views/shared";

type Export = Record<string, unknown[]> & { source?: string; exported_at?: string };
type Named = { program?: string; subteam?: string };

/** Restoring the standalone ledger's export into an empty Agora: the file, what stops it, the mapping, and the restore. */
export function useRestore({ client, fin, pur, reload, flash }: Pick<FinanceProps, "client" | "fin" | "pur" | "reload" | "flash">) {
  // what stops a restore: anything already in the books or in Abacus
  const blockers = ([
    [pur.items.length, "parts in Abacus"], [fin.txns.length, "ledger lines"], [fin.statements.length, "statements"],
    [fin.balances.length, "weekly balances"], [fin.reimbursements.length, "reimbursements"], [fin.evidence.length, "invoices"],
  ] as [number, string][]).filter(([n]) => n > 0);
  const onlyParts = blockers.length === 1 && pur.items.length > 0;
  async function clearAbacus() {
    try {
      const n = await clearPartsForRestore(client);
      flash(`Deleted ${n} parts. Abacus is empty: check the cars and subteams below and restore.`);
    } catch (e) { flash(e instanceof Error ? e.message : String(e), true); }
    await reload();
  }
  const [file, setFile] = useState<{ name: string; data: Export } | null>(null);
  const [cars, setCars] = useState<{ IC: string; EV: string; Team: string }>({ IC: "", EV: "", Team: "" });
  const [seasonStart, setSeasonStart] = useState("");
  const [map, setMap] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<RestoreResult | null>(null);

  const names = useMemo(() => {
    if (!file) return [];
    const s = new Set<string>();
    for (const k of ["allocations", "line_item_allocations", "budgets", "evidence"]) {
      for (const r of (file.data[k] ?? []) as Named[]) if (r.subteam) s.add(r.subteam);
    }
    return [...s].sort();
  }, [file]);

  async function pick(f: File) {
    setDone(null);
    try {
      const data = JSON.parse(await f.text()) as Export;
      if (data.source !== "sdm-ledger") { flash("That isn't an export from the SDM ledger (helios-export.json).", true); return; }
      setFile({ name: f.name, data });
      setCars({ IC: guessCar("IC", pur.projects) ?? "", EV: guessCar("EV", pur.projects) ?? "", Team: "" });
      // the export's own subteam list knows the old tab names ("Brakess", "Accumulator")
      const aliases = new Map<string, string[]>();
      for (const r of (data.subteams ?? []) as { subteam: string; aliases?: string }[]) {
        aliases.set(r.subteam, [r.subteam, ...String(r.aliases ?? "").split("|").map((a) => a.replace(/^(IC|EV)\s+/, "").trim()).filter(Boolean)]);
      }
      const m: Record<string, string> = {};
      for (const k of ["allocations", "line_item_allocations", "budgets", "evidence"]) {
        for (const r of (data[k] ?? []) as Named[]) {
          if (!r.subteam || m[r.subteam] !== undefined) continue;
          m[r.subteam] = (aliases.get(r.subteam) ?? [r.subteam]).map((n) => guessSubteam(n, pur.subteams)).find(Boolean) ?? "";
        }
      }
      setMap(m);
    } catch (e) { flash(`Couldn't read that file: ${e instanceof Error ? e.message : String(e)}`, true); }
  }

  const count = (k: string) => (file?.data[k] ?? []).length;
  const unmapped = names.filter((n) => !map[n]);
  // whole-team parts and budget lines need a car (every part and budget line has one)
  const needsTeam = !!file && ["budgets", "line_item_allocations"].some((k) => ((file.data[k] ?? []) as Named[]).some((r) => r.program === "Team"));
  const season = ((file?.data.budgets ?? []) as { season?: string }[]).map((b) => b.season ?? "").sort().at(-1) || "this season";

  async function restore() {
    if (!file) return;
    setBusy(true);
    try {
      const r = await restoreLedger(client, file.data, needsTeam ? cars : { IC: cars.IC, EV: cars.EV }, map, seasonStart);
      setDone(r);
      await reload();
      flash("Restored. Check the Overview and the Ledger against the old ledger.");
    } catch (e) { flash(e instanceof Error ? e.message : String(e), true); }
    setBusy(false);
  }

  return {
    blockers, onlyParts, clearAbacus, file, pick, cars, setCars, seasonStart, setSeasonStart, map, setMap, busy, done, names, count, unmapped, needsTeam, season, restore,
    ready: !!file && !!cars.IC && !!cars.EV && cars.IC !== cars.EV && unmapped.length === 0 && !!seasonStart && !(needsTeam && !cars.Team),
  };
}

export interface CsvFile { path: string; rows: NewRow[]; car: string; subteam: string }

/** Airtable CSV exports into the parts list, a whole folder at a time: what each file adds, and the add. */
export function useAirtable({ client, pur, reload, flash }: Pick<FinanceProps, "client" | "pur" | "reload" | "flash">) {
  const [files, setFiles] = useState<CsvFile[]>([]);
  const [busy, setBusy] = useState(false);

  async function pick(list: FileList | null) {
    const out: CsvFile[] = [];
    for (const f of Array.from(list ?? [])) {
      if (!/\.csv$/i.test(f.name)) continue;
      const path = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      const matrix = parseCsv(await f.text());
      if (!matrix.length || !looksLikeHeader(matrix[0]!)) { flash(`${path}: no header row, skipped.`, true); continue; }
      // "DATE NEEDED" lands in its own as-written field (see lib/paste.ts)
      const rows = toRows(matrix.slice(1), mapHeaders(matrix[0]!))
        .map((r) => ({ ...r, vendor: r.vendor ? normalizeVendor(r.vendor, pur.vendors) : undefined, source: `airtable:${path}` }));
      out.push({ path, rows, car: guessCar(path, pur.projects) ?? "", subteam: guessSubteam(path, pur.subteams) ?? "" });
    }
    setFiles(out.sort((a, b) => a.path.localeCompare(b.path)));
  }

  // what's already on each car + subteam tab, by name: those rows are skipped
  const onTab = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const i of pur.items as Item[]) for (const a of i.item_allocations) {
      const k = `${a.project_id}|${a.subteam_id}`;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k)!.add(i.title.trim().toLowerCase());
    }
    return m;
  }, [pur.items]);
  // Parts already in Abacus are skipped, and so are names an earlier file in
  // this upload puts on the same tab ("Aero-Grid view.csv" and its "(1)" copy).
  // Two rows with the same name in one file (a reorder) are both kept.
  const ready = useMemo(() => files.filter((f) => f.car && f.subteam), [files]);
  const plan = useMemo(() => {
    const seen = new Map<string, Set<string>>();
    return ready.map((f) => {
      const k = `${f.car}|${f.subteam}`;
      const there = onTab.get(k);
      const earlier = seen.get(k) ?? new Set<string>();
      const rows = f.rows.filter((r) => { const t = r.title.trim().toLowerCase(); return !there?.has(t) && !earlier.has(t); });
      for (const r of rows) earlier.add(r.title.trim().toLowerCase());
      seen.set(k, earlier);
      return { f, rows };
    });
  }, [ready, onTab]);
  const fresh = (f: CsvFile) => plan.find((p) => p.f === f)?.rows ?? [];
  const toAdd = plan.reduce((s, p) => s + p.rows.length, 0);

  async function run() {
    setBusy(true);
    let added = 0;
    try {
      for (const { f, rows } of plan) {
        if (rows.length) added += await importItems(client, f.car, f.subteam, rows);
      }
      setFiles([]);
      await reload();
      flash(`Added ${added} part${added === 1 ? "" : "s"} from Airtable.`);
    } catch (e) { await reload(); flash(`${added ? `Added ${added}, then: ` : ""}${e instanceof Error ? e.message : String(e)}`, true); }
    setBusy(false);
  }

  return { files, setFiles, busy, pick, ready, plan, fresh, toAdd, run };
}

export const statusCount = (rows: NewRow[]) => {
  const c = new Map<string, number>();
  for (const r of rows) c.set(r.status ?? "PLANNED", (c.get(r.status ?? "PLANNED") ?? 0) + 1);
  return [...c.entries()].map(([s, n]) => `${n} ${s.toLowerCase()}`).join(", ");
};
