import { DEFAULT_SEVERITY } from "../../../shell/report/reportForm";
import type { ReportKind } from "../../../shell/report/types";

/** A report half written. It lives as long as the window: closing the panel by accident loses nothing. */
export interface ReportDraftState {
  kind: ReportKind;
  severity: string;
  text: string;
  doing: string;
  shot: Blob | null;
  marks: Rect[];
}
/** A marked part of the picture, 0 to 1 of its width and height. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const empty = (kind: ReportKind): ReportDraftState => ({ kind, severity: DEFAULT_SEVERITY[kind], text: "", doing: "", shot: null, marks: [] });
// One for each account: the next person at this computer does not read it.
const kept = new Map<string, ReportDraftState>();
const OUT = "";

export const hasDraft = (d: ReportDraftState): boolean => !!(d.text.trim() || d.doing.trim() || d.shot);
/** The kept one if there is one; asking for a feature over an empty draft starts as a feature. */
export function readDraft(kind: ReportKind, user: string | null): ReportDraftState {
  const mine = kept.get(user ?? OUT);
  if (mine && hasDraft(mine)) return mine;
  // Typed signed out: it goes with whoever signs in to send it.
  const out = kept.get(OUT);
  if (!user || !out || !hasDraft(out)) return empty(kind);
  kept.delete(OUT);
  kept.set(user, out);
  return out;
}
export function keepDraft(d: ReportDraftState | null, user: string | null): void {
  if (d) kept.set(user ?? OUT, d);
  else kept.delete(user ?? OUT);
}

/** A title the person did not type: the first line of what they wrote, short. */
export function titleFrom(text: string): string {
  const line = text.trim().split(/\r?\n/)[0]!.trim();
  if (line.length <= 80) return line;
  const cut = line.slice(0, 80);
  const sp = cut.lastIndexOf(" ");
  return `${cut.slice(0, sp > 40 ? sp : 77)}...`;
}

/** The picture with its marks drawn in, as a PNG. Without marks it is sent as it is. */
export async function drawMarks(shot: Blob, marks: readonly Rect[]): Promise<Blob> {
  if (!marks.length) return shot;
  const bmp = await createImageBitmap(shot);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d");
  if (!ctx) return shot;
  ctx.drawImage(bmp, 0, 0);
  ctx.strokeStyle = "#C22A1C";
  ctx.lineWidth = Math.max(3, bmp.width / 320);
  ctx.lineJoin = "round";
  for (const m of marks) ctx.strokeRect(m.x * bmp.width, m.y * bmp.height, m.w * bmp.width, m.h * bmp.height);
  return new Promise((done) => c.toBlob((b) => done(b ?? shot), "image/png"));
}
