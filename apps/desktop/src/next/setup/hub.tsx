/* One place that reads the setups, works out ride and roll, and writes edits. */
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  SDM26_BASELINE, db, exportText, importText, makeSetup, nextSetupVersion, setupRideRoll, useSetupData,
  type RideRollConfig, type RideRollInputs, type RideRollResult, type Setup, type SetupData, type SimRunLink, type UnitSystem, type Vehicle,
} from "@helios/setup";
import { useModulePlace } from "../shell";
import { errorText, useNote, useStored } from "../kit";
import { openedText } from "../bench/opened";
import type { SetupPlace } from "./place";

type Table = "vehicles" | "setups" | "setup_comments" | "setup_track_notes" | "track_maps" | "rideroll_configs" | "sim_run_links";
export interface Hub extends SetupData {
  place: SetupPlace;
  go: (p: SetupPlace, o?: { replace?: boolean }) => void;
  car: Vehicle | null;
  setCar: (id: string) => void;
  /** This car's setups, oldest version first. */
  mine: Setup[];
  /** The car model the sums start from. */
  config: RideRollConfig | null;
  setConfig: (id: string) => void;
  base: RideRollInputs;
  rr: Map<string, RideRollResult>;
  /** What a setup is compared with: the version before it, or one that is pinned. */
  refOf: (s: Setup) => Setup | null;
  pinned: string;
  setPinned: (id: string) => void;
  units: UnitSystem;
  setUnits: (u: UnitSystem) => void;
  note: ReturnType<typeof useNote>;
  edit: (table: Table, id: string, patch: Record<string, unknown>) => void;
  put: (table: Table, rows: { id: string }[], say?: string) => Promise<void>;
  remove: (what: Partial<Record<Table, string[]>>, say: string) => Promise<void>;
  /** `link`: the simulator run it came from. Undo takes the setup away and puts the run's link back as it was. */
  addSetup: (from?: Setup, patch?: Partial<Setup>, say?: string, link?: { make: (setupId: string) => SimRunLink; was?: SimRunLink }) => Promise<Setup | null>;
  deleteSetup: (s: Setup) => void;
  saveFile: () => Promise<void>;
  openFile: (f: File) => Promise<void>;
  inspector: boolean;
  setInspector: (v: boolean) => void;
}
const Ctx = createContext<Hub | null>(null);
export const useHub = (): Hub => useContext(Ctx)!;
export const nameOf = (s: Setup): string => s.label || `Version ${s.version}`;

export function HubProvider({ children, loading }: { children: ReactNode; loading: ReactNode }) {
  const data = useSetupData();
  const [place, go] = useModulePlace<SetupPlace>("setup", { at: "sheet" });
  const [carId, setCar] = useStored("helios.next.setup.car", "");
  const [configId, setConfig] = useStored("helios.next.setup.model", "");
  const [pinned, setPinned] = useStored("helios.next.setup.pinned", "");
  const [units, setUnits] = useStored<UnitSystem>("helios.next.setup.units", "imperial");
  const [inspector, setInspector] = useStored("helios.next.setup.inspector", true);
  const note = useNote();
  const { show } = note;

  // Opening a setup of another car by its link shows that car.
  const asked = place.at === "setup" ? data?.setups.find((s) => s.id === place.id)?.vehicle_id : undefined;
  const car = data?.vehicles.find((v) => v.id === asked) ?? data?.vehicles.find((v) => v.id === carId) ?? data?.vehicles[0] ?? null;
  const mine = useMemo(() => (data?.setups ?? []).filter((s) => s.vehicle_id === car?.id).sort((a, b) => a.version - b.version || a.created_at.localeCompare(b.created_at)), [data, car?.id]);
  const config = data?.configs.find((c) => c.id === configId && c.vehicle_id === car?.id) ?? data?.configs.find((c) => c.vehicle_id === car?.id) ?? null;
  const base = useMemo(() => ({ ...SDM26_BASELINE, ...config?.inputs }), [config]);
  const rr = useMemo(() => new Map(mine.map((s) => [s.id, setupRideRoll(s, base)])), [mine, base]);
  const refOf = useCallback((s: Setup) => {
    const pin = mine.find((x) => x.id === pinned);
    if (pin) return pin.id === s.id ? null : pin;
    return mine[mine.findIndex((x) => x.id === s.id) - 1] ?? null;
  }, [mine, pinned]);

  const failed = useCallback((text: string, e: unknown) => show({ tone: "error", text: `${text} ${errorText(e instanceof Error ? e.message : String(e)) ?? ""}`.trim() }), [show]);
  const now = () => new Date().toISOString();
  const edit = useCallback<Hub["edit"]>((table, id, patch) => { db.table(table).update(id, { ...patch, updated_at: now() }).catch((e) => failed("That was not saved.", e)); }, [failed]);
  const put = useCallback<Hub["put"]>(async (table, rows, say) => {
    try {
      await db.table(table).bulkPut(rows);
      if (say) show({ text: say, action: { label: "Undo", run: () => void db.table(table).bulkDelete(rows.map((r) => r.id)) } });
    } catch (e) { failed("That was not saved.", e); }
  }, [show, failed]);
  const remove = useCallback<Hub["remove"]>(async (what, say) => {
    const names = Object.keys(what).map((t) => db.table(t));
    const kept: [string, unknown[]][] = [];
    try {
      await db.transaction("rw", names, async () => {
        for (const [t, ids] of Object.entries(what)) { kept.push([t, (await db.table(t).bulkGet(ids)).filter(Boolean)]); await db.table(t).bulkDelete(ids); }
      });
      show({ text: say, action: { label: "Undo", run: () => void db.transaction("rw", names, async () => { for (const [t, rows] of kept) await db.table(t).bulkPut(rows); }) } });
    } catch (e) { failed("Nothing was deleted.", e); }
  }, [show, failed]);

  const addSetup = useCallback<Hub["addSetup"]>(async (from, patch, say, link) => {
    if (!car) return null;
    const version = mine.reduce((m, s) => Math.max(m, s.version), 0) + 1;
    const s: Setup = { ...(from ? nextSetupVersion(from) : makeSetup(car.id)), version, ready: false, label: "", ...(from ? { notes: "" } : {}), ...patch };
    const text = say ?? (from ? `Version ${version} added, copied from ${nameOf(from)}.` : `Version ${version} added.`);
    if (!link) { await put("setups", [s], text); return s; }
    const l = link.make(s.id), tables = [db.setups, db.sim_run_links];
    try {
      await db.transaction("rw", tables, async () => { await db.setups.put(s); await db.sim_run_links.put(l); });
    } catch (e) { failed("That was not saved.", e); return null; }
    show({ text, action: { label: "Undo", run: () => void db.transaction("rw", tables, async () => { await db.setups.delete(s.id); await (link.was ? db.sim_run_links.put(link.was) : db.sim_run_links.delete(l.id)); }) } });
    return s;
  }, [car, mine, put, show, failed]);
  const deleteSetup = useCallback((s: Setup) => {
    const of = (rows: { id: string; setup_id: string }[]) => rows.filter((r) => r.setup_id === s.id).map((r) => r.id);
    void remove({ setups: [s.id], setup_comments: of(data!.comments), setup_track_notes: of(data!.notes), sim_run_links: of(data!.links) }, `${nameOf(s)} deleted, with its driver feedback.`);
    if (place.at === "setup" && place.id === s.id) go({ at: "sheet" }, { replace: true });
  }, [data, remove, place, go]);

  const saveFile = useCallback(async () => {
    try {
      const text = await exportText();
      const path = await saveDialog({ defaultPath: "setups.json", filters: [{ name: "Setup file", extensions: ["json"] }] });
      if (!path) return;
      await writeTextFile(path, text);
      show({ text: "Saved." });
    } catch (e) { failed("The file was not saved.", e); }
  }, [show, failed]);
  const openFile = useCallback(async (f: File) => {
    try { show({ text: openedText(await importText(await f.text())) }); } catch (e) { failed("That file was not opened.", e); }
  }, [show, failed]);

  const value = useMemo(() => data && { ...data, place, go, car, setCar, mine, config, setConfig, base, rr, refOf, pinned: mine.some((s) => s.id === pinned) ? pinned : "", setPinned, units, setUnits, note, edit, put, remove, addSetup, deleteSetup, saveFile, openFile, inspector, setInspector } satisfies Hub,
    [data, place, go, car, setCar, mine, config, setConfig, base, rr, refOf, pinned, setPinned, units, setUnits, note, edit, put, remove, addSetup, deleteSetup, saveFile, openFile, inspector, setInspector]);
  return value ? <Ctx.Provider value={value}>{children}</Ctx.Provider> : <>{loading}</>;
}
