/* One place that reads the records, does the sums and writes edits. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  DEFAULT_PREFS, booksOf, canScan, db, dist as distText, draftsFrom, exportText, importText, pickFolder, scanFolder, todos, useData,
  type Analysis, type BarLink, type BarsBySetup, type Books, type Draft, type FolderScan, type Prefs, type Todo,
} from "@helios/paddock";
import { barsOf, cornerModel, type CornerModel, type RideRollConfig } from "@helios/setup";
import { addBundle, bundleOf, useCarModels, useSetupList, type SheetBundle } from "@helios/setup/db";
import { useBusy, useModulePlace } from "../shell";
import { errorText, plural, useNote, useStored } from "../kit";
import { openedText } from "../bench/opened";
import type { PaddockPlace } from "./place";

type TableName = "sessions" | "runs" | "tires" | "measurements" | "parts" | "issues" | "analyses";
type RowOf = { sessions: Books["data"]["sessions"][number]; runs: Books["data"]["runs"][number]; tires: Books["data"]["tires"][number]; measurements: Books["data"]["measurements"][number]; parts: Books["data"]["parts"][number]; issues: Books["data"]["issues"][number]; analyses: Analysis };

export interface Hub extends Books {
  todo: Todo[];
  place: PaddockPlace;
  go: (p: PaddockPlace, o?: { replace?: boolean }) => void;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  setCar: (car: string) => void;
  note: ReturnType<typeof useNote>;
  dist: (km: number, digits?: number) => string;
  /** Change some fields of a record. */
  edit: <T extends TableName>(table: T, id: string, patch: Partial<RowOf[T]>) => void;
  /** False when it could not be saved, which it says itself. */
  put: <T extends TableName>(table: T, rows: RowOf[T][], say?: string) => Promise<boolean>;
  /** Takes records away, with an Undo that puts all of them back. */
  remove: (what: Partial<Record<TableName | "histories", string[]>>, say: string) => Promise<void>;
  found: Found | null;
  setFound: (f: Found | null) => void;
  /** Ask for a folder (or read `at` again) and show what is in it. */
  read: (at?: string) => Promise<void>;
  reading: boolean;
  saveFile: () => Promise<void>;
  openFile: (f: File) => Promise<void>;
  /** What each setup sheet does to the corners, by its id. */
  models: ReadonlyMap<string, CornerModel>;
  /** What each setup sheet says of the two roll bars. */
  bars: BarsBySetup;
  carModels: RideRollConfig[];
  carModelOf: (vehicle: string) => RideRollConfig | null;
  inspector: boolean;
  setInspector: (v: boolean) => void;
}
export interface Found { scan: FolderScan; drafts: Draft[] }

const Ctx = createContext<Hub | null>(null);
export const useHub = (): Hub => useContext(Ctx)!;

export function HubProvider({ children, loading }: { children: ReactNode; loading: ReactNode }) {
  const data = useData();
  const [place, go] = useModulePlace<PaddockPlace>("paddock", { at: "season" });
  const [stored, setStored] = useStored<Prefs>("helios.next.paddock.prefs", DEFAULT_PREFS);
  const prefs = useMemo(() => ({ ...DEFAULT_PREFS, ...stored }), [stored]);
  const setPrefs = useCallback((p: Partial<Prefs>) => setStored({ ...prefs, ...p }), [prefs, setStored]);
  const [picked, setCar] = useStored("helios.next.paddock.car", "");
  const [inspector, setInspector] = useStored("helios.next.paddock.inspector", true);
  const [found, setFound] = useState<Found | null>(null);
  const [reading, setReading] = useState(false);
  const note = useNote();
  useBusy("paddock-read", reading ? "A testing folder is being read" : null);

  const setups = useSetupList();
  const carModels = useCarModels();
  // The one Setup itself opens a car with, unless another was picked here.
  const carModelOf = useCallback((vehicle: string) => { const own = carModels.filter((c) => c.vehicle_id === vehicle); return own.find((c) => c.id === prefs.car_model) ?? own.reduce<RideRollConfig | null>((a, b) => (a && a.updated_at >= b.updated_at ? a : b), null); }, [carModels, prefs.car_model]);
  const models = useMemo(() => new Map(setups.map((s): [string, CornerModel] => [s.id, cornerModel(s, carModelOf(s.vehicle_id)?.inputs)])), [setups, carModelOf]);
  const bars = useMemo(() => new Map(setups.map((s) => {
    // A setting nobody wrote down is taken as the stiffest, which loads the links most.
    const b = barsOf(s), m = models.get(s.id)!, most = cornerModel(s, carModelOf(s.vehicle_id)?.inputs, { front: [7, 7], rear: [7, 7] });
    const link = (a: 0 | 1): BarLink | null => (!m.bars[a].on || b[a ? "rear" : "front"].on == null ? null : { n_per_g: most.left.link_n[a], n_per_mm: most.bars[a].n_per_mm, blades: m.bars[a].known ? m.bars[a].blades : null });
    return [s.id, { front: { ...b.front, link: link(0) }, rear: { ...b.rear, link: link(1) } }];
  })), [setups, models, carModelOf]);
  const books = useMemo(() => (data ? booksOf(data, picked, prefs, bars, models) : null), [data, picked, prefs, bars, models]);
  const dist = useCallback((km: number, digits?: number) => distText(km, prefs.unit, digits), [prefs.unit]);
  const todo = useMemo(() => (books ? todos(books, dist) : []), [books, dist]);

  const { show } = note;
  const failed = useCallback((text: string, e: unknown) => show({ tone: "error", text: `${text} ${errorText(e instanceof Error ? e.message : String(e)) ?? ""}`.trim() }), [show]);
  const edit = useCallback<Hub["edit"]>((table, id, patch) => {
    db.table(table).update(id, { ...patch, updated_at: new Date().toISOString() }).catch((e) => failed("That was not saved.", e));
  }, [failed]);
  const put = useCallback<Hub["put"]>(async (table, rows, say) => {
    try {
      await db.table(table).bulkPut(rows);
      if (say) show({ text: say, action: { label: "Undo", run: () => void db.table(table).bulkDelete(rows.map((r) => r.id)) } });
      return true;
    } catch (e) { failed("That was not saved.", e); return false; }
  }, [show, failed]);
  const remove = useCallback<Hub["remove"]>(async (what, say) => {
    const kept: [string, unknown[]][] = [];
    const names = Object.keys(what);
    try {
      await db.transaction("rw", names.map((t) => db.table(t)), async () => {
        for (const [t, ids] of Object.entries(what)) {
          kept.push([t, (await db.table(t).bulkGet(ids)).filter(Boolean)]);
          await db.table(t).bulkDelete(ids);
        }
      });
      show({ text: say, action: { label: "Undo", run: () => void db.transaction("rw", names.map((t) => db.table(t)), async () => { for (const [t, rows] of kept) await db.table(t).bulkPut(rows); }) } });
    } catch (e) { failed("Nothing was deleted.", e); }
  }, [show, failed]);

  const sessions = data?.sessions;
  const read = useCallback(async (at?: string) => {
    if (!canScan()) return show({ tone: "error", text: "Reading a folder needs the Helios desktop app." });
    try {
      const path = at ?? (await pickFolder());
      if (!path) return;
      setReading(true);
      const scan = await scanFolder(path, prefs.gearbox_scale);
      const drafts = draftsFrom(scan, sessions ?? []);
      if (!drafts.length) return show(scan.errors.length ? { tone: "error", text: `No log in that folder could be read. ${scan.errors[0]!.path || "The folder"}: ${scan.errors[0]!.message}` } : { text: "That folder has no .ld or .csv logs in it." });
      setFound({ scan, drafts });
      go({ at: "import" });
    } catch (e) { failed("The folder could not be read.", e); } finally { setReading(false); }
  }, [go, prefs.gearbox_scale, sessions, show, failed]);

  const saveFile = useCallback(async () => {
    try {
      const text = await exportText(await bundleOf((sessions ?? []).map((s) => s.setup_id).filter(Boolean)).then((b) => ({ ...b, car_model: b.vehicles[0] && carModelOf(b.vehicles[0].id)?.id })));
      const path = await saveDialog({ defaultPath: "paddock.json", filters: [{ name: "Paddock file", extensions: ["json"] }] });
      if (!path) return;
      await writeTextFile(path, text);
      show({ text: "Saved." });
    } catch (e) { failed("The file was not saved.", e); }
  }, [sessions, carModelOf, show, failed]);
  const openFile = useCallback(async (f: File) => {
    const sheets = async (d: unknown) => {
      const b = d as Partial<SheetBundle>, n = await addBundle(b);
      if (b.car_model) setPrefs({ car_model: b.car_model });
      return n;
    };
    try { show({ text: openedText(await importText(await f.text(), sheets)) }); } catch (e) { failed("That file was not opened.", e); }
  }, [setPrefs, show, failed]);

  const value = useMemo(() => books && { ...books, todo, place, go, prefs, setPrefs, setCar, note, dist, edit, put, remove, found, setFound, read, reading, saveFile, openFile, models, bars, carModels, carModelOf, inspector, setInspector } satisfies Hub,
    [books, todo, place, go, prefs, setPrefs, setCar, note, dist, edit, put, remove, found, read, reading, saveFile, openFile, models, bars, carModels, carModelOf, inspector, setInspector]);
  return value ? <Ctx.Provider value={value}>{children}</Ctx.Provider> : <>{loading}</>;
}
