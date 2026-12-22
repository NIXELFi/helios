import { useLiveQuery } from "dexie-react-hooks";
import Dexie, { type Table } from "dexie";
import type {
  Vehicle, Setup, SetupComment, SetupTrackNote, TestEvent, Run, Results, DriverFeedback, TrackMap,
  RideRollConfig, SimRunLink,
} from "../model/types";

// Local-first IndexedDB store. Each table is shaped 1:1 to a future Supabase
// table; to add an entity, add its Table here, list it in stores() with its
// indexed fields, and append its name to TABLE_NAMES (backup picks it up
// automatically). The DB name is module-scoped so it never collides with
// anything else Helios persists.
export class SetupDB extends Dexie {
  vehicles!: Table<Vehicle, string>;
  setups!: Table<Setup, string>;
  setup_comments!: Table<SetupComment, string>;
  setup_track_notes!: Table<SetupTrackNote, string>;
  test_events!: Table<TestEvent, string>;
  runs!: Table<Run, string>;
  results!: Table<Results, string>;
  driver_feedback!: Table<DriverFeedback, string>;
  track_maps!: Table<TrackMap, string>;
  rideroll_configs!: Table<RideRollConfig, string>;
  sim_run_links!: Table<SimRunLink, string>;

  constructor() {
    super("helios-setup");
    this.version(1).stores({
      vehicles: "id, name, year",
      setups: "id, vehicle_id, version",
      test_events: "id, vehicle_id, date",
      runs: "id, event_id, setup_id",
      results: "id, run_id",
      driver_feedback: "id, run_id",
    });
    // v2: SDM26-shaped setups (per-corner blocks), setup-level driver comments
    // and track maps. The old phase-2 sample setups don't have the `corners`
    // domain — if every setup is old-shape it's all seed data, so wipe the
    // setup-linked tables and let seedIfEmpty lay down fresh SDM-26 samples.
    // Mixed/new-shape data is left untouched.
    this.version(2)
      .stores({
        vehicles: "id, name, year",
        setups: "id, vehicle_id, version",
        setup_comments: "id, setup_id",
        test_events: "id, vehicle_id, date",
        runs: "id, event_id, setup_id",
        results: "id, run_id",
        driver_feedback: "id, run_id",
        track_maps: "id, name, course_type",
      })
      .upgrade(async (tx) => {
        const setups = await tx.table("setups").toArray();
        const allOldShape = setups.length > 0 && setups.every((s) => !("corners" in s));
        if (allOldShape) {
          await Promise.all([
            tx.table("setups").clear(),
            tx.table("test_events").clear(),
            tx.table("runs").clear(),
            tx.table("results").clear(),
            tx.table("driver_feedback").clear(),
          ]);
        }
      });
    // v3: track maps remade as block-based courses (gates / slaloms / boxes
    // with a generated racing line) — the v2 point-path maps don't translate,
    // so clear them; seedIfEmpty lays down the traced 2026 course. Setups
    // gain track_map_id (filled by the seeder when empty).
    this.version(3).upgrade(async (tx) => {
      await tx.table("track_maps").clear();
    });
    // v4: setups gain `ready` (Setup Status) + `dry` (Setup Type). Backfill
    // existing rows non-destructively — default not-ready, dry. ARB also moved
    // to per-corner; old chassis arb fields are simply ignored.
    this.version(4).upgrade(async (tx) => {
      await tx.table("setups").toCollection().modify((s: Record<string, unknown>) => {
        if (typeof s.ready !== "boolean") s.ready = false;
        if (typeof s.dry !== "boolean") s.dry = true;
      });
    });
    // v5: floating per-setup driver notes pinned to track-map coordinates.
    this.version(5).stores({
      setup_track_notes: "id, setup_id",
    });
    // v6: per-vehicle Ride/Roll configurations (the editable base the Setup
    // Sheet's calculated rows overlay; created/edited in the Ride/Roll
    // Calculator). seedIfEmpty lays down a default once the table is empty.
    this.version(6).stores({
      rideroll_configs: "id, vehicle_id, name",
    });
    // v7: driver-in-loop sim runs linked to setups (Sim Runs tab). Additive.
    this.version(7).stores({
      sim_run_links: "id, setup_id, run_id",
    });
  }
}

export const db = new SetupDB();

export const TABLE_NAMES = [
  "vehicles",
  "setups",
  "setup_comments",
  "setup_track_notes",
  "test_events",
  "runs",
  "results",
  "driver_feedback",
  "track_maps",
  "rideroll_configs",
  "sim_run_links",
] as const;

/** Every setup, newest version first. Empty while it is read. */
const NONE: Setup[] = [];
export const useSetupList = (): Setup[] => useLiveQuery(() => db.setups.toArray().then((s) => s.sort((a, b) => b.version - a.version || a.label.localeCompare(b.label))), []) ?? NONE;

const NO_CARS: RideRollConfig[] = [];
/** Every car model, by name. */
export const useCarModels = (): RideRollConfig[] => useLiveQuery(() => db.rideroll_configs.orderBy("name").toArray(), []) ?? NO_CARS;

/** The setup sheets some test days ran on, with their car and its models: enough to work out their loads elsewhere. */
export interface SheetBundle { vehicles: Vehicle[]; setups: Setup[]; configs: RideRollConfig[]; /** The model the corner loads were worked out with. */ car_model?: string }
export async function bundleOf(ids: readonly string[]): Promise<SheetBundle> {
  const setups = (await db.setups.bulkGet([...new Set(ids)])).filter((s): s is Setup => !!s);
  const cars = [...new Set(setups.map((s) => s.vehicle_id))];
  return { setups, vehicles: (await db.vehicles.bulkGet(cars)).filter((v): v is Vehicle => !!v), configs: await db.rideroll_configs.where("vehicle_id").anyOf(cars).toArray() };
}
/** Adds sheets that are not here yet and leaves the ones that are alone. A car with the same name is the same car. */
export async function addBundle(b: Partial<SheetBundle>): Promise<number> {
  const ok = <T extends { id: string }>(v: T[] | undefined) => (Array.isArray(v) ? v.filter((x) => typeof x?.id === "string") : []);
  let n = 0;
  await db.transaction("rw", [db.vehicles, db.setups, db.rideroll_configs], async () => {
    const here = await db.vehicles.toArray(), as = new Map<string, string>();
    for (const v of ok(b.vehicles)) {
      const same = here.find((x) => x.id === v.id) ?? here.find((x) => x.name.trim().toLowerCase() === v.name.trim().toLowerCase());
      as.set(v.id, same?.id ?? v.id);
      if (!same) { await db.vehicles.add(v); n++; }
    }
    const mine = <T extends { vehicle_id: string }>(r: T): T => ({ ...r, vehicle_id: as.get(r.vehicle_id) ?? r.vehicle_id });
    for (const r of ok(b.setups)) if (!(await db.setups.get(r.id))) { await db.setups.add(mine(r)); n++; }
    for (const r of ok(b.configs)) if (!(await db.rideroll_configs.get(r.id))) { await db.rideroll_configs.add(mine(r)); n++; }
  });
  return n;
}

export interface SetupData { vehicles: Vehicle[]; setups: Setup[]; comments: SetupComment[]; notes: SetupTrackNote[]; maps: TrackMap[]; configs: RideRollConfig[]; links: SimRunLink[] }
/** Everything the Setup screens show, read again whenever any of it changes. */
export const useSetupData = (): SetupData | undefined => useLiveQuery(async () => {
  const [vehicles, setups, comments, notes, maps, configs, links] = await Promise.all([
    db.vehicles.orderBy("name").toArray(), db.setups.toArray(), db.setup_comments.toArray(), db.setup_track_notes.toArray(),
    db.track_maps.orderBy("name").toArray(), db.rideroll_configs.orderBy("name").toArray(), db.sim_run_links.toArray(),
  ]);
  return { vehicles, setups, comments, notes, maps, configs, links };
}, []);

const FILE_KIND = "helios-setup";
export async function exportText(): Promise<string> {
  const out: Record<string, unknown> = { kind: FILE_KIND, version: 1 };
  for (const t of TABLE_NAMES) out[t] = await db.table(t).toArray();
  return JSON.stringify(out);
}
/** What opening a file did, in records. `kept`: ours differ and the file's are not newer. */
export interface Imported { added: number; updated: number; kept: number; same: number }
type Row = { id: string; created_at?: string; updated_at?: string };
const changedAt = (r: Row) => Date.parse(r.updated_at ?? r.created_at ?? "") || 0;
const flat = (r: Row) => JSON.stringify(Object.entries(r).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Adds the records in a saved file. Of a record in both, the one changed last stays; when that cannot be told, ours does. */
export async function importText(text: string): Promise<Imported> {
  const data = JSON.parse(text) as Record<string, unknown>;
  if (data?.kind !== FILE_KIND) throw new Error("That file was not saved by Setup.");
  const rows = TABLE_NAMES.flatMap((t) => (Array.isArray(data[t]) ? [[t, data[t] as Row[]] as const] : []));
  if (!rows.length || rows.some(([, r]) => r.some((x) => typeof x?.id !== "string"))) throw new Error("It is not a Setup file.");
  const n: Imported = { added: 0, updated: 0, kept: 0, same: 0 };
  await db.transaction("rw", TABLE_NAMES.map((t) => db.table(t)), async () => {
    for (const [t, r] of rows) {
      const here = (await db.table(t).bulkGet(r.map((x) => x.id))) as (Row | undefined)[];
      await db.table(t).bulkPut(r.filter((x, i) => {
        const own = here[i];
        if (own && flat(own) === flat(x)) { n.same++; return false; }
        if (own && changedAt(own) >= changedAt(x)) { n.kept++; return false; }
        if (own) n.updated++; else n.added++;
        return true;
      }));
    }
  });
  return n;
}
