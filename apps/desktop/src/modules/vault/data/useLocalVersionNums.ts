import { useEffect, useMemo, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { FileId } from "./types";

export interface LocalVersionPair {
  fileId: FileId;
  /** The local file's on-disk sha256 (any case; compared case-insensitively). */
  sha256: string;
  /** The file's newest version. A "no version" is asked again when it moves:
   *  bytes that were checked in and replaced meanwhile are one by then. */
  at?: string | null;
}

// PostgREST encodes .in() into the URL, and a proxy refuses a long one. Forty
// pairs are about 4 kB, well under what any of them takes.
const CHUNK = 40;
const AT_ONCE = 3;
/** A request with no answer by then is a failed one: it must not hold its place. */
const GIVE_UP_MS = 20_000;
/** An empty answer older than this is asked again on the next look at the window. */
const EMPTY_MS = 5 * 60_000;
/** Answers land in bursts; whoever draws them draws once. */
const DRAW_MS = 150;
const retryMs = (tries: number): number => Math.min(60_000, 2_000 * 2 ** (tries - 1));

/**
 * Resolve which VAULT VERSION a locally "modified" file's on-disk sha
 * corresponds to (if any), so the UI can show "v12 of v14" instead of a bare
 * "modified" -- versionsMap only carries the LATEST version per file (it's
 * built from each file's embedded `latest` row), so an older local revision
 * can't be named from it; this hook is the extra lookup that names it.
 *
 * Returns a Map keyed `${fileId}:${sha256.toLowerCase()}` to version_num.
 * A missing key means the local sha doesn't match ANY known version of that
 * file (the "edited" case), or the answer hasn't landed yet. Each pair is asked
 * once; answers stay while the set around them changes.
 */
export function useLocalVersionNums(pairs: LocalVersionPair[]): Map<string, number> {
  return useLocalVersionAnswers(pairs).map;
}

export interface LocalVersionAnswers {
  map: Map<string, number>;
  /** Pairs the server has answered about. A pair in here and not in `map` is
   *  not any version of its file; a pair in neither is still being asked. */
  answered: ReadonlySet<string>;
  /** Files whose last try got no answer. They are asked again by themselves. */
  failed: number;
  /** Files not answered yet, the failed ones included. */
  waiting: number;
  /** Ask what failed again now. */
  again: () => void;
}

interface Answer { num: number | null; at: string | null; when: number }
type Row = { file_id: string; version_num: number; sha256: string | null };

/** useLocalVersionNums, plus which pairs have been answered at all. */
export function useLocalVersionAnswers(pairs: LocalVersionPair[]): LocalVersionAnswers {
  const client = useSupabaseClient();
  const [drawn, draw] = useState(0);
  const key = useMemo(() => [...new Set(pairs.map((p) => `${p.fileId}|${p.sha256.toLowerCase()}|${p.at ?? ""}`))].sort().join(","), [pairs]);
  const wanted = useMemo(() => {
    const m = new Map<string, { id: string; sha: string; at: string | null }>();
    if (key) for (const k of key.split(",")) {
      const [id, sha, at] = k.split("|") as [string, string, string];
      m.set(`${id}:${sha}`, { id, sha, at: at || null });
    }
    return m;
  }, [key]);

  const asker = useMemo(() => {
    const answers = new Map<string, Answer>();
    const failed = new Map<string, { tries: number; next: number }>();
    const out = new Set<string>();
    /** Empty answers to ask again. The old answer stands until a new one lands. */
    const due = new Set<string>();
    let want = new Map<string, { id: string; sha: string; at: string | null }>();
    let running = 0;
    let on = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let later: ReturnType<typeof setTimeout> | null = null;
    const has = (k: string): Answer | undefined => {
      const a = answers.get(k);
      return a && (a.num !== null || a.at === (want.get(k)?.at ?? null)) ? a : undefined;
    };
    const show = () => {
      later ??= setTimeout(() => {
        later = null;
        if (on) draw((n) => n + 1);
      }, DRAW_MS);
    };
    const query = async (ids: string[], shas: string[]): Promise<Row[]> => {
      const stop = new AbortController();
      let t: ReturnType<typeof setTimeout> | undefined;
      const gone = new Promise<never>((_, no) => {
        t = setTimeout(() => {
          stop.abort();
          no(new Error("no answer"));
        }, GIVE_UP_MS);
      });
      const q = (client.from("versions") as any).select("file_id,version_num,sha256").in("file_id", ids).in("sha256", shas);
      const res = await Promise.race([q.abortSignal ? q.abortSignal(stop.signal) : q, gone]).finally(() => clearTimeout(t));
      if (!res || res.error) throw new Error(res?.error?.message ?? "no answer");
      return (res.data ?? []) as Row[];
    };
    const ask = async (ks: string[]) => {
      const ps = ks.map((k) => ({ k, ...want.get(k)! }));
      const found = new Map<string, number>();
      const take = (rows: Row[]) => {
        for (const r of rows) {
          if (!r.sha256) continue;
          const k = `${r.file_id}:${r.sha256.toLowerCase()}`;
          found.set(k, Math.max(r.version_num, found.get(k) ?? 0));
        }
      };
      const uniq = (x: string[]) => [...new Set(x)];
      try {
        take(await query(uniq(ps.map((p) => p.id)), uniq(ps.map((p) => p.sha))));
        // Rows from before shas were written in lower case.
        const miss = ps.filter((p) => !found.has(p.k));
        if (miss.length) take(await query(uniq(miss.map((p) => p.id)), uniq(miss.map((p) => p.sha.toUpperCase()))));
        for (const p of ps) {
          answers.set(p.k, { num: found.get(p.k) ?? null, at: p.at, when: Date.now() });
          failed.delete(p.k);
          due.delete(p.k);
        }
      } catch {
        for (const p of ps) {
          const tries = (failed.get(p.k)?.tries ?? 0) + 1;
          failed.set(p.k, { tries, next: Date.now() + retryMs(tries) });
        }
      }
      for (const k of ks) out.delete(k);
      running--;
      if (!on) return;
      show();
      pump();
    };
    const pump = () => {
      if (!on) return;
      if (timer) clearTimeout(timer);
      timer = null;
      const now = Date.now();
      let next = Infinity;
      const ready: string[] = [];
      for (const k of want.keys()) {
        if (out.has(k) || (has(k) && !due.has(k))) continue;
        const f = failed.get(k);
        if (f && f.next > now) next = Math.min(next, f.next);
        else ready.push(k);
      }
      for (let i = 0; running < AT_ONCE && i < ready.length; i += CHUNK) {
        const ks = ready.slice(i, i + CHUNK);
        for (const k of ks) out.add(k);
        running++;
        void ask(ks);
      }
      if (next !== Infinity) timer = setTimeout(pump, Math.max(50, next - now));
    };
    return {
      has,
      failing: (k: string) => failed.has(k),
      want: (w: typeof want) => {
        want = w;
        for (const k of failed.keys()) if (!w.has(k)) failed.delete(k);
        for (const k of due) if (!w.has(k)) due.delete(k);
        pump();
      },
      again: () => {
        for (const f of failed.values()) f.next = 0;
        const old = Date.now() - EMPTY_MS;
        for (const k of want.keys()) {
          const a = has(k);
          if (a && a.num === null && a.when < old) due.add(k);
        }
        pump();
      },
      start: () => {
        on = true;
        pump();
      },
      stop: () => {
        on = false;
        if (timer) clearTimeout(timer);
        if (later) clearTimeout(later);
        timer = later = null;
      },
    };
  }, [client]);

  useEffect(() => {
    asker.start();
    const wake = () => asker.again();
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      asker.stop();
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, [asker]);
  useEffect(() => asker.want(wanted), [asker, wanted]);

  return useMemo(() => {
    const map = new Map<string, number>();
    const answered = new Set<string>();
    const bad = new Set<string>();
    const open = new Set<string>();
    for (const [k, p] of wanted) {
      const a = asker.has(k);
      // Also right after `at` moved, before the asker was told.
      if (a && (a.num !== null || a.at === p.at)) {
        answered.add(k);
        if (a.num !== null) map.set(k, a.num);
      } else {
        open.add(p.id);
        if (asker.failing(k)) bad.add(p.id);
      }
    }
    return { map, answered, failed: bad.size, waiting: open.size, again: asker.again };
    // `drawn`: an answer landed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asker, wanted, drawn]);
}

/** Build the lookup key for a (fileId, sha256) pair, matching the map this
 *  hook returns. Exported so callers don't hand-roll the ":"-join + case fold. */
export function localVersionKey(fileId: FileId, sha256: string): string {
  return `${fileId}:${sha256.toLowerCase()}`;
}
