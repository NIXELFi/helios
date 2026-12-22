import type { RunHistory } from "./types";

// A run's driving, as helios-logscan's history.rs packs it.

/** Damper samples a second, and how many of them to one of g and speed. */
export const HISTORY_HZ = 100;
const SLOW = 5, STEP_MM = 0.05, STEP_G = 0.005, STEP_MS = 0.05;

export interface Track {
  /** Damper samples, and where each stretch of driving starts among them. */
  n: number;
  starts: number[];
  imu_hz: number;
  /** FL, FR, RL, RR: mm pushed in from where it sits driving straight. Null when it did not work. */
  dampers: (Float32Array | null)[];
  /** g to the left and forward, m/s: one for every five damper samples. */
  left: Float32Array; forward: Float32Array; speed: Float32Array;
}

export async function unpack(h: RunHistory): Promise<Track> {
  const z = Uint8Array.from(atob(h.data), (c) => c.charCodeAt(0));
  const b = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  const slow = Math.floor(h.n / SLOW), on = h.dampers.filter(Boolean).length;
  if (b.length !== 2 * (h.n * on + slow * 3)) throw new Error("This run's load history is damaged. Read its folder again.");
  let at = 0;
  const plane = (n: number, step: number) => {
    const out = new Float32Array(n);
    for (let i = 0, q = 0; i < n; i++) { const v = b[at + i]! | (b[at + n + i]! << 8); q += (v >> 1) ^ -(v & 1); out[i] = q * step; }
    at += 2 * n;
    return out;
  };
  const dampers = h.dampers.map((d) => (d ? plane(h.n, STEP_MM) : null));
  return { n: h.n, starts: h.starts, imu_hz: h.imuHz, dampers, left: plane(slow, STEP_G), forward: plane(slow, STEP_G), speed: plane(slow, STEP_MS) };
}
