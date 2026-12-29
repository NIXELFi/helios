// Minimal MATLAB MAT-file Level 5 reader (the format of TTC .mat run files and
// of anything saved with `save -v7` or older). Supports numeric arrays of any
// class, char arrays, structs and cells, little- or big-endian, and
// miCOMPRESSED (zlib) elements. MAT v7.3 files are HDF5 and are rejected with
// a clear message.

import { unzlibSync } from "fflate";
import type { RawTable } from "./dataset";

export type MatValue =
  | { kind: "numeric"; dims: number[]; data: Float64Array }
  | { kind: "char"; dims: number[]; rows: string[] }
  | { kind: "struct"; dims: number[]; fields: string[]; elements: Record<string, MatValue>[] }
  | { kind: "cell"; dims: number[]; items: MatValue[] }
  | { kind: "unsupported"; dims: number[]; cls: number };

const mi = {
  INT8: 1, UINT8: 2, INT16: 3, UINT16: 4, INT32: 5, UINT32: 6, SINGLE: 7, DOUBLE: 9,
  INT64: 12, UINT64: 13, MATRIX: 14, COMPRESSED: 15, UTF8: 16, UTF16: 17, UTF32: 18,
} as const;
const mx = { CELL: 1, STRUCT: 2, OBJECT: 3, CHAR: 4, SPARSE: 5 } as const;

const BYTES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 4, 9: 8, 12: 8, 13: 8, 16: 1, 17: 2, 18: 4 };

class Reader {
  constructor(
    readonly view: DataView,
    readonly le: boolean,
  ) {}

  /** Read elements in [start, end). */
  elements(start: number, end: number): { type: number; data: DataView }[] {
    const out: { type: number; data: DataView }[] = [];
    let o = start;
    while (o + 8 <= end) {
      const first = this.view.getUint32(o, this.le);
      let type: number;
      let nbytes: number;
      let dataOff: number;
      let next: number;
      if (first >>> 16 !== 0) {
        // Small data element: 2 bytes size, 2 bytes type, 4 bytes data.
        nbytes = first >>> 16;
        type = first & 0xffff;
        dataOff = o + 4;
        next = o + 8;
      } else {
        type = first;
        nbytes = this.view.getUint32(o + 4, this.le);
        dataOff = o + 8;
        next = type === mi.COMPRESSED ? dataOff + nbytes : dataOff + Math.ceil(nbytes / 8) * 8;
      }
      if (dataOff + nbytes > this.view.byteLength) throw new Error("MAT file is truncated or corrupt.");
      out.push({ type, data: new DataView(this.view.buffer, this.view.byteOffset + dataOff, nbytes) });
      o = next;
    }
    return out;
  }

  numbers(type: number, dv: DataView): Float64Array {
    const size = BYTES[type];
    if (!size) throw new Error(`Unsupported MAT data type ${type}.`);
    const n = Math.floor(dv.byteLength / size);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * size;
      switch (type) {
        case mi.INT8: out[i] = dv.getInt8(o); break;
        case mi.UINT8: case mi.UTF8: out[i] = dv.getUint8(o); break;
        case mi.INT16: out[i] = dv.getInt16(o, this.le); break;
        case mi.UINT16: case mi.UTF16: out[i] = dv.getUint16(o, this.le); break;
        case mi.INT32: out[i] = dv.getInt32(o, this.le); break;
        case mi.UINT32: case mi.UTF32: out[i] = dv.getUint32(o, this.le); break;
        case mi.SINGLE: out[i] = dv.getFloat32(o, this.le); break;
        case mi.DOUBLE: out[i] = dv.getFloat64(o, this.le); break;
        case mi.INT64: out[i] = Number(dv.getBigInt64(o, this.le)); break;
        case mi.UINT64: out[i] = Number(dv.getBigUint64(o, this.le)); break;
      }
    }
    return out;
  }

  text(type: number, dv: DataView): string {
    return String.fromCharCode(...this.numbers(type, dv).filter((c) => c !== 0));
  }

  /** Parse the body of an miMATRIX element. Returns name + value. */
  matrix(dv: DataView): { name: string; value: MatValue } {
    const sub = new Reader(dv, this.le);
    const els = sub.elements(0, dv.byteLength);
    if (els.length < 3) return { name: "", value: { kind: "unsupported", dims: [], cls: 0 } };
    const flags = sub.numbers(els[0].type, els[0].data);
    const cls = flags[0] & 0xff;
    const isComplex = (flags[0] & 0x800) !== 0;
    const dims = Array.from(sub.numbers(els[1].type, els[1].data));
    const name = sub.text(els[2].type, els[2].data);
    const count = dims.reduce((a, b) => a * b, 1);

    if (cls === mx.CELL) {
      const items = els.slice(3, 3 + count).map((e) => (e.type === mi.MATRIX ? sub.matrix(e.data).value : ({ kind: "unsupported", dims: [], cls: 0 } as MatValue)));
      return { name, value: { kind: "cell", dims, items } };
    }
    if (cls === mx.STRUCT) {
      const nameLen = sub.numbers(els[3].type, els[3].data)[0];
      const raw = sub.numbers(els[4].type, els[4].data);
      const fields: string[] = [];
      for (let i = 0; i + nameLen <= raw.length; i += nameLen) {
        fields.push(String.fromCharCode(...raw.slice(i, i + nameLen).filter((c) => c !== 0)));
      }
      const values = els.slice(5);
      const elements: Record<string, MatValue>[] = [];
      for (let e = 0; e < count; e++) {
        const rec: Record<string, MatValue> = {};
        fields.forEach((f, k) => {
          const el = values[e * fields.length + k];
          if (el && el.type === mi.MATRIX) rec[f] = sub.matrix(el.data).value;
        });
        elements.push(rec);
      }
      return { name, value: { kind: "struct", dims, fields, elements } };
    }
    if (cls === mx.CHAR) {
      const codes = els[3] ? sub.numbers(els[3].type, els[3].data) : new Float64Array();
      const [rowsN = 0, colsN = 0] = dims;
      const rows: string[] = [];
      for (let r = 0; r < rowsN; r++) {
        let s = "";
        for (let c = 0; c < colsN; c++) s += String.fromCharCode(codes[c * rowsN + r] ?? 32);
        rows.push(s.trimEnd());
      }
      return { name, value: { kind: "char", dims, rows } };
    }
    if (cls === mx.SPARSE || cls === mx.OBJECT || cls > 15) {
      return { name, value: { kind: "unsupported", dims, cls } };
    }
    const real = els[3] ? sub.numbers(els[3].type, els[3].data) : new Float64Array();
    void isComplex; // imaginary part ignored — tire data is real
    return { name, value: { kind: "numeric", dims, data: real } };
  }
}

/** Parse a MAT v5 file into its top-level variables. */
export function readMat5(bytes: Uint8Array): Map<string, MatValue> {
  if (bytes.length < 128) throw new Error("Too small to be a MAT file.");
  const head = String.fromCharCode(...bytes.subarray(0, 116));
  if (/MATLAB 7\.3/.test(head) || (bytes[0] === 0x89 && bytes[1] === 0x48)) {
    throw new Error("This is a MATLAB v7.3 (HDF5) file. Re-save it in MATLAB with save(name, '-v7'), or import the TTC .dat run file instead.");
  }
  if (!head.startsWith("MATLAB 5.0")) {
    // v4 files have no text header; v5 always starts with this.
    throw new Error("Not a MAT v5 file (expected a 'MATLAB 5.0 MAT-file' header).");
  }
  const le = String.fromCharCode(bytes[126], bytes[127]) === "IM";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reader = new Reader(view, le);
  const vars = new Map<string, MatValue>();

  const handle = (r: Reader, el: { type: number; data: DataView }) => {
    if (el.type === mi.COMPRESSED) {
      const raw = unzlibSync(new Uint8Array(el.data.buffer, el.data.byteOffset, el.data.byteLength));
      const inner = new Reader(new DataView(raw.buffer, raw.byteOffset, raw.byteLength), r.le);
      for (const e of inner.elements(0, raw.byteLength)) handle(inner, e);
    } else if (el.type === mi.MATRIX) {
      const { name, value } = r.matrix(el.data);
      if (name) vars.set(name, value);
    }
  };
  for (const el of reader.elements(128, bytes.byteLength)) handle(reader, el);
  return vars;
}

/** Turn a MAT file into a RawTable: every numeric vector of the dominant
 *  length becomes a column. Units come from a TTC-style `channel` struct
 *  (fields name/units) when present. */
export function matToTable(vars: Map<string, MatValue>, source: string): RawTable {
  const vectors: { name: string; data: Float64Array }[] = [];
  const lengths = new Map<number, number>();
  for (const [name, v] of vars) {
    if (v.kind !== "numeric") continue;
    const nonSingleton = v.dims.filter((d) => d > 1);
    if (nonSingleton.length !== 1) continue;
    vectors.push({ name, data: v.data });
    lengths.set(v.data.length, (lengths.get(v.data.length) ?? 0) + 1);
  }
  if (vectors.length === 0) throw new Error("No numeric column vectors found in the MAT file.");
  const dominant = [...lengths.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const warnings: string[] = [];
  const skipped = vectors.filter((v) => v.data.length !== dominant).map((v) => v.name);
  if (skipped.length) warnings.push(`Skipped vectors with a different length: ${skipped.join(", ")}.`);

  const units = new Map<string, string>();
  const channel = vars.get("channel");
  if (channel?.kind === "struct") {
    for (const el of channel.elements) {
      // One struct holding a cell list of names and one of units, or one struct per channel.
      if (el.name?.kind === "cell" && el.units?.kind === "cell") {
        const text = (v: MatValue | undefined) => (v?.kind === "char" ? (v.rows[0] ?? "") : undefined);
        const us = el.units.items;
        el.name.items.forEach((item, k) => {
          const n = text(item);
          const u = text(us[k]);
          if (n && u !== undefined) units.set(n, u);
        });
        continue;
      }
      const n = el.name?.kind === "char" ? el.name.rows[0] : undefined;
      const u = el.units?.kind === "char" ? el.units.rows[0] : undefined;
      if (n && u !== undefined) units.set(n, u);
    }
  }
  const descBits: string[] = [];
  for (const key of ["tireid", "testid", "source"]) {
    const v = vars.get(key);
    if (v?.kind === "char" && v.rows[0]) descBits.push(`${key}: ${v.rows[0]}`);
  }
  return {
    source,
    description: descBits.join("; "),
    columns: vectors.filter((v) => v.data.length === dominant).map((v) => ({ name: v.name, unit: units.get(v.name) ?? "", data: v.data })),
    warnings,
  };
}
