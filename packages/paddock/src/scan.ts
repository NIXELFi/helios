import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { db, record } from "./db";
import { noTires, type GpsPath, type RunHistory, type Run, type RunMetrics, type Session } from "./model/types";

export interface ScannedRun {
  session: string; name: string; path: string; format: "ld" | "csv"; fingerprint: string; driverHint: string | null; metrics: RunMetrics; gpsPath?: GpsPath | null; history?: RunHistory | null;
}
export interface ScannedSession { key: string; name: string; year: number | null; month: number | null; day: number | null }
export interface FolderScan {
  root: string; sessions: ScannedSession[]; runs: ScannedRun[]; errors: { path: string; message: string }[]; unconverted: string[];
}

export const canScan = () => isTauri();

const LAST = "helios:paddock:folder";
export async function pickFolder(): Promise<string | null> {
  const at = localStorage.getItem(LAST) ?? undefined;
  const dir = await open({ directory: true, defaultPath: at, title: "Choose a testing folder" });
  if (typeof dir !== "string") return null;
  localStorage.setItem(LAST, dir);
  return dir;
}
export const scanFolder = (path: string, gearboxScale: number) => invoke<FolderScan>("paddock_scan_folder", { path, gearboxScale });

export interface Draft {
  key: string; include: boolean; name: string; date: string;
  /** The folder name gave no year, or no date at all. */
  guessed: boolean;
  runs: ScannedRun[]; folder: string;
  /** The test already here that was read from the same folder. */
  existing: Session | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Without a year, a test is the most recent such day that is not in the future. */
function dateFor(s: ScannedSession, now: Date): { date: string; guessed: boolean } {
  if (s.month == null || s.day == null) return { date: "", guessed: true };
  if (s.year != null) return { date: `${s.year}-${pad(s.month)}-${pad(s.day)}`, guessed: false };
  const y = now.getFullYear();
  const past = new Date(y, s.month - 1, s.day) <= now;
  return { date: `${past ? y : y - 1}-${pad(s.month)}-${pad(s.day)}`, guessed: true };
}
/** "Engine Cooling Test 10_18_26" is "Engine Cooling Test": its date has a field of its own. */
export function tidyName(folder: string): string {
  const t = folder.replace(/[\s_-]*\d{1,2}[._-]\d{1,2}([._-]\d{2,4})?$/, "").replace(/_/g, " ").trim();
  return t.length > 3 ? t : folder;
}
const norm = (p: string) => p.replaceAll("\\", "/").replace(/\/+$/, "");

export function draftsFrom(scan: FolderScan, sessions: Session[], now = new Date()): Draft[] {
  return scan.sessions
    .map((s) => {
      const folder = norm(scan.root) + (s.key ? `/${s.key}` : "");
      const existing = sessions.find((x) => x.folder && x.folder.toLowerCase() === folder.toLowerCase()) ?? null;
      const d = dateFor(s, now);
      return {
        key: s.key, include: true, folder, existing,
        name: existing?.name ?? tidyName(s.name), date: existing?.date ?? d.date, guessed: !existing && d.guessed,
        runs: scan.runs.filter((r) => r.session === s.key),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Reading a folder again refreshes the measurements and adds new runs; what
 *  was typed (driver, tires, left out, distance) stays. */
export async function saveDrafts(drafts: Draft[], car: string): Promise<void> {
  await db.transaction("rw", db.sessions, db.runs, db.histories, async () => {
    for (const d of drafts.filter((x) => x.include)) {
      const session: Session = d.existing ? { ...d.existing, name: d.name, date: d.date } : {
        ...record(), car, name: d.name, date: d.date, location: "", condition: "dry", folder: d.folder, ambient_c: null, track_c: null,
        humidity_pct: null, wind_kmh: null, fuel_used_l: null, setup_id: "", tires: noTires(), notes: "",
      };
      await db.sessions.put(session);
      const have = new Map((await db.runs.where("session_id").equals(session.id).toArray()).map((r) => [r.fingerprint, r]));
      const rows = d.runs.map((r): Run => {
        const old = have.get(r.fingerprint);
        const read = { name: r.name, path: r.path, fingerprint: r.fingerprint, metrics: r.metrics, gps_path: r.gpsPath ?? null };
        if (old) return { ...old, ...read };
        // "35mph" and the like are test conditions, not people.
        const driver = r.driverHint && /^[A-Za-z]/.test(r.driverHint) ? r.driverHint : "";
        return { ...record(), session_id: session.id, driver, excluded: false, distance_override_m: null, tires: null, ...read };
      });
      await db.runs.bulkPut(rows);
      const drove = rows.flatMap((r, i) => { const h = d.runs[i]!.history; return h ? [{ ...h, id: r.id }] : []; });
      await db.histories.bulkPut(drove);
      await db.histories.bulkDelete(rows.map((r) => r.id).filter((id) => !drove.some((h) => h.id === id)));
    }
  });
}
