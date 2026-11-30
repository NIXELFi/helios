/** Orthographic camera: a rotation, a point and a scale. Pure, so it is tested without WebGL. */

export type Vec3 = [number, number, number];
/** x y z w. */
export type Quat = [number, number, number, number];

export const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const qnorm = (q: Quat): Quat => {
  const l = Math.hypot(...q) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};
export const qaxis = (a: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
};

/** Rows: screen right, up, toward the viewer, in model axes. Row major 3x3. */
export function rotation(q: Quat): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** From a saved view: rows x y z, columns right, up, toward. */
export function fromView(v: readonly number[]): Quat {
  const m = [v[0]!, v[3]!, v[6]!, v[1]!, v[4]!, v[7]!, v[2]!, v[5]!, v[8]!];
  const t = m[0]! + m[4]! + m[8]!;
  let q: Quat;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q = [(m[7]! - m[5]!) / s, (m[2]! - m[6]!) / s, (m[3]! - m[1]!) / s, s / 4];
  } else if (m[0]! > m[4]! && m[0]! > m[8]!) {
    const s = Math.sqrt(1 + m[0]! - m[4]! - m[8]!) * 2;
    q = [s / 4, (m[1]! + m[3]!) / s, (m[2]! + m[6]!) / s, (m[7]! - m[5]!) / s];
  } else if (m[4]! > m[8]!) {
    const s = Math.sqrt(1 + m[4]! - m[0]! - m[8]!) * 2;
    q = [(m[1]! + m[3]!) / s, s / 4, (m[5]! + m[7]!) / s, (m[2]! - m[6]!) / s];
  } else {
    const s = Math.sqrt(1 + m[8]! - m[0]! - m[4]!) * 2;
    q = [(m[2]! + m[6]!) / s, (m[5]! + m[7]!) / s, s / 4, (m[3]! - m[1]!) / s];
  }
  return q.every(Number.isFinite) ? qnorm(q) : [0, 0, 0, 1];
}

export function slerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d = Math.abs(d);
  let ka = 1 - t;
  let kb = t;
  if (d < 0.9995) {
    const w = Math.acos(d);
    ka = Math.sin((1 - t) * w) / Math.sin(w);
    kb = Math.sin(t * w) / Math.sin(w);
  }
  kb *= s;
  return qnorm([a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb, a[3] * ka + b[3] * kb]);
}

/** The model axis that points up most on screen, with its sign. */
export function upAxis(q: Quat): Vec3 {
  const r = rotation(q);
  let k = 1;
  for (const i of [0, 2]) if (Math.abs(r[3 + i]!) > Math.abs(r[3 + k]!) + 1e-6) k = i;
  const out: Vec3 = [0, 0, 0];
  out[k] = Math.sign(r[3 + k]!) || 1;
  return out;
}

/**
 * Turn like a turntable: sideways about the model's up axis, up and down about
 * the screen. Stops at the poles instead of turning the model over.
 */
export function turn(q: Quat, up: Vec3, yaw: number, pitch: number): Quat {
  let out = qnorm(qmul(q, qaxis(up, yaw)));
  if (pitch) {
    const next = qnorm(qmul(qaxis([1, 0, 0], pitch), out));
    const height = (p: Quat) => {
      const r = rotation(p);
      return r[3]! * up[0] + r[4]! * up[1] + r[5]! * up[2];
    };
    // Up on screen must stay up, or be getting better.
    if (height(next) > 0.02 || height(next) > height(out)) out = next;
  }
  return out;
}

const S3 = Math.sqrt(1 / 3);
const look = (to: Vec3, up: Vec3): Quat => {
  const d = to[0] * up[0] + to[1] * up[1] + to[2] * up[2];
  let u: Vec3 = [up[0] - d * to[0], up[1] - d * to[1], up[2] - d * to[2]];
  const l = Math.hypot(...u) || 1;
  u = [u[0] / l, u[1] / l, u[2] / l];
  const r: Vec3 = [u[1] * to[2] - u[2] * to[1], u[2] * to[0] - u[0] * to[2], u[0] * to[1] - u[1] * to[0]];
  return fromView([r[0], u[0], to[0], r[1], u[1], to[1], r[2], u[2], to[2]]);
};

/** SolidWorks' own names and numbers: Ctrl+1 to Ctrl+7 there, 1 to 7 here. */
export const VIEWS = {
  front: look([0, 0, 1], [0, 1, 0]),
  back: look([0, 0, -1], [0, 1, 0]),
  left: look([-1, 0, 0], [0, 1, 0]),
  right: look([1, 0, 0], [0, 1, 0]),
  top: look([0, 1, 0], [0, 0, -1]),
  bottom: look([0, -1, 0], [0, 0, 1]),
  iso: look([S3, S3, S3], [0, 1, 0]),
} as const;
export type ViewName = keyof typeof VIEWS;
export const VIEW_ORDER: ViewName[] = ["front", "back", "left", "right", "top", "bottom", "iso"];

/** Box of points on screen for a rotation: min x, min y, max x, max y, min z, max z. */
/** The points at every angle of one turn about `up` through `pivot`: what the whole turn needs room for. */
export function turned(points: Float32Array, up: Vec3, pivot: Vec3, steps = 16): Float32Array {
  const out = new Float32Array(points.length * steps);
  for (let k = 0; k < steps; k++) {
    const r = rotation(qaxis(up, (k / steps) * Math.PI * 2));
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i]! - pivot[0], y = points[i + 1]! - pivot[1], z = points[i + 2]! - pivot[2];
      const o = k * points.length + i;
      out[o] = pivot[0] + r[0]! * x + r[1]! * y + r[2]! * z;
      out[o + 1] = pivot[1] + r[3]! * x + r[4]! * y + r[5]! * z;
      out[o + 2] = pivot[2] + r[6]! * x + r[7]! * y + r[8]! * z;
    }
  }
  return out;
}

export function screenBox(points: Float32Array, q: Quat): [number, number, number, number, number, number] {
  const r = rotation(q);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < points.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = r[3 * k]! * points[i]! + r[3 * k + 1]! * points[i + 1]! + r[3 * k + 2]! * points[i + 2]!;
      if (v < lo[k]!) lo[k] = v;
      if (v > hi[k]!) hi[k] = v;
    }
  }
  if (lo[0]! > hi[0]!) return [0, 0, 0, 0, 0, 0];
  return [lo[0]!, lo[1]!, hi[0]!, hi[1]!, lo[2]!, hi[2]!];
}

export interface Camera {
  q: Quat;
  /** Point on screen axes (right, up) that sits in the middle. */
  x: number;
  y: number;
  /** CSS pixels per metre. */
  scale: number;
}

/** Clear pixels: one number, or top, right, bottom, left. */
export type Pad = number | readonly [number, number, number, number];

/** Everything inside the window less `pad`. */
export function fit(points: Float32Array, q: Quat, w: number, h: number, pad: Pad): Camera {
  const [t, r, b, l] = typeof pad === "number" ? [pad, pad, pad, pad] : pad;
  const box = screenBox(points, q);
  const dx = Math.max(box[2] - box[0], 1e-6);
  const dy = Math.max(box[3] - box[1], 1e-6);
  const scale = Math.min(Math.max(w - l - r, 8) / dx, Math.max(h - t - b, 8) / dy);
  return { q, x: (box[0] + box[2]) / 2 - (l - r) / 2 / scale, y: (box[1] + box[3]) / 2 + (t - b) / 2 / scale, scale };
}

/** Zoom by `k` keeping what is under (px, py), measured from the middle, where it is. */
export function zoomAt(c: Camera, k: number, px: number, py: number, min: number, max: number): Camera {
  const scale = Math.min(max, Math.max(min, c.scale * k));
  const d = 1 / c.scale - 1 / scale;
  return { ...c, scale, x: c.x + px * d, y: c.y - py * d };
}

/** Turning keeps the middle of the model where it is on screen. */
export function turnAbout(c: Camera, q: Quat, pivot: Vec3): Camera {
  const a = rotation(c.q);
  const b = rotation(q);
  const at = (r: number[], k: number) => r[3 * k]! * pivot[0] + r[3 * k + 1]! * pivot[1] + r[3 * k + 2]! * pivot[2];
  return { ...c, q, x: c.x - at(a, 0) + at(b, 0), y: c.y - at(a, 1) + at(b, 1) };
}

export function mix(a: Camera, b: Camera, t: number): Camera {
  const l = (p: number, n: number) => p + (n - p) * t;
  return { q: slerp(a.q, b.q, t), x: l(a.x, b.x), y: l(a.y, b.y), scale: Math.exp(l(Math.log(a.scale), Math.log(b.scale))) };
}
export const easeOut = (t: number): number => 1 - (1 - t) ** 3;
