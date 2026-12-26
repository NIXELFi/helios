import { useCallback, useEffect, useRef, useState } from "react";
import { updateItem, type Item } from "../../../modules/purchasing/lib/api";
import { PRICED, patchBack, totalBy, withTotal } from "../../../modules/purchasing/lib/partCells";
import type { AgoraServices } from "../services";
import { isLost, say, writeText } from "../act";
import { putBack, sameValue, wroteBy, type Back, type Change } from "../undo";
import { VOTED_FIELDS } from "../../../modules/purchasing/lib/partRules";
import { countingVotes } from "../../../modules/purchasing/lib/queue";

export type { Change };
export const NOT_SAVED = "Could not look first, so nothing was saved.";
const field = (row: unknown, k: string): unknown => (row as Record<string, unknown>)[k];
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
  /** What this window last left in each part. */
  const wroteLately = useRef(new Map<string, Record<string, unknown>>());
  /** The last answer for each part, and its place among all answers: one newer than a read is what the part holds. */
  const answers = useRef({ n: 0, of: new Map<string, { n: number; row: object }>() });
  const seq = useRef(1);
  const svc = useRef(a);
  svc.current = a;
  const [, tick] = useState(0);
  useEffect(() => { chains.current.clear(); undo.current = []; wroteLately.current.clear(); answers.current.of.clear(); }, [a.uid]);

  /** `live` is each part as the read before said it, and `asOf` the last answer before that read. */
  const write = useCallback(async (changes: readonly (Change & { live?: Item })[], back: Back[] = [], asOf = answers.current.n): Promise<Sent> => {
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
      let at = c.live ?? c.item, sent = c.patch;
      const mine = before.catch(() => {}).then(() => {
        // An edit queued before this one may have moved the total since.
        const last = answers.current.of.get(c.item.id);
        if (last && last.n > asOf) at = { ...at, ...last.row };
        sent = withTotal(at, c.patch);
        return updateItem(svc.current.client, c.item.id, sent);
      });
      chains.current.set(c.item.id, mine);
      const entryOf = () => ({ item: c.item, patch: patchBack({ ...c.item, total_estimate_cents: at.total_estimate_cents }, sent) });
      try {
        const answer = await mine;
        answers.current.of.set(c.item.id, { n: ++answers.current.n, row: answer ?? {} });
        const entry = entryOf();
        // Another price field was not what the row said: the old estimate does not go with it. The server works it out.
        if (PRICED.some((k) => !(k in c.patch) && k in (answer ?? {}) && !sameValue(field(answer, k), field(c.item, k))) && !("total_estimate_cents" in c.patch)) delete entry.patch.total_estimate_cents;
        back.push({ ...entry, wrote: wroteBy(sent, answer) });
        went.add(c.item.id);
      } catch (e) {
        // No answer: it may have landed, so it can be undone too. Undo looks first.
        if (isLost(e)) back.push({ ...entryOf(), wrote: { ...sent, ...totalBy(at, sent) } });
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
    // The list may be a minute old. A field somebody changed since is left alone and
    // said, and a vote that came in meanwhile is not thrown away unasked.
    let now: Awaited<ReturnType<AgoraServices["read"]>>;
    const asOf = answers.current.n;
    const unmark = () => setPending((m) => {
      const n = new Map(m);
      for (const c of changes) n.delete(c.item.id);
      return n;
    });
    setPending((m) => {
      const n = new Map(m);
      for (const c of changes) n.set(c.item.id, { patch: { ...n.get(c.item.id)?.patch, ...c.patch } });
      return n;
    });
    try {
      now = await svc.current.read();
    } catch {
      unmark();
      say(NOT_SAVED, "error");
      return;
    }
    const live = new Map(now.items.map((i) => [i.id, i]));
    const stopped = changes.filter((c) => {
      const f = live.get(c.item.id) as unknown as Record<string, unknown> | undefined;
      if (!f) return true;
      const row = c.item as unknown as Record<string, unknown>;
      // Two cells of one part in a row: the first one's answer is not somebody else's.
      const mine = wroteLately.current.get(c.item.id) ?? {};
      if (Object.keys(c.patch).some((k) => !sameValue(f[k], row[k]) && !sameValue(f[k], c.patch[k]) && !(k in mine && sameValue(f[k], mine[k])))) return true;
      const votes = (i: Change["item"], xs: typeof now.approvals) => (i.status === "READY" ? countingVotes(i, xs, svc.current.rule).length : 0);
      return Object.keys(c.patch).some((k) => VOTED_FIELDS.has(k)) && votes(live.get(c.item.id)!, now.approvals) > votes(c.item, svc.current.pur.approvals);
    });
    if (stopped.length) {
      await svc.current.reload();
      unmark();
      say(`${stopped.map((c) => c.item.title).slice(0, 3).join(", ")}${stopped.length > 3 ? ` and ${stopped.length - 3} more` : ""} changed just now, or got a vote. Nothing was saved: look again.`, "error");
      return;
    }
    // The estimate as the server has it now: an undo puts that one back.
    const { went, error } = await write(changes.map((c) => ({ ...c, live: live.get(c.item.id)!, item: { ...c.item, total_estimate_cents: live.get(c.item.id)!.total_estimate_cents } })), back, asOf);
    for (const b of back) wroteLately.current.set(b.item.id, { ...wroteLately.current.get(b.item.id), ...b.wrote });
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
