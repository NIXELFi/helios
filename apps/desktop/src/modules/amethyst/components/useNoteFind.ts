import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { tokenize } from "../data/searchIndex";

/** What to mark for a query: the whole phrase first, then its words. */
export function hlTerms(q: string): string[] {
  const words = tokenize(q);
  const phrase = q.toLowerCase().replace(/\s+/g, " ").trim();
  return phrase.includes(" ") ? [phrase, ...words] : words;
}

/**
 * The marks of a term in a rendered note: how many, which one, and going from
 * one to the next. `html` re-runs it when figures load and the page reflows.
 */
export function useNoteFind(p: { scroll: RefObject<HTMLElement>; content: RefObject<HTMLElement>; html: string; term: string; noteId: string; smooth?: boolean }) {
  const { scroll, content, html, term, noteId } = p;
  const [count, setCount] = useState(0);
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  const follow = useRef(true);

  // Jump to the first match when the term or the note changes.
  useEffect(() => {
    setIndex(0);
    indexRef.current = 0;
    follow.current = true;
  }, [term, noteId]);

  const marks = useCallback((): HTMLElement[] => {
    const root = content.current;
    if (!root) return [];
    const phrase = Array.from(root.querySelectorAll<HTMLElement>("mark.kb-phrase"));
    return phrase.length ? phrase : Array.from(root.querySelectorAll<HTMLElement>("mark.kb-search-hit"));
  }, [content]);

  const smooth = p.smooth ?? true;
  const jump = useCallback(
    (delta: number) => {
      follow.current = false;
      const all = marks();
      if (all.length === 0) return;
      const i = (((indexRef.current + delta) % all.length) + all.length) % all.length;
      all.forEach((mk, j) => mk.classList.toggle("kb-search-current", j === i));
      indexRef.current = i;
      setIndex(i);
      all[i]?.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    },
    [marks, smooth],
  );

  // Recompute + keep the current match centered as embeds reflow the page.
  useEffect(() => {
    if (!term) {
      setCount(0);
      return;
    }
    const all = marks();
    setCount(all.length);
    if (all.length === 0) return;
    const i = Math.min(indexRef.current, all.length - 1);
    all.forEach((mk, j) => mk.classList.toggle("kb-search-current", j === i));
    if (follow.current) all[i]?.scrollIntoView?.({ block: "center" });
  }, [html, term, marks]);

  // Stop auto-centering once the user scrolls.
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const off = () => {
      follow.current = false;
    };
    el.addEventListener("wheel", off, { passive: true });
    return () => el.removeEventListener("wheel", off);
  }, [scroll]);

  return { count, index, jump };
}

/** Reports the heading at the top of the reader. */
export function useScrollSpy(p: { scroll: RefObject<HTMLElement>; content: RefObject<HTMLElement>; html: string; onHeading?: (slug: string | null) => void; edge?: number }): void {
  const { scroll, content, html, onHeading, edge = 90 } = p;
  useEffect(() => {
    const root = scroll.current;
    const body = content.current;
    if (!root || !body || !onHeading) return;
    const heads = Array.from(body.querySelectorAll<HTMLElement>(".kb-h[id]"));
    if (heads.length === 0) {
      onHeading(null);
      return;
    }
    const compute = () => {
      let best: string | null = heads[0]?.id ?? null;
      for (const h of heads) {
        if (h.getBoundingClientRect().top - root.getBoundingClientRect().top <= edge) best = h.id;
        else break;
      }
      onHeading(best);
    };
    compute();
    root.addEventListener("scroll", compute, { passive: true });
    return () => root.removeEventListener("scroll", compute);
  }, [html, onHeading, scroll, content, edge]);
}
