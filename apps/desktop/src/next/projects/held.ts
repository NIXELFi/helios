import { useMemo, useRef, useState } from "react";
import { usePmStore } from "@pm/lib/pmStore";
import type { TaskGroup } from "./model/tasks";

/** How many rows would move, come or go. */
export function heldChanges(a: readonly TaskGroup[], b: readonly TaskGroup[]): number {
  const place = (g: readonly TaskGroup[]) => {
    const m = new Map<string, string>();
    for (const x of g) x.tasks.forEach((t, i) => m.set(t.id, `${x.id}:${i}`));
    return m;
  };
  const p = place(a);
  const q = place(b);
  let n = 0;
  const groupOf = (s: string) => s.slice(0, s.lastIndexOf(":"));
  for (const [id, at] of q) if (!p.has(id) || groupOf(p.get(id)!) !== groupOf(at)) n += 1;
  for (const id of p.keys()) if (!q.has(id)) n += 1;
  if (n) return n;
  // Only the order inside a group changed: count what is out of place.
  for (const [id, at] of q) if (p.get(id) !== at) n += 1;
  return n;
}

/**
 * Other people's changes do not move rows under the hand: while the pointer is
 * in the list its order and members stay, and only its values follow. My own
 * writes, a filter, a sort or another scope (`key`) settle it at once.
 */
export function useHeldGroups(live: readonly TaskGroup[], key: string): { groups: readonly TaskGroup[]; pending: number; release: () => void; bind: { onPointerEnter: () => void; onPointerLeave: () => void } } {
  const epoch = usePmStore((s) => s.writeEpoch);
  const [inside, setInside] = useState(false);
  const [, bump] = useState(0);
  const held = useRef<{ groups: readonly TaskGroup[]; key: string; epoch: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const h = held.current;
  if (!h || !inside || h.key !== key || h.epoch !== epoch) held.current = { groups: live, key, epoch };
  const groups = held.current!.groups;
  const pending = useMemo(() => (groups === live ? 0 : heldChanges(groups, live)), [groups, live]);
  if (pending === 0 && groups !== live) held.current = { groups: live, key, epoch };
  return {
    groups: held.current!.groups,
    pending,
    release: () => {
      held.current = { groups: live, key, epoch };
      bump((n) => n + 1);
    },
    bind: {
      onPointerEnter: () => {
        clearTimeout(timer.current);
        setInside(true);
      },
      onPointerLeave: () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setInside(false), 2000);
      },
    },
  };
}
