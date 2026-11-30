/* What things are called on screen. ASCII, one way everywhere. */
import type { ChannelMeta } from "@helios/store";
import { formatLapTime } from "@helios/lib";
import { plainUnit } from "../../lib/logs/source-units";
import type { LoadedSession } from "../../lib/session";
import { lapName } from "./compute/lap";

/** TPS and APS are never only an abbreviation and never only a word. */
export function channelName(m: Pick<ChannelMeta, "id" | "display_name">): string {
  const n = (m.display_name || m.id).replace(/[\u2013\u2014]/g, "-").replace(/\u00b0/g, "deg").replace(/[^\x20-\x7e]/g, "").trim() || m.id;
  if (m.id === "engine.aps" && !/\bAPS\b/i.test(n)) return `${n} (APS)`;
  if (m.id === "engine.tps" && !/\bTPS\b/i.test(n)) return `${n} (TPS)`;
  return n;
}

export const unitOf = (m: Pick<ChannelMeta, "units">): string => plainUnit(m.units);

export function decimalsOf(m: Pick<ChannelMeta, "decimals">): number {
  return Number.isInteger(m.decimals) && m.decimals >= 0 ? Math.min(6, m.decimals) : 2;
}

/** A value as the channel writes it; thousands get a separator and lose decimals nobody reads. */
export function fmtValue(v: number | null | undefined, m: Pick<ChannelMeta, "decimals">): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const a = Math.abs(v);
  const d = a >= 10000 ? 0 : a >= 1000 ? Math.min(1, decimalsOf(m)) : decimalsOf(m);
  const s = v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

/** `62.418`, `1:02.418` past a minute and a half; a lap list keeps one form. */
export function lapTime(s: number): string {
  return s < 100 ? s.toFixed(3) : formatLapTime(Math.round(s * 1e6));
}

/** `0:48.688` since the start of the lap, `12:04.1` of the run. */
export function clockText(us: number): string {
  const neg = us < 0;
  const ms = Math.round(Math.abs(us) / 1000);
  const h = Math.floor(ms / 3_600_000);
  const min = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const body = `${h ? `${h}:${String(min).padStart(2, "0")}` : min}:${String(s).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
  return neg ? `-${body}` : body;
}

export const durationText = (us: number): string => {
  const s = Math.round(us / 1e6);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};

/** The shortest tail that still tells this run from the others, such as `R4`. */
export function shortRunName(s: Pick<LoadedSession, "id" | "label">, all: readonly Pick<LoadedSession, "id" | "label">[]): string {
  const words = s.label.split(/[\s_]+|(?<=\d)-(?=[A-Za-z])/).filter(Boolean);
  const others = all.filter((x) => x.id !== s.id).map((x) => x.label.split(/[\s_]+|(?<=\d)-(?=[A-Za-z])/).filter(Boolean));
  for (let n = 1; n <= words.length; n++) {
    const tail = words.slice(-n).join(" ");
    if (tail.length > 18) break;
    if ((tail.length >= 2 || n > 1) && !others.some((o) => o.slice(-n).join(" ") === tail)) return tail;
  }
  return s.label.length > 18 ? `${s.label.slice(0, 8)}...${s.label.slice(-7)}` : s.label;
}

/** `R4 lap 4`, or `Lap 4` with one run open. */
export function pairName(s: LoadedSession, lapIndex: number, all: readonly LoadedSession[]): string {
  const laps = s.laps?.laps ?? [];
  const l = lapName(laps, lapIndex);
  const low = l === "Out" ? "out lap" : l === "In" ? "in lap" : l.toLowerCase();
  return all.length > 1 ? `${shortRunName(s, all)} ${low}` : l === "Out" || l === "In" ? `${l} lap` : l;
}

/** Long names keep their end, where run names differ. */
export function cutMiddle(s: string, max: number): string {
  if (s.length <= max) return s;
  const tail = Math.ceil((max - 3) * 0.55);
  return `${s.slice(0, max - 3 - tail)}...${s.slice(-tail)}`;
}
