import { INSTANCE, VERTEX } from "../mesh";

/** One box shaped mesh at two places, packed the way crates/sw-mesh does. */
export function buffer(over: Record<string, unknown> = {}, cut = 0): Uint8Array {
  const vertices = new ArrayBuffer(4 * VERTEX);
  const dv = new DataView(vertices);
  [[0, 0, 0], [65535, 0, 0], [0, 65535, 0], [65535, 65535, 65535]].forEach((p, i) => {
    p.forEach((v, k) => dv.setUint16(i * VERTEX + 2 * k, v, true));
    dv.setInt16(i * VERTEX + 8, 0, true);
    dv.setUint32(i * VERTEX + 12, 0xff8080c0, true);
  });
  const places = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0]);
  const tris = Uint16Array.from([0, 1, 2, 1, 3, 2]);
  const lines = Uint16Array.from([0, 1, 1, 3]);
  const vo = 0;
  const xo = vertices.byteLength;
  const io = xo + 2 * INSTANCE;
  const lo = io + 12;
  const a = Math.SQRT1_2;
  const head = {
    v: 1, kind: "assembly", status: "ok", detail: "fast", exact: true, hasFine: false, triangles: 4, sourceTriangles: 4, parts: 2, dropped: 0, error: 0,
    view: [a, 0, a, 0, 1, 0, -a, 0, a], viewFrom: "saved", bbox: [0, 0, 0, 0.6, 0.2, 0.3], focus: [0, 0, 0, 0.6, 0.2, 0.3],
    missing: 0, missingNames: [], missingFaces: 0, hidden: 0, suppressed: 0, truncated: false,
    meshes: [[vo, 4, io, 6, 0, lo, 4, 0, 2, xo, 2, [0, 0, 0], [0.1, 0.2, 0.3]]],
    ...over,
  };
  let json = JSON.stringify(head);
  while (json.length % 4) json += " ";
  const out = new Uint8Array(16 + json.length + lo + 8);
  const h = new DataView(out.buffer);
  out.set([0x48, 0x4d, 0x33, 0x44]);
  h.setUint32(4, 1, true);
  h.setUint32(8, json.length, true);
  out.set(new TextEncoder().encode(json), 16);
  const base = 16 + json.length;
  out.set(new Uint8Array(vertices), base);
  out.set(new Uint8Array(places.buffer), base + xo);
  out.set(new Uint8Array(tris.buffer), base + io);
  out.set(new Uint8Array(lines.buffer), base + lo);
  return cut ? out.subarray(0, out.length - cut) : out;
}

export function reply(sha: string, over: Record<string, unknown> = {}): ArrayBuffer {
  const b = buffer(over);
  const out = new Uint8Array(64 + b.length);
  out.set(new TextEncoder().encode(sha));
  out.set(b, 64);
  return out.buffer;
}
