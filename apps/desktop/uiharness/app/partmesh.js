// part_mesh / cached_part_mesh for invented parts: the HM3D buffer of crates/sw-mesh, built here from rings and boxes.
// No real CAD. Same layout, so the real parser, shaders and camera run.
const TAU = Math.PI * 2, sub = (a, b) => a.map((x, i) => x - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const oct = (n) => { const s = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) || 1; let x = n[0] / s, y = n[1] / s; if (n[2] < 0) { const a = x, b = y; x = (1 - Math.abs(b)) * (a >= 0 ? 1 : -1); y = (1 - Math.abs(a)) * (b >= 0 ? 1 : -1); } return [Math.round(x * 32767), Math.round(y * 32767)]; };
export class Body {
  v = []; n = []; c = []; t = []; clear = []; sharp = []; tangent = [];
  constructor(color = [176, 182, 190, 255]) { this.color = color; }
  add(p, n) { this.v.push(p); this.n.push(unit(n)); this.c.push(this.color); return this.v.length - 1; }
  tri(a, b, c) { (this.color[3] < 250 ? this.clear : this.t).push(a, b, c); }
  /** Wall between two loops of equal length. Smooth around unless a corner turns more than `crease`. */
  wall(lo, hi, crease = 0.5) {
    const N = lo.length, nrm = lo.map((p, i) => unit(cross(sub(lo[(i + 1) % N], p), sub(hi[i], p))));
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, prev = nrm[(i + N - 1) % N], next = nrm[j], near = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0) > crease, na = near(nrm[i], prev) ? unit(nrm[i].map((x, k) => x + prev[k])) : nrm[i], nb = near(nrm[i], next) ? unit(nrm[i].map((x, k) => x + next[k])) : nrm[i];
      const a = this.add(lo[i], na), b = this.add(lo[j], nb), c = this.add(hi[j], nb), d = this.add(hi[i], na);
      this.tri(a, b, c); this.tri(a, c, d); this.sharp.push(a, b, d, c);
      if (!near(nrm[i], prev)) this.sharp.push(a, d);
    }
  }
  /** Flat ring between an outer and an inner loop of equal length. */
  ring(outer, inner, flip = false) {
    const N = outer.length, n0 = cross(sub(outer[1], outer[0]), sub(inner[0], outer[0])), n = flip ? n0.map((x) => -x) : n0, o = outer.map((p) => this.add(p, n)), k = inner.map((p) => this.add(p, n));
    for (let i = 0; i < N; i++) { const j = (i + 1) % N; this.tri(o[i], o[j], k[j]); this.tri(o[i], k[j], k[i]); }
  }
  disc(loop) { const c = loop.reduce((s, p) => s.map((x, k) => x + p[k] / loop.length), [0, 0, 0]), n = cross(sub(loop[1], loop[0]), sub(c, loop[0])), m = this.add(c, n), o = loop.map((p) => this.add(p, n)); for (let i = 0; i < loop.length; i++) this.tri(o[i], o[(i + 1) % loop.length], m); }
  /** Extruded ring: outer and inner profiles in x y, from z0 to z1. */
  tube(outer, inner, z0, z1) {
    const at = (l, z) => l.map(([x, y]) => [x, y, z]), o0 = at(outer, z0), o1 = at(outer, z1), i0 = at(inner, z0), i1 = at(inner, z1);
    this.wall(o0, o1); this.wall(i1, i0); this.ring(o1, i1); this.ring(o0, i0, true);
  }
  rod(a, b, r, N = 28) {
    const d = unit(sub(b, a)), u = unit(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), w = cross(d, u), loop = (c) => Array.from({ length: N }, (_, i) => { const t = (TAU * i) / N; return c.map((x, k) => x + r * (Math.cos(t) * u[k] + Math.sin(t) * w[k])); });
    const p = loop(a), q = loop(b); this.wall(p, q); this.disc(q); this.disc([...p].reverse());
  }
  box(a, b) { const z = (x0, y0, x1, y1, k) => [[x0, y0, k], [x1, y0, k], [x1, y1, k], [x0, y1, k]], p = z(a[0], a[1], b[0], b[1], a[2]), q = z(a[0], a[1], b[0], b[1], b[2]); this.wall(p, q); this.disc(q); this.disc([...p].reverse()); }
}
const circle = (x, y, r, N = 64) => Array.from({ length: N }, (_, i) => [x + r * Math.cos((TAU * i) / N), y + r * Math.sin((TAU * i) / N)]);
const blob = (a, b, e, N = 96) => Array.from({ length: N }, (_, i) => { const t = (TAU * i) / N, c = Math.cos(t), s = Math.sin(t); return [a * Math.sign(c) * Math.abs(c) ** e, b * Math.sign(s) * Math.abs(s) ** e]; });

function upright(color) {
  const b = new Body(color ?? [178, 184, 192, 255]);
  b.tube(blob(0.062, 0.088, 0.62), circle(0, 0, 0.041, 96), 0, 0.026);
  b.tube(circle(0, 0, 0.05, 72), circle(0, 0, 0.036, 72), 0.026, 0.046);
  for (const [x, y] of [[0, 0.108], [0, -0.108], [0.084, -0.03], [-0.082, 0.05]]) { b.tube(circle(x, y, 0.017, 48), circle(x, y, 0.0075, 48), 0.002, 0.024); }
  b.box([-0.012, 0.07, 0.006], [0.012, 0.099, 0.02]); b.box([-0.012, -0.099, 0.006], [0.012, -0.07, 0.02]); b.box([0.05, -0.042, 0.006], [0.075, -0.018, 0.02]); b.box([-0.075, 0.04, 0.006], [-0.045, 0.06, 0.02]);
  b.color = [214, 172, 92, 255]; b.tube(circle(0, 0, 0.0358, 72), circle(0, 0, 0.026, 72), 0.004, 0.044);
  return b;
}
function plate() { const b = new Body([38, 40, 44, 255]); b.tube(blob(0.09, 0.055, 0.35), circle(0, 0, 0.02, 96), 0, 0.006); for (const x of [-0.07, 0.07]) b.rod([x, 0, 0.006], [x, 0, 0.03], 0.008); return b; }
function bolt() { const b = new Body([66, 70, 78, 255]), hex = (z) => Array.from({ length: 6 }, (_, i) => [0.0075 * Math.cos((TAU * i) / 6), 0.0075 * Math.sin((TAU * i) / 6), z]); b.wall(hex(0), hex(0.006), 0.95); b.disc(hex(0.006)); b.disc(hex(0).reverse()); b.rod([0, 0, 0], [0, 0, -0.03], 0.0042); return b; }
function arm() { const b = new Body([54, 56, 60, 255]), leg = (p, q, r) => { b.color = [54, 56, 60, 255]; b.rod(p, q, r); b.color = [196, 198, 202, 255]; const d = unit(sub(q, p)); b.rod(q, q.map((x, k) => x + 0.012 * d[k]), r * 1.45); };
  leg([0, 0.1, 0.03], [-0.13, 0.1, 0.3], 0.0085); leg([0, 0.1, 0.03], [0.1, 0.1, 0.28], 0.0085); leg([0, -0.1, 0.03], [-0.13, -0.09, 0.33], 0.0095); leg([0, -0.1, 0.03], [0.11, -0.09, 0.31], 0.0095); leg([0.08, -0.03, 0.03], [0.1, -0.02, 0.3], 0.0065); return b; }
function rotor() { const b = new Body([168, 171, 176, 255]), wave = (r, k) => Array.from({ length: 128 }, (_, i) => { const t = (TAU * i) / 128; return [(r + k * Math.cos(9 * t)) * Math.cos(t), (r + k * Math.cos(9 * t)) * Math.sin(t)]; });
  b.tube(wave(0.142, 0.004), circle(0, 0, 0.1, 128), -0.04, -0.034); b.tube(circle(0, 0, 0.066, 96), circle(0, 0, 0.044, 96), -0.044, -0.032);
  for (let i = 0; i < 9; i++) { const t = (TAU * i) / 9, c = Math.cos(t), k = Math.sin(t); b.rod([0.06 * c, 0.06 * k, -0.037], [0.108 * c, 0.108 * k, -0.037], 0.0055); } b.rod([0, 0, -0.06], [0, 0, 0.05], 0.018); return b; }
function caliper() { const b = new Body([62, 64, 69, 255]); b.box([-0.145, -0.035, -0.062], [-0.085, 0.055, -0.048]); b.box([-0.145, -0.035, -0.028], [-0.085, 0.055, -0.008]); b.box([-0.152, -0.02, -0.062], [-0.142, 0.04, -0.008]); for (const y of [-0.012, 0.032]) b.rod([-0.113, y, -0.008], [-0.113, y, -0.001], 0.017); return b; }
const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], spin = (a, x, y, z) => [Math.cos(a), -Math.sin(a), 0, x, Math.sin(a), Math.cos(a), 0, y, 0, 0, 1, z];

/** [[Body, [transform...]]] to a buffer. */
export function pack(items, extra = {}) {
  const chunks = [], table = []; let at = 0, tris = 0, parts = 0; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  const put = (buf) => { const o = at; chunks.push(new Uint8Array(buf)); at += buf.byteLength; if (at % 4) { chunks.push(new Uint8Array(4 - (at % 4))); at += 4 - (at % 4); } return o; };
  for (const [b, places] of items) {
    const min = [0, 1, 2].map((k) => Math.min(...b.v.map((p) => p[k]))), size = [0, 1, 2].map((k) => Math.max(...b.v.map((p) => p[k])) - min[k]), buf = new ArrayBuffer(b.v.length * 16), d = new DataView(buf);
    b.v.forEach((p, i) => { p.forEach((x, k) => d.setUint16(16 * i + 2 * k, size[k] ? Math.round(((x - min[k]) / size[k]) * 65535) : 0, true)); oct(b.n[i]).forEach((x, k) => d.setInt16(16 * i + 8 + 2 * k, x, true)); b.c[i].forEach((x, k) => d.setUint8(16 * i + 12 + k, x)); });
    for (const x of places) for (const p of b.v) for (let r = 0; r < 3; r++) { const q = x[4 * r] * p[0] + x[4 * r + 1] * p[1] + x[4 * r + 2] * p[2] + x[4 * r + 3]; lo[r] = Math.min(lo[r], q); hi[r] = Math.max(hi[r], q); }
    tris += ((b.t.length + b.clear.length) / 3) * places.length; parts += places.length; table.push([put(buf), b.v.length, 0, b.t.length, b.clear.length, 0, b.sharp.length, b.tangent.length, 2, 0, places.length, min, size]);
  }
  items.forEach(([, places], i) => { table[i][9] = put(new Float32Array(places.flat()).buffer); });
  items.forEach(([b], i) => { table[i][2] = put(new Uint16Array([...b.t, ...b.clear]).buffer); table[i][5] = put(new Uint16Array([...b.sharp, ...b.tangent]).buffer); });
  const a = Math.SQRT1_2, c = Math.sqrt(1 / 6), e = Math.sqrt(1 / 3);
  const head = { v: 1, kind: parts > 1 ? "assembly" : "part", status: "ok", detail: "fast", exact: true, hasFine: false, triangles: tris, sourceTriangles: tris, parts, dropped: 0, error: 0, view: [a, -c, e, 0, 2 * c, e, -a, -c, e], viewFrom: "default", viewOverlap: null, bbox: items.length ? [...lo, ...hi] : [0, 0, 0, 0, 0, 0], missing: 0, missingNames: [], missingFaces: 0, hidden: 0, suppressed: 0, truncated: false, meshes: table, ...extra };
  let json = JSON.stringify(head); while (json.length % 4) json += " ";
  const out = new Uint8Array(16 + json.length + at), dv = new DataView(out.buffer); out.set([0x48, 0x4d, 0x33, 0x44]); dv.setUint32(4, 1, true); dv.setUint32(8, json.length, true); out.set(new TextEncoder().encode(json), 16); let o = 16 + json.length; for (const ch of chunks) { out.set(ch, o); o += ch.length; }
  return out;
}
export function synthetic(name, status) {
  if (status) return pack([], { status });
  if (/\.sldasm$/i.test(name)) {
    const bolts = [[0, 0.108], [0, -0.108], [0.084, -0.03], [-0.082, 0.05]].map(([x, y], i) => spin(i * 0.7, x, y, 0.026)), ring = Array.from({ length: 8 }, (_, i) => spin(i, 0.044 * Math.cos((TAU * i) / 8), 0.044 * Math.sin((TAU * i) / 8), 0.047));
    return pack([[upright(), [ID]], [arm(), [ID]], [bolt(), [...bolts, ...ring.map((x) => x.map((v, k) => (k % 4 < 3 && k !== 10 ? v * 0.45 : v)))]], [rotor(), [ID]], [caliper(), [ID]]], /partial/i.test(name) ? { status: "partial", missing: 3, missingNames: ["Circlip-1"] } : {});
  }
  if (/bracket|tab|plate|mount/i.test(name)) return pack([[plate(), [ID]]]);
  if (/arm|link|toe|rod/i.test(name)) return pack([[arm(), [ID]]]);
  if (/bolt|stud|spacer|shim/i.test(name)) return pack([[bolt(), [ID]]]);
  return pack([[upright(), [ID]]]);
}
/** The wire reply: 64 characters of sha, then the buffer. */
export function reply(name, sha, status) { const m = synthetic(name, status), out = new Uint8Array(64 + m.length); out.set(new TextEncoder().encode((sha ?? "0".repeat(64)).padEnd(64, "0").slice(0, 64))); out.set(m, 64); return out.buffer; }
