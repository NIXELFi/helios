/**
 * List selection, pure. `anchor` is where a Shift range starts, `lead` is the
 * row with the keyboard. `hand` is false until the person touches the list in
 * this session: a restored selection is cold and arms nothing (law 2).
 */
export interface Selection {
  ids: ReadonlySet<string>;
  anchor: string | null;
  lead: string | null;
  hand: boolean;
}

export const NO_SELECTION: Selection = { ids: new Set(), anchor: null, lead: null, hand: false };

/** What a restored place selects: drawn neutral, no key armed. */
export const coldSelection = (id: string | null): Selection =>
  id === null ? NO_SELECTION : { ids: new Set([id]), anchor: id, lead: id, hand: false };

export const handSelection = (id: string): Selection => ({ ids: new Set([id]), anchor: id, lead: id, hand: true });

/** The single selected id, or null when none or several. */
export function only(s: Selection): string | null {
  if (s.ids.size !== 1) return null;
  for (const id of s.ids) return id;
  return null;
}

export interface Mods {
  shift?: boolean;
  /** Cmd on the Mac, Ctrl on Windows. */
  mod?: boolean;
}

function range(order: readonly string[], a: string, b: string): string[] {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return [b];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

export function click(s: Selection, order: readonly string[], id: string, m: Mods, multi = true): Selection {
  if (!multi) return handSelection(id);
  if (m.shift && s.anchor !== null) {
    const r = range(order, s.anchor, id);
    return { ids: new Set(m.mod ? [...s.ids, ...r] : r), anchor: s.anchor, lead: id, hand: true };
  }
  if (m.mod) {
    const ids = new Set(s.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    return { ids, anchor: id, lead: id, hand: true };
  }
  return handSelection(id);
}

/** A context menu on an unselected row selects it; on a selected one it keeps the set. */
export const contextClick = (s: Selection, id: string): Selection => (s.ids.has(id) ? { ...s, lead: id, hand: true } : handSelection(id));

export type Step = number | "home" | "end";

export function move(s: Selection, order: readonly string[], step: Step, m: Mods, multi = true): Selection {
  if (order.length === 0) return s;
  const at = s.lead === null ? -1 : order.indexOf(s.lead);
  let i: number;
  if (step === "home") i = 0;
  else if (step === "end") i = order.length - 1;
  else if (at < 0) i = step > 0 ? 0 : order.length - 1;
  else i = Math.max(0, Math.min(order.length - 1, at + step));
  const id = order[i]!;
  if (m.shift && multi) {
    const anchor = s.anchor !== null && order.includes(s.anchor) ? s.anchor : (s.lead ?? id);
    return { ids: new Set(range(order, anchor, id)), anchor, lead: id, hand: true };
  }
  // Mod moves the keyboard without changing what is selected (Windows habit).
  if (m.mod && multi && typeof step === "number") return { ...s, lead: id, hand: true };
  return handSelection(id);
}

export function selectAll(s: Selection, order: readonly string[]): Selection {
  if (order.length === 0) return s;
  return { ids: new Set(order), anchor: order[0]!, lead: s.lead ?? order[0]!, hand: true };
}

/** Drop ids that are gone. The lead moves to its old neighbour so the keyboard stays put. */
export function prune(s: Selection, order: readonly string[], before: readonly string[] = order): Selection {
  const live = new Set(order);
  let lost = false;
  for (const id of s.ids) if (!live.has(id)) lost = true;
  const leadLost = s.lead !== null && !live.has(s.lead);
  if (!lost && !leadLost) return s;
  const ids = new Set([...s.ids].filter((id) => live.has(id)));
  let lead = s.lead;
  if (leadLost) {
    lead = null;
    const i = before.indexOf(s.lead!);
    for (let k = i + 1; k < before.length && lead === null; k++) if (live.has(before[k]!)) lead = before[k]!;
    for (let k = i - 1; k >= 0 && lead === null; k--) if (live.has(before[k]!)) lead = before[k]!;
  }
  // A selected thing that vanished is not replaced by its neighbour: nobody picked that one.
  return { ids, anchor: s.anchor !== null && live.has(s.anchor) ? s.anchor : lead, lead, hand: ids.size > 0 ? s.hand : false };
}

/** Type to jump: next row after the lead whose label starts with `typed`. */
export function jump(labels: readonly string[], lead: number, typed: string): number {
  const t = typed.toLowerCase();
  const n = labels.length;
  if (!n) return -1;
  // Repeating one letter walks through its rows; a longer word keeps the current one if it still fits.
  const one = t.length > 0 && [...t].every((c) => c === t[0]);
  const want = one ? t[0]! : t;
  const from = one && t.length >= 1 ? lead + 1 : Math.max(0, lead);
  for (let k = 0; k < n; k++) {
    const i = (from + k) % n;
    if (labels[i]!.toLowerCase().startsWith(want)) return i;
  }
  return -1;
}
