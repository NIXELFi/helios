import Dexie, { type Table } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import type { Analysis, Data, HistoryRow, Issue, Part, Run, Session, Tire, TireMeasurement } from "./model/types";

// Its own database rather than more tables in "helios-setup": Dexie refuses to
// open a database newer than the app, so sharing one would lock older Helios
// builds on this computer out of the team's setups.
class PaddockDB extends Dexie {
  sessions!: Table<Session, string>;
  runs!: Table<Run, string>;
  tires!: Table<Tire, string>;
  measurements!: Table<TireMeasurement, string>;
  parts!: Table<Part, string>;
  issues!: Table<Issue, string>;
  histories!: Table<HistoryRow, string>;
  analyses!: Table<Analysis, string>;
  constructor() {
    super("helios-paddock");
    this.version(1).stores({
      sessions: "id, car, date",
      runs: "id, session_id, fingerprint",
      tires: "id, set_name",
      measurements: "id, tire_id, date",
      parts: "id, car",
      issues: "id, car, date",
    });
    this.version(2).stores({ histories: "id", analyses: "id" });
  }
}
export const db = new PaddockDB();

export const TABLES = ["sessions", "runs", "tires", "measurements", "parts", "issues", "analyses", "histories"] as const;

export const record = () => ({ id: crypto.randomUUID(), created_at: new Date().toISOString() });
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export async function readAll(): Promise<Data> {
  const [sessions, runs, tires, measurements, parts, issues] = await Promise.all([
    db.sessions.toArray(), db.runs.toArray(), db.tires.toArray(), db.measurements.toArray(), db.parts.toArray(), db.issues.toArray(),
  ]);
  return { sessions, runs, tires, measurements, parts, issues };
}
export const useData = () => useLiveQuery(readAll, []);
export const useAnalyses = () => useLiveQuery(() => db.analyses.orderBy("id").toArray().then((v) => v.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.name.localeCompare(b.name))), []);
/** The runs that have a load history. The histories themselves are read one at a time. */
export const useHistoryIds = () => useLiveQuery(() => db.histories.toCollection().primaryKeys(), []);

const FILE_KIND = "helios-paddock";
/** `setup` is what the days' setup sheets need, and is Setup's to read. */
export const exportText = async (setup?: unknown) => JSON.stringify({ kind: FILE_KIND, version: 1, saved_at: new Date().toISOString(), ...(setup ? { setup } : {}), ...(await readAll()), analyses: await db.analyses.toArray(), histories: await db.histories.toArray() }, null, 1);

/** What opening a file did, in records. `kept`: ours differ and the file's are not newer. */
export interface Imported { added: number; updated: number; kept: number; same: number }
type Row = { id: string; created_at?: string; updated_at?: string };
const changedAt = (r: Row) => Date.parse(r.updated_at ?? r.created_at ?? "") || 0;
const flat = (r: Row) => JSON.stringify(Object.entries(r).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Adds a saved file to what is here. Of a record in both, the one changed last stays; when that cannot be told, ours does. */
export async function importText(text: string, setup?: (d: unknown) => Promise<number>): Promise<Imported> {
  const d = JSON.parse(text) as Partial<Record<string, unknown>>;
  if (d.kind !== FILE_KIND) throw new Error("That file was not saved by Paddock.");
  const n: Imported = { added: 0, updated: 0, kept: 0, same: 0 };
  const rowsOf = (t: string) => (Array.isArray(d[t]) ? (d[t] as unknown[]) : []).filter((r): r is Row => typeof (r as Row | null)?.id === "string");
  await db.transaction("rw", TABLES.map((t) => db.table(t)), async () => {
    const taken = new Set<string>(), left = new Map<string, "kept" | "same">();
    for (const t of TABLES) {
      if (t === "histories") continue;
      const rows = rowsOf(t), here = (await db.table(t).bulkGet(rows.map((r) => r.id))) as (Row | undefined)[];
      const put = rows.filter((r, i) => {
        const own = here[i], stays = own && (flat(own) === flat(r) ? "same" : changedAt(own) >= changedAt(r) ? "kept" : null);
        if (stays) { n[stays]++; if (t === "runs") left.set(r.id, stays); return false; }
        if (own) n.updated++; else n.added++;
        return true;
      });
      await db.table(t).bulkPut(put);
      if (t === "runs") for (const r of put) taken.add(r.id);
    }
    // A run's driving has no date of its own: it comes with its run, or where there is none.
    const have = new Set(await db.histories.toCollection().primaryKeys());
    const put = rowsOf("histories").filter((r) => taken.has(r.id) || !have.has(r.id));
    await db.table("histories").bulkPut(put);
    for (const r of put) { const was = left.get(r.id); if (was) { n[was]--; n.updated++; } }
  });
  if (setup && d.setup && typeof d.setup === "object") n.added += await setup(d.setup);
  return n;
}
