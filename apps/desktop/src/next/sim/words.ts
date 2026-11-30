/* Words of the Sim module. */
import { unrankedReason, unrankedShort, finishedText, type SimRun } from "../../modules/sim/api";
import { firstName } from "../kit";

/** `35.204`, `2:00.845`. Empty when there is no time. */
export function time(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "";
  const a = Math.round(Math.abs(s) * 1000) / 1000;
  const m = Math.floor(a / 60);
  const r = a - m * 60;
  return (s < 0 ? "-" : "") + (m ? `${m}:${r.toFixed(3).padStart(6, "0")}` : r.toFixed(3));
}
export const gap = (s: number, d = 3): string => { const t = Math.abs(s).toFixed(d); return Number(t) === 0 ? t : (s > 0 ? "+" : "-") + t; };
export const ordinal = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const plain = (s: string) => s.replace(/—|–/g, ",").replace(/β/g, "beta");
export const notRanked = (r: SimRun): string | null => { const w = unrankedReason(r); return w ? plain(w) : null; };
export const notRankedShort = (r: SimRun): string | null => { const w = unrankedShort(r); return w ? plain(w).replace("TC on", "traction control").replace("auto on", "automatic gearbox") : null; };
export const ended = (r: SimRun): string | null => { const t = finishedText(r.finishedReason); return t === "—" ? null : plain(t); };
export const who = (r: Pick<SimRun, "driver" | "driverId">, me: (id: string | null | undefined) => boolean): string => (me(r.driverId) ? "you" : firstName(r.driver));
export const whose = (r: Pick<SimRun, "driver" | "driverId">, me: (id: string | null | undefined) => boolean): string => (me(r.driverId) ? "your" : `${firstName(r.driver)}'s`);
export function span(s: number): string {
  const m = Math.floor(s / 60);
  if (m < 1) return `${Math.round(s)} s`;
  return m < 60 ? `${m} min ${Math.round(s % 60)} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
