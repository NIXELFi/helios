import { useEffect, useRef, useState } from "react";
import type { MathChannel } from "../math-channels";

/** Field edits are committed this long after the last change (or at once on
 *  blur, close and structural changes). Every commit re-evaluates math across
 *  all loaded runs, so committing per keystroke froze the app on big logs. */
export const MATH_COMMIT_DEBOUNCE_MS = 400;

/**
 * A local draft of the math channels, so typing stays instant. A change from
 * outside (anything but our own last commit) replaces it; unmounting commits it.
 */
export function useMathDraft(committed: MathChannel[], commit: (next: MathChannel[]) => void) {
  const [channels, setDraft] = useState<MathChannel[]>(committed);
  const draftRef = useRef(channels);
  const lastCommittedRef = useRef(committed);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (committed !== lastCommittedRef.current) {
      lastCommittedRef.current = committed;
      draftRef.current = committed;
      setDraft(committed);
    }
  }, [committed]);
  function flush() {
    if (timerRef.current === null) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    lastCommittedRef.current = draftRef.current;
    commitRef.current(draftRef.current);
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  function change(next: MathChannel[], immediate = false) {
    draftRef.current = next;
    setDraft(next);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flushRef.current(), MATH_COMMIT_DEBOUNCE_MS);
    if (immediate) flush();
  }
  return { channels, change, flush };
}

/** Channel ids that are not bare identifiers are wrapped for the parser. */
export const formatRefForExpr = (id: string): string => (/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(id) ? id : `[${id}]`);
