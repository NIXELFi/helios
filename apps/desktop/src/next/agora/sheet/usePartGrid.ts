import { useCallback, useEffect, useRef, useState } from "react";
import { updateItem } from "../../../modules/purchasing/lib/api";
import { patchBack } from "../../../modules/purchasing/lib/partCells";
import type { AgoraServices } from "../services";
import { isLost, say, writeText } from "../act";
import { putBack, wroteBy, type Back, type Change } from "../undo";

export type { Change };
interface Pending { patch: Record<string, unknown> }
interface Sent { went: ReadonlySet<string>; error: string | null }
interface Entry { id: number; back: readonly Back[] }

/**
 * Saves from the sheet. One queue per part, so a second cell typed while the
 * first is on its way waits for it. A typed value is drawn dimmed until the
 * server answered; a refused one goes back to what it was, with the sentence.
 */
/** `onBack` gets the parts an undo put back: the ring goes where they are. */
export function usePartGrid(a: AgoraServices, onBack?: (ids: ReadonlySet<string>) => void) {
  const shown = useRef(onBack);
  shown.current = onBack;
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(new Map());
  const chains = useRef(new Map<string, Promise<unknown>>());
  const undo = useRef<Entry[]>([]);
  const seq = useRef(1);
  const svc = useRef(a);
  svc.current = a;
  const [, tick] = useState(0);
  useEffect(() => { chains.current.clear(); undo.current = []; }, [a.uid]);

  const write = useCallback(async (changes: readonly Change[], back: Back[] = []): Promise<Sent> => {
    setPending((m) => {
      const n = new Map(m);
      for (const c of changes) n.set(c.item.id, { patch: { ...n.get(c.item.id)?.patch, ...c.patch } });
      return n;
    });
    const went = new Set<string>();
    let error: string | null = null;
    // Several parts: one at a time, and the first refusal stops the rest.
    for (const c of changes) {
      const before = chains.current.get(c.item.id) ?? Promise.resolve();
      const mine = before.catch(() => {}).then(() => updateItem(svc.current.client, c.item.id, c.patch));
      chains.current.set(c.item.id, mine);
      const entry = { item: c.item, patch: patchBack(c.item, c.patch) };
      try {
        back.push({ ...entry, wrote: wroteBy(c.patch, await mine) });
        went.add(c.item.id);
      } catch (e) {
        // No answer: it may have landed, so it can be undone too. Undo looks first.
        if (isLost(e)) back.push({ ...entry, wrote: c.patch });
        error = `${c.item.code}: ${writeText(e)}`;
        break;
      }
    }
    await svc.current.reload();
    setPending((m) => {
      const n = new Map(m);
      for (const c of changes) n.delete(c.item.id);
      return n;
    });
    return { went, error };
  }, []);

  /** Exactly the named edit, or the last one. */
  const undoOne = useCallback((id?: number): void => {
    const e = id === undefined ? undo.current[undo.current.length - 1] : undo.current.find((x) => x.id === id);
    if (!e) return;
    void putBack(e.back, async (changes) => {
      const r = await write(changes);
      if (r.went.size) shown.current?.(r.went);
      return r;
    }, (rest) => {
      undo.current = undo.current.flatMap((x) => (x.id !== e.id ? [x] : rest.length ? [{ ...x, back: rest }] : []));
      tick((t) => t + 1);
    });
  }, [write]);

  const send = useCallback(async (changes: readonly Change[], label: string, o: { undoable?: boolean } = {}): Promise<void> => {
    if (!changes.length) return;
    const back: Back[] = [];
    const { went, error } = await write(changes, back);
    let action;
    if (back.length && o.undoable !== false) {
      const id = seq.current++;
      undo.current = [...undo.current.slice(-49), { id, back }];
      action = { label: "Undo", run: () => undoOne(id) };
    }
    tick((t) => t + 1);
    if (error) say(changes.length > 1 ? `Changed ${went.size} of ${changes.length}, then ${error}` : error, "error", went.size ? action : undefined);
    else say(label, "plain", action);
  }, [write, undoOne]);

  return { pending, send, undoLast: () => undoOne(), canUndo: undo.current.length > 0, busy: pending.size > 0 };
}
