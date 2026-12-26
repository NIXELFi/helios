export function fmt(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(Math.max(1, digits - 2));
  return String(Number(v.toPrecision(digits)));
}

/** R² to four decimals, rounded down: 0.99996 reads 0.9999, so "1" only ever means a perfect fit. */
export function r2Text(r2: number): string {
  if (!Number.isFinite(r2)) return "—";
  return String(Math.floor(r2 * 1e4 + 1e-9) / 1e4);
}

/** Unit of the force or moment a fit step fits. */
export const fitUnit = (channel: string | undefined): string => (channel === "MZ" || channel === "MX" || channel === "MY" ? "N·m" : "N");

/** Typical (RMS) error of a fit step: "162 → 14 N". */
export function errorText(before: number, after: number, channel: string | undefined): string {
  return `${fmt(before, 3)} → ${fmt(after, 3)} ${fitUnit(channel)}`;
}

export const DEG = Math.PI / 180;

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "tire";
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** "Today 14:05", "8 Dec 14:05", "8 Dec 2025". */
export function when(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hm = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today ${hm}`;
  const sameYear = d.getFullYear() === now.getFullYear();
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })} ${sameYear ? hm : ""}`.trim();
}

// Channels are stored SI (rad, Pa, m/s); people read deg, kPa, km/h.
const DISPLAY: Record<string, { unit: string; k: number }> = {
  SA: { unit: "°", k: 1 / DEG },
  IA: { unit: "°", k: 1 / DEG },
  P: { unit: "kPa", k: 1e-3 },
  V: { unit: "km/h", k: 3.6 },
  FX: { unit: "N", k: 1 },
  FY: { unit: "N", k: 1 },
  FZ: { unit: "N", k: 1 },
  MZ: { unit: "N·m", k: 1 },
  MX: { unit: "N·m", k: 1 },
  SL: { unit: "", k: 1 },
  RL: { unit: "mm", k: 1000 },
  RE: { unit: "mm", k: 1000 },
  ET: { unit: "s", k: 1 },
  N: { unit: "rpm", k: 1 },
  TSTC: { unit: "°C", k: 1 },
  AMBTMP: { unit: "°C", k: 1 },
};

export const displayUnit = (ch: string): string => DISPLAY[ch]?.unit ?? "";
export const toDisplay = (ch: string, v: number): number => v * (DISPLAY[ch]?.k ?? 1);
export const fromDisplay = (ch: string, v: number): number => v / (DISPLAY[ch]?.k ?? 1);

/** "890 N", "2°", "83 kPa". */
export function levelText(ch: string, v: number): string {
  const u = displayUnit(ch);
  return `${fmt(toDisplay(ch, v), 3)}${u === "°" ? "°" : u ? ` ${u}` : ""}`;
}
