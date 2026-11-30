/**
 * Other people's work does not move rows under the hand. While the pointer is in
 * the list the order stays as it was; every row still says what is true now.
 * What you did yourself stays where you did it until you pick something else.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Row, RowGroup } from "./rows";

interface Shape {
  key: string;
  groups: { id: string; title?: string; state?: RowGroup["state"]; ids: string[] }[];
}
const shapeOf = (key: string, groups: readonly RowGroup[]): Shape => ({ key, groups: groups.map((g) => ({ id: g.id, title: g.title, state: g.state, ids: g.items.map((r) => r.id) })) });

/** How many rows sit in another group, are new, or are gone. Pure. */
export function moves(a: Shape, b: Shape): number {
  const at = new Map<string, string>();
  for (const g of a.groups) for (const id of g.ids) at.set(id, g.id);
  let n = 0;
  let seen = 0;
  for (const g of b.groups) {
    for (const id of g.ids) {
      const was = at.get(id);
      if (was === undefined) n++;
      else {
        seen++;
        if (was !== g.id) n++;
      }
    }
  }
  return n + (at.size - seen);
}

/**
 * The held order, with the rows this person changed put where they belong now:
 * the hold is for other people's work. Pure.
 */
export function adopt(shape: Shape, live: Shape, own: ReadonlySet<string>): Shape {
  if (!own.size) return shape;
  const groups = shape.groups.map((g) => ({ ...g, ids: g.ids.filter((id) => !own.has(id)) }));
  for (const [gi, g] of live.groups.entries()) {
    g.ids.forEach((id, i) => {
      if (!own.has(id)) return;
      let to = groups.find((x) => x.id === g.id);
      if (!to) {
        to = { id: g.id, title: g.title, state: g.state, ids: [] };
        // In the order the groups have now: behind the nearest one before it that is held.
        let at = 0;
        for (let k = gi - 1; k >= 0; k--) {
          const p = groups.findIndex((x) => x.id === live.groups[k]!.id);
          if (p >= 0) { at = p + 1; break; }
        }
        groups.splice(at, 0, to);
      }
      // Behind the row it follows now, as far as that one is held here.
      let pos = -1;
      for (let k = i - 1; k >= 0 && pos < 0; k--) pos = to.ids.indexOf(g.ids[k]!);
      to.ids.splice(pos + 1, 0, id);
    });
  }
  return { ...shape, groups: groups.filter((g) => g.ids.length > 0) };
}

/** The old order with today's facts. Rows that are gone leave; new ones wait. Pure. */
export function refill(shape: Shape, live: readonly RowGroup[]): RowGroup[] {
  const now = new Map<string, Row>();
  for (const g of live) for (const r of g.items) now.set(r.id, r);
  return shape.groups.map((g) => ({ id: g.id, title: g.title, state: g.state, items: g.ids.flatMap((id) => now.get(id) ?? []) })).filter((g) => g.items.length > 0);
}

/** One row stays in the group it was picked in. Pure. */
export function pinRow(live: RowGroup[], id: string | null, group: { id: string; title?: string; state?: RowGroup["state"]; index: number } | null): RowGroup[] {
  if (!id || !group) return live;
  const cur = live.find((g) => g.items.some((r) => r.id === id));
  if (!cur || cur.id === group.id) return live;
  const row = cur.items.find((r) => r.id === id)!;
  const out = live.map((g) => (g === cur ? { ...g, items: g.items.filter((r) => r !== row) } : g));
  const i = out.findIndex((g) => g.id === group.id);
  if (i >= 0) {
    const items = [...out[i]!.items];
    items.splice(Math.min(group.index, items.length), 0, row);
    out[i] = { ...out[i]!, items };
  } else {
    out.push({ id: group.id, title: group.title, state: group.state, items: [row] });
  }
  return out.filter((g) => g.items.length > 0);
}

export function useHeldGroups(live: RowGroup[] | null, key: string, holding: boolean, picked: string | null, own: ReadonlySet<string> = NOBODY, /** Picked by its arrival, not by hand: it goes where it belongs as that becomes known. */ arrived: string | null = null): { groups: RowGroup[]; pending: number; release: () => void } {
  const [shape, setShape] = useState<Shape | null>(null);
  const ref = useRef<RowGroup[] | null>(null);

  // Where the picked row was when it was picked.
  const pin = useRef<{ id: string; key: string; at: { id: string; title?: string; state?: RowGroup["state"]; index: number } } | null>(null);
  if (picked && picked === arrived) pin.current = null;
  else if (!picked || pin.current?.id !== picked || pin.current.key !== key) {
    pin.current = null;
    if (picked && live) {
      const g = live.find((x) => x.items.some((r) => r.id === picked));
      if (g) pin.current = { id: picked, key, at: { id: g.id, title: g.title, state: g.state, index: g.items.findIndex((r) => r.id === picked) } };
    }
  }
  // Arrowing down 13,000 rows must not walk them again: with nothing pinned
  // elsewhere the groups are the very same objects.
  const at = pin.current?.at ?? null;
  const pinned = useMemo(() => (live ? pinRow(live, picked, at) : NONE), [live, picked, at]);
  const kept = holding && shape && shape.key === key && live ? shape : null;
  const held = useMemo(() => (kept && own.size ? adopt(kept, shapeOf(key, pinned), own) : kept), [kept, own, key, pinned]);
  const pending = useMemo(() => (held && live ? moves(held, shapeOf(key, pinned)) : 0), [held, live, key, pinned]);
  ref.current = live ? pinned : null;

  useEffect(() => {
    setShape(holding && ref.current ? shapeOf(key, ref.current) : null);
  }, [holding, key]);

  const groups = useMemo(() => (held && pending && live ? refill(held, pinned) : pinned), [held, pending, live, pinned]);
  return { groups, pending, release: () => setShape(ref.current ? shapeOf(key, ref.current) : null) };
}
const NONE: RowGroup[] = [];
const NOBODY: ReadonlySet<string> = new Set();
