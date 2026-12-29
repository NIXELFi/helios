import type { OverlaySession } from "../types";

const numbers = new WeakMap<object, number>();
let last = 0;
function numberOf(o: object | null | undefined): number {
  if (!o) return 0;
  let n = numbers.get(o);
  if (n === undefined) numbers.set(o, (n = ++last));
  return n;
}

/** Changes when what a widget reads from its sessions changes, and not when only the array around them does.
 *  A session keeps its id when it is cut into other laps, or when a channel in it is remapped or worked out
 *  again, so the ids alone are not enough. The host keeps a slice as long as its data is the same. */
export function sessionsKey(sessions: readonly OverlaySession[]): string {
  return JSON.stringify(sessions.map((s) => [s.id, s.label, s.color, numberOf(s.slice), numberOf(s.laps), s.speedChannelId, s.speedChannelUnit]));
}
