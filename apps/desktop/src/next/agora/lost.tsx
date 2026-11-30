import { useEffect, useRef, useState } from "react";
import { Button, isUnreached } from "../kit";
import { LOST, errText } from "./act";

/**
 * Adding something carries no id of ours: pressing Save again after a lost
 * answer could add it twice. So the key is closed until the list was read again
 * and shows whether it arrived. Kept outside the form: closing it changes nothing.
 */
interface Sent<T, K> { had: ReadonlySet<K>; what: T }
const open = new Map<string, Sent<unknown, unknown>>();
export const NOT_THERE = "It is not on the list. You can send it again.";
export const resetLost = (): void => open.clear();

export function useLost<T, K extends string | number>(key: string, o: { look: (sent: Sent<T, K>) => Promise<K | null>; found: (id: K, what: T) => void }) {
  const [lost, setLost] = useState(() => open.has(key));
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const clear = () => { open.delete(key); if (alive.current) { setLost(false); setText(null); } };
  const look = async () => {
    const sent = open.get(key) as Sent<T, K> | undefined;
    if (!sent || busy) return;
    setBusy(true);
    try {
      const id = await o.look(sent);
      clear();
      if (id === null) { if (alive.current) setText(NOT_THERE); } else o.found(id, sent.what);
    } catch (e) {
      if (alive.current) setText(isUnreached(e instanceof Error ? e.message : String(e)) ? "Still no answer. Nothing was sent again." : errText(e));
    } finally { if (alive.current) setBusy(false); }
  };
  // The network is back: look by itself. Sending is never by itself.
  const lookNow = useRef(look);
  lookNow.current = look;
  useEffect(() => {
    if (!lost) return;
    const on = () => void lookNow.current();
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [lost]);
  return {
    lost,
    /** Under the form: what is known now. */
    text: text ?? (lost ? LOST : null),
    /** After a send. True when its answer was lost. */
    took: (r: true | string, had: ReadonlySet<K>, what: T): boolean => {
      if (r !== LOST) return false;
      open.set(key, { had, what });
      if (alive.current) { setLost(true); setText(null); }
      return true;
    },
    clear,
    /** In the place of the key that would send it again. */
    button: <Button busy={busy} testId="look-again" onClick={() => void look()}>Look again</Button>,
  };
}
export const ids = <K,>(xs: readonly { id: K }[]): ReadonlySet<K> => new Set(xs.map((x) => x.id));
