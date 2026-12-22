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

/** Adds a saved file to what is here. A record in both is taken from the file. */
export async function importText(text: string, setup?: (d: unknown) => Promise<number>): Promise<number> {
  const d = JSON.parse(text) as Partial<Record<string, unknown>>;
  if (d.kind !== FILE_KIND) throw new Error("That file was not saved by Paddock.");
  let n = 0;
  await db.transaction("rw", TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      const rows = d[t];
      if (!Array.isArray(rows)) continue;
      const good = rows.filter((r): r is { id: string } => typeof (r as { id?: unknown } | null)?.id === "string");
      await db.table(t).bulkPut(good);
      n += good.length;
    }
  });
  if (setup && d.setup && typeof d.setup === "object") n += await setup(d.setup);
  return n;
}
