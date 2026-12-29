// .tirlab project files: gzipped JSON. Every logged data set column is
// stored as Float32 base64 (the log view shows them all). Version 1 files (Tire
// Lab 0.1: runs + models) are migrated on open.

import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import type { Mapping, RawTable, SignConvention, TireModel, VehicleHint } from "@helios/tire-core";
import { MODEL_COLORS } from "./actions";
import { emptyProject, uid } from "./store";
import type { DatasetItem, TireProject } from "./types";

type StoredColumn = { name: string; unit: string; f32: string };
type StoredDataset = Omit<DatasetItem, "raw"> & { raw: Omit<RawTable, "columns"> & { columns: StoredColumn[] } };
type StoredProject = Omit<TireProject, "datasets"> & { datasets: StoredDataset[] };

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function packColumns(d: DatasetItem, withData: boolean): StoredColumn[] {
  if (!withData) return [];
  return d.raw.columns.map((c) => ({ name: c.name, unit: c.unit, f32: toB64(new Uint8Array(Float32Array.from(c.data).buffer)) }));
}

function unpackColumns(cols: StoredColumn[]): RawTable["columns"] {
  return cols.map((c) => {
    const b = fromB64(c.f32);
    return { name: c.name, unit: c.unit, data: Float64Array.from(new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)) };
  });
}

/** Serialise; `withData = false` keeps everything but the data columns. */
export function encodeProject(p: TireProject, withData = true): Uint8Array {
  const stored: StoredProject = {
    ...p,
    datasets: p.datasets.map((d) => ({ ...d, raw: { ...d.raw, columns: packColumns(d, withData) } })),
  };
  return gzipSync(strToU8(JSON.stringify(stored)), { level: 6 });
}

export function decodeProject(bytes: Uint8Array): TireProject {
  let json: unknown;
  try {
    json = JSON.parse(strFromU8(gunzipSync(bytes)));
  } catch {
    throw new Error("This isn't a Tire Lab project (.tirlab) file.");
  }
  const f = json as { format?: string; version?: number };
  if (f.format !== "tirelab") throw new Error("This isn't a Tire Lab project (.tirlab) file.");
  if (f.version === 1 || f.version === undefined) return migrateV1(json as V1File);
  if (f.version !== 2) throw new Error(`This project was saved by a newer Tire Lab (format ${f.version}).`);
  const s = json as StoredProject;
  const damaged = new Error("This project file is damaged and can't be opened. Try an earlier copy of it.");
  if (!s.meta || [s.datasets, s.collections, s.models, s.fits, s.plots, s.changelog].some((l) => !Array.isArray(l))) throw damaged;
  try {
    return {
      ...s,
      compares: s.compares ?? [],
      // Files saved before renaming a model also renamed its .tir header.
      models: s.models.map((m) => (m.model.name === m.name ? m : { ...m, model: { ...m.model, name: m.name } })),
      datasets: s.datasets.map((d) => ({ ...d, raw: { ...d.raw, columns: unpackColumns(d.raw.columns) } })),
    };
  } catch {
    throw damaged;
  }
}

/** True when some data set lost its columns (autosave without data). */
export function missingData(p: TireProject): boolean {
  return p.datasets.some((d) => d.raw.columns.length === 0);
}

// ── v1 (Tire Lab 0.1) ──────────────────────────────────────────────────────

interface V1File {
  savedAt: string;
  runs: { name: string; description: string; warnings: string[]; mapping: Mapping; convention: SignConvention; columns: StoredColumn[] }[];
  models: { model: TireModel; origin: string }[];
  vehicle: VehicleHint | null;
}

function migrateV1(v1: V1File): TireProject {
  const p = emptyProject("Imported Tire Lab 0.1 project");
  const at = Date.parse(v1.savedAt) || Date.now();
  p.meta.vehicle = v1.vehicle ?? null;
  p.datasets = v1.runs.map((r) => ({
    id: uid("dat"),
    name: r.name.replace(/\.[^.]+$/, ""),
    notes: "",
    created: at,
    modified: at,
    file: r.name,
    raw: { source: r.name, description: r.description, warnings: r.warnings ?? [], columns: unpackColumns(r.columns) },
    mapping: r.mapping,
    convention: r.convention,
    rev: 0,
  }));
  p.models = v1.models.map((m, i) => ({ id: uid("mdl"), name: m.model.name, notes: "", created: at, modified: at, model: m.model, origin: m.origin, color: MODEL_COLORS[i % MODEL_COLORS.length] }));
  p.changelog.push({ id: uid("chg"), at: Date.now(), kind: "import", item: null, summary: `Opened a Tire Lab 0.1 project: ${p.datasets.length} data sets, ${p.models.length} models` });
  return p;
}
