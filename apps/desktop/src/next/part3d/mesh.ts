/**
 * The `HM3D` buffer (crates/sw-mesh/src/pack.rs) on this side. Parsing checks
 * every offset, so a damaged buffer is refused here and never reaches WebGL.
 */

export type MeshStatus = "ok" | "partial" | "empty" | "nostream" | "notsolidworks" | "toolarge";

export interface MeshTable {
  vertexOffset: number;
  vertexCount: number;
  indexOffset: number;
  /** Indices of solid triangles; the see through ones follow. */
  opaque: number;
  clear: number;
  lineOffset: number;
  sharp: number;
  tangent: number;
  /** Bytes per index, 2 or 4. */
  wide: 2 | 4;
  instanceOffset: number;
  instances: number;
  min: [number, number, number];
  size: [number, number, number];
}

export interface PartModel {
  kind: "part" | "assembly";
  status: MeshStatus;
  detail: "fast" | "fine";
  /** Every triangle of the file, nothing simplified. */
  exact: boolean;
  /** A finer buffer exists: ask with `detail: "fine"`. */
  hasFine: boolean;
  triangles: number;
  sourceTriangles: number;
  /** Placed parts. */
  parts: number;
  /** Parts left out because they were too small to keep. */
  dropped: number;
  /** Largest simplification error, metres. */
  error: number;
  /** 3x3, rows x y z, columns screen right, up, toward the viewer. */
  view: number[];
  viewFrom: "saved" | "picture" | "default";
  bbox: [number, number, number, number, number, number];
  /** The box to frame: `bbox` without a few parts parked far away. */
  focus: [number, number, number, number, number, number];
  /** Visible parts this file has no triangles for. */
  missing: number;
  missingNames: string[];
  missingFaces: number;
  hidden: number;
  suppressed: number;
  truncated: boolean;
  meshes: MeshTable[];
  body: Uint8Array;
  /** Total size, for cache accounting. */
  bytes: number;
}

export const VERTEX = 16;
export const INSTANCE = 48;
const SHA = /^[0-9a-f]{64}$/;

const int = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new Error("mesh: bad number");
  return v;
};
const floats = (v: unknown, n: number): number[] => {
  if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error("mesh: bad vector");
  return v as number[];
};

/** A reply of `part_mesh`: 64 characters of sha256, then the buffer. */
export function parseReply(data: ArrayBuffer | Uint8Array | null | undefined): { sha256: string | null; model: PartModel } | null {
  if (!data) return null;
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (b.byteLength < 64 + 16) return null;
  let sha = "";
  for (let i = 0; i < 64; i++) sha += String.fromCharCode(b[i]!);
  const known = SHA.test(sha) && !/^0+$/.test(sha);
  return { sha256: known ? sha : null, model: parseModel(b.subarray(64)) };
}

export function parseModel(b: Uint8Array): PartModel {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.byteLength < 16 || dv.getUint32(0, true) !== 0x44334d48) throw new Error("mesh: not a mesh");
  if (dv.getUint32(4, true) !== 1) throw new Error("mesh: unknown version");
  const n = dv.getUint32(8, true);
  if (16 + n > b.byteLength) throw new Error("mesh: cut short");
  const h = JSON.parse(new TextDecoder().decode(b.subarray(16, 16 + n))) as Record<string, unknown>;
  const body = b.subarray(16 + n);
  const inside = (o: number, len: number, align: number) => {
    if (o % align || o + len > body.byteLength) throw new Error("mesh: offset outside");
  };
  const list = Array.isArray(h.meshes) ? (h.meshes as unknown[][]) : [];
  const meshes = list.map((t): MeshTable => {
    const wide = int(t[8]);
    if (wide !== 2 && wide !== 4) throw new Error("mesh: bad index size");
    const m: MeshTable = {
      vertexOffset: int(t[0]), vertexCount: int(t[1]), indexOffset: int(t[2]), opaque: int(t[3]), clear: int(t[4]), lineOffset: int(t[5]),
      sharp: int(t[6]), tangent: int(t[7]), wide, instanceOffset: int(t[9]), instances: int(t[10]),
      min: floats(t[11], 3) as MeshTable["min"], size: floats(t[12], 3) as MeshTable["size"],
    };
    inside(m.vertexOffset, m.vertexCount * VERTEX, 4);
    inside(m.indexOffset, (m.opaque + m.clear) * wide, wide);
    inside(m.lineOffset, (m.sharp + m.tangent) * wide, wide);
    inside(m.instanceOffset, m.instances * INSTANCE, 4);
    return m;
  });
  const names = Array.isArray(h.missingNames) ? h.missingNames.filter((x): x is string => typeof x === "string") : [];
  return {
    kind: h.kind === "assembly" ? "assembly" : "part",
    status: h.status as MeshStatus,
    detail: h.detail === "fine" ? "fine" : "fast",
    exact: !!h.exact, hasFine: !!h.hasFine, triangles: int(h.triangles), sourceTriangles: int(h.sourceTriangles), parts: int(h.parts), dropped: int(h.dropped),
    error: Number(h.error) || 0,
    view: floats(h.view, 9),
    viewFrom: h.viewFrom as PartModel["viewFrom"],
    bbox: floats(h.bbox, 6) as PartModel["bbox"],
    focus: floats(h.focus ?? h.bbox, 6) as PartModel["focus"],
    missing: int(h.missing), missingNames: names, missingFaces: int(h.missingFaces), hidden: int(h.hidden), suppressed: int(h.suppressed), truncated: !!h.truncated,
    meshes, body, bytes: b.byteLength,
  };
}

/** Something to draw. */
export const hasShape = (m: PartModel): boolean => m.meshes.length > 0 && m.triangles > 0;

/**
 * What to say under the title, in facts. Null when there is nothing to add.
 * `null` model means no answer yet.
 */
export function meshNote(m: PartModel | null, status?: string): string | null {
  if (status === "nostream" || m?.status === "nostream") return "Saved without a 3D preview. Open and save it in SolidWorks to add one.";
  if (!m) return null;
  if (m.status === "empty") return "Sketches only, nothing to show.";
  if (m.status === "toolarge") return "Too large to show in 3D.";
  const bits: string[] = [];
  if (m.missing) bits.push(`${m.missing} ${m.missing === 1 ? "part" : "parts"} not shown`);
  if (m.dropped) bits.push(`${m.dropped} tiny parts left out`);
  if (m.truncated) bits.push("cut short, too large");
  return bits.length ? `${bits.join(", ")}.` : null;
}
