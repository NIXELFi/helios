// Synthetic TTC-style test runs generated from a known model — lets reader,
// prep and fitting tests check against ground truth without any real data.

import { zlibSync } from "fflate";
import { mfEval, resolve, type RawTable, type TireModel } from "../src";

const DEG = Math.PI / 180;

export interface GenOptions {
  loadsN?: number[];
  camberDeg?: number[];
  pressuresKpa?: number[];
  speedKph?: number;
  kind?: "cornering" | "drivebrake";
  /** Samples per sweep. */
  sweepN?: number;
  /** Fixed slip angle for drive/brake runs (deg). */
  driveAlphaDeg?: number;
  /** Gaussian-ish noise amplitude as a fraction of |Fz| on forces. */
  noise?: number;
  seed?: number;
  R0?: number;
  Cz?: number;
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** A TTC-format run (SAE convention, TTC SI units) produced by `model`. */
export function genRun(model: TireModel, o: GenOptions = {}): RawTable {
  const r = resolve(model);
  const loads = o.loadsN ?? [222, 445, 667, 890, 1112];
  const cambers = o.camberDeg ?? [0, 2, 4];
  const pressures = o.pressuresKpa ?? [83];
  const vKph = o.speedKph ?? 40;
  const n = o.sweepN ?? 160;
  const kind = o.kind ?? "cornering";
  const noise = o.noise ?? 0;
  const rand = rng(o.seed ?? 7);
  const R0 = o.R0 ?? 0.26;
  const Cz = o.Cz ?? 120000;

  const cols: Record<string, number[]> = { ET: [], V: [], N: [], SA: [], IA: [], RL: [], RE: [], P: [], FX: [], FY: [], FZ: [], MX: [], MZ: [], SL: [] };
  let t = 0;
  const push = (alpha: number, kappa: number, gamma: number, Fz: number, pKpa: number, transient: boolean) => {
    const out = mfEval(r, { Fz, kappa, alpha, gamma, Vx: vKph / 3.6, p: pKpa * 1000 });
    const nz = () => noise * Fz * rand();
    cols.ET.push(t);
    t += 0.01;
    cols.V.push(vKph);
    cols.N.push(((vKph / 3.6) / R0) * (60 / (2 * Math.PI)));
    cols.SA.push(-alpha / DEG); // SAE
    cols.IA.push(gamma / DEG);
    cols.RL.push((R0 - Fz / Cz) * 100);
    cols.RE.push(out.Re * 100);
    cols.P.push(pKpa);
    cols.FX.push(out.Fx + nz());
    cols.FY.push(-(out.Fy + nz())); // SAE
    cols.FZ.push(-Fz); // SAE: load is negative
    cols.MX.push(out.Mx);
    cols.MZ.push(-out.Mz); // SAE
    cols.SL.push(kappa);
    void transient;
  };

  for (const pKpa of pressures) {
    for (const g of cambers) {
      for (const Fz of loads) {
        // transition ramp (between set points) — should be labelled transient
        for (let i = 0; i < 12; i++) push(0, 0, g * DEG, Fz * (0.5 + i / 24), pKpa, true);
        for (let i = 0; i < n; i++) {
          const ph = (i / (n - 1)) * 2 * Math.PI;
          if (kind === "cornering") push(12 * DEG * Math.sin(ph), 0, g * DEG, Fz, pKpa, false);
          else push((o.driveAlphaDeg ?? 0) * DEG, 0.2 * Math.sin(ph), g * DEG, Fz, pKpa, false);
        }
      }
    }
  }
  const units: Record<string, string> = { ET: "s", V: "kph", N: "rpm", SA: "deg", IA: "deg", RL: "cm", RE: "cm", P: "kPa", FX: "N", FY: "N", FZ: "N", MX: "N-m", MZ: "N-m", SL: "-" };
  return {
    source: "synthetic",
    description: "synthetic run",
    columns: Object.keys(cols).map((name) => ({ name, unit: units[name], data: Float64Array.from(cols[name]) })),
    warnings: [],
  };
}

/** Render a RawTable as TTC ASCII (.dat) text. */
export function toTtcText(t: RawTable): string {
  const lines = ["Run 1 synthetic tire (generated)", t.columns.map((c) => c.name).join("\t"), t.columns.map((c) => c.unit).join("\t")];
  const n = t.columns[0].data.length;
  for (let i = 0; i < n; i++) lines.push(t.columns.map((c) => c.data[i].toPrecision(10)).join("\t"));
  return lines.join("\r\n") + "\r\n";
}

// ── minimal MAT v5 writer (tests only) ─────────────────────────────────────
function pad8(n: number) {
  return Math.ceil(n / 8) * 8;
}

function element(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + pad8(payload.length));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, type, true);
  dv.setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u32s(...v: number[]) {
  const b = new Uint8Array(v.length * 4);
  const dv = new DataView(b.buffer);
  v.forEach((x, i) => dv.setUint32(i * 4, x, true));
  return b;
}

function matrix(name: string, cls: number, dims: number[], dataType: number, data: Uint8Array): Uint8Array {
  const flags = element(6, u32s(cls, 0));
  const dimEl = element(5, u32s(...dims));
  const nameEl = element(1, new TextEncoder().encode(name));
  const dataEl = element(dataType, data);
  return element(14, concat([flags, dimEl, nameEl, dataEl]));
}

export function writeMat(vars: { name: string; data: Float64Array | string }[], compress: boolean): Uint8Array {
  const header = new Uint8Array(128).fill(32);
  header.set(new TextEncoder().encode("MATLAB 5.0 MAT-file, synthetic test"), 0);
  header.fill(0, 116, 124);
  header[124] = 0x00;
  header[125] = 0x01;
  header[126] = "I".charCodeAt(0);
  header[127] = "M".charCodeAt(0);
  const els = vars.map((v) => {
    let m: Uint8Array;
    if (typeof v.data === "string") {
      const codes = new Uint8Array(v.data.length * 2);
      const dv = new DataView(codes.buffer);
      for (let i = 0; i < v.data.length; i++) dv.setUint16(i * 2, v.data.charCodeAt(i), true);
      m = matrix(v.name, 4, [1, v.data.length], 4, codes);
    } else {
      m = matrix(v.name, 6, [v.data.length, 1], 9, new Uint8Array(v.data.buffer, v.data.byteOffset, v.data.byteLength));
    }
    if (!compress) return m;
    const z = zlibSync(m);
    const out = new Uint8Array(8 + z.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 15, true);
    dv.setUint32(4, z.length, true);
    out.set(z, 8);
    return out;
  });
  return concat([header, ...els]);
}
