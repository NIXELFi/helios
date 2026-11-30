/* Pure operations on the list of loaded runs, shared by both interfaces. */
import type { LoadedSession } from "../session";
import { colorForIndex } from "../session";

/** Merge freshly-loaded sessions into the existing list, deduping by id
 *  (a re-loaded file REPLACES the existing session in place rather than
 *  appending a duplicate), then re-derive every session's overlay color from
 *  its FINAL position in the deduped array.
 *
 *  COLOR-DESYNC: the previous code pre-assigned each accepted file a color
 *  from `nextIndex = sessions.length + k`, but because the commit dedups by id
 *  the array doesn't always grow - a re-load keeps the same length - so the
 *  pre-assigned index drifted past the real array position and overlaid
 *  sessions could share or skew trace colors. Deriving color from the final
 *  position (the same convention loadAllSessions/boot uses) keeps colors in
 *  lockstep with array order for both appends and in-place replacements.
 *  Pure: returns a new array, mutates nothing. */
export function mergeSessionsWithColors(
  prev: LoadedSession[],
  incoming: LoadedSession[],
): LoadedSession[] {
  // Preserve order: existing ids keep their slot (replaced in place), genuinely
  // new ids append in arrival order. A Map keyed by id gives us last-wins
  // dedup while Array.from preserves first-insertion order.
  const byId = new Map<string, LoadedSession>();
  for (const s of prev) byId.set(s.id, s);
  for (const ns of incoming) byId.set(ns.id, ns);
  return Array.from(byId.values()).map((s, i) => {
    const color = colorForIndex(i);
    return s.color === color ? s : { ...s, color };
  });
}

/** Compute the result of binding (or clearing) a channel override for one
 *  session, as a PURE function of the input list: returns the next sessions
 *  array and the overrides map the caller must persist. The target session's
 *  ChannelStore is mutated here (that's intrinsic to the override taking
 *  effect, not a React side effect) but no React state is touched and no
 *  unrelated closure is read - so the caller can do `setSessions(() => next)`
 *  with a pure updater and `saveChannelOverrides(...)` outside it.
 *  IMPURE-UPDATERS: previously this mutated the store + persisted INSIDE a
 *  `setSessions(prev => …)` updater, which StrictMode can double-invoke. */
export function computeOverrideChange(
  sessions: LoadedSession[],
  sessionId: string,
  canonicalId: string,
  sourceHeader: string | null,
): { next: LoadedSession[]; saved: Record<string, string> } {
  let saved: Record<string, string> = {};
  const next = sessions.map((s) => {
    if (s.id !== sessionId) return s;
    const overrides = { ...s.channelOverrides };
    if (sourceHeader === null) {
      delete overrides[canonicalId];
      s.store.clearChannelOverride(canonicalId);
    } else {
      overrides[canonicalId] = sourceHeader;
      s.store.setChannelOverride(canonicalId, sourceHeader);
    }
    saved = overrides;
    return { ...s, channelOverrides: overrides };
  });
  return { next, saved };
}
