import { useEffect, useSyncExternalStore } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { Countdown } from "../model/countdown";

/**
 * The team's countdowns (pm.project_countdowns), one per car. A tiny table:
 * read whole, read again on any change pushed by realtime, on focus, and every
 * few minutes as a backstop.
 *
 * A server without the table is not an error: `supported` turns false, nothing
 * is shown, nothing is said, and it is asked again only about once an hour, so
 * the countdown appears by itself after the server is updated.
 */

// Whatever useSupabaseClient() returns.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;
type Failed = { code?: string; message?: string } | null | undefined;

export interface CountdownState {
  /** Null until the server answered once. False: it has no such table. */
  supported: boolean | null;
  byProject: ReadonlyMap<string, Countdown>;
}

interface Row { project_id: string; label: string; target_date: string; set_by: string | null; updated_at: string | null }

/**
 * The server is from before this table: PostgREST does not know it (PGRST205),
 * does not expose the schema (PGRST106), or Postgres has no such relation (42P01).
 * Nothing else: a schema cache being rebuilt (PGRST002, a passing 503) is not a missing table.
 */
export const isMissingTable = (e: Failed): boolean => !!e && /^(PGRST205|PGRST106|42P01)$/.test(e.code ?? "");

const ANSWER_MS = 10_000;
const BACKSTOP_MS = 5 * 60_000;
/** A server without the table is asked again this often. */
export const REPROBE_MS = 60 * 60_000;
/** Focus within this long of a good read reads nothing. */
export const FRESH_MS = 30_000;
const RETRY_MS = [5_000, 15_000, 30_000];
const SELECT = "project_id,label,target_date,set_by,updated_at";

const toCountdown = (r: Row): Countdown => ({ projectId: r.project_id, label: r.label, date: String(r.target_date).slice(0, 10), setBy: r.set_by, updatedAt: r.updated_at });

function within<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error("The server did not answer.")), ms);
    Promise.resolve(p).then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e as Error); });
  });
}

let channelSeq = 0;

export class CountdownBook {
  private state: CountdownState = { supported: null, byProject: new Map() };
  private subs = new Set<() => void>();
  private reading: Promise<void> | null = null;
  private again = false;
  private users = 0;
  private stop: (() => void) | null = null;
  /** When the last read answered well, and when the server was last found without the table. */
  private okAt = 0;
  private missingAt = 0;

  constructor(private client: Client) {}

  get = (): CountdownState => this.state;
  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  };
  private set(next: Partial<CountdownState>) {
    this.state = { ...this.state, ...next };
    for (const s of this.subs) s();
  }

  /** Reads the table. Coalesces: one read at a time, one more after it when asked meanwhile. */
  refresh = (): Promise<void> => {
    if (this.state.supported === false && Date.now() - this.missingAt < REPROBE_MS) return Promise.resolve();
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = (async () => {
      try {
        const { data, error } = await within<{ data: Row[] | null; error: Failed }>(this.client.schema("pm").from("project_countdowns").select(SELECT), ANSWER_MS);
        if (error) {
          if (isMissingTable(error)) {
            this.missingAt = Date.now();
            this.set({ supported: false, byProject: new Map() });
          }
          // Anything else: keep what was shown. The next focus or push asks again.
          return;
        }
        this.okAt = Date.now();
        this.set({ supported: true, byProject: new Map((data ?? []).map((r) => [r.project_id, toCountdown(r)])) });
      } catch {
        // Offline or slow: keep what was shown.
      } finally {
        this.reading = null;
        if (this.again) {
          this.again = false;
          void this.refresh();
        }
      }
    })();
    return this.reading;
  };

  /** While someone shows it: reads now, then on pushes, focus and a slow backstop. */
  use = (): (() => void) => {
    this.users += 1;
    if (this.users === 1) this.stop = this.watch();
    return () => {
      this.users -= 1;
      if (this.users === 0) {
        this.stop?.();
        this.stop = null;
      }
    };
  };

  private watch(): () => void {
    let live = true;
    // A read, then the channel once the table is known to be there (also after a re-probe found it).
    const read = () => void this.refresh().then(() => { if (live && this.state.supported === true && !ch) join(); });
    const onFocus = () => { if (Date.now() - this.okAt >= FRESH_MS) read(); };
    window.addEventListener("focus", onFocus);
    const backstop = setInterval(read, BACKSTOP_MS);
    let ch: unknown = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const c = this.client as { channel?: (n: string) => any; removeChannel?: (ch: unknown) => void };
    const join = () => {
      if (!live || typeof c.channel !== "function" || this.state.supported === false) return;
      if (ch && typeof c.removeChannel === "function") c.removeChannel(ch);
      channelSeq += 1;
      ch = c.channel(`pm:countdowns:${channelSeq}`)
        .on("postgres_changes", { event: "*", schema: "pm", table: "project_countdowns" }, () => void this.refresh())
        .subscribe((status: string) => {
          if (!live) return;
          if (status === "SUBSCRIBED") {
            if (attempt > 0) void this.refresh();
            attempt = 0;
          } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && !retry && attempt < RETRY_MS.length) {
            // A server without the table refuses the channel too: a few quiet tries, then focus and the backstop carry it.
            retry = setTimeout(() => { retry = null; join(); }, RETRY_MS[attempt]!);
            attempt += 1;
          }
        });
    };
    read();
    return () => {
      live = false;
      window.removeEventListener("focus", onFocus);
      clearInterval(backstop);
      if (retry) clearTimeout(retry);
      if (ch && typeof c.removeChannel === "function") c.removeChannel(ch);
      ch = null;
    };
  }

  /** Sets the car's countdown. Null when saved, else what to say. */
  async put(projectId: string, label: string, date: string): Promise<string | null> {
    return this.write(this.client.schema("pm").from("project_countdowns").upsert({ project_id: projectId, label: label.trim(), target_date: date }, { onConflict: "project_id" }).select(SELECT));
  }

  /** Removes the car's countdown. Null when done, else what to say. */
  async remove(projectId: string): Promise<string | null> {
    return this.write(this.client.schema("pm").from("project_countdowns").delete().eq("project_id", projectId).select(SELECT));
  }

  private async write(q: PromiseLike<{ data: Row[] | null; error: Failed }>): Promise<string | null> {
    try {
      const { data, error } = await within(q, ANSWER_MS);
      if (error) {
        if (isMissingTable(error)) return "This server has no countdowns yet. Helios needs an update on the server first.";
        if (error.code === "42501" || /row-level security|permission denied/i.test(error.message ?? "")) return "Only admins of the car set the countdown.";
        return error.message ?? "Could not save the countdown.";
      }
      // RLS hides a refused delete or update: nothing came back.
      if (!data || data.length === 0) return "Only admins of the car set the countdown.";
      await this.refresh();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Could not reach the server.";
    }
  }
}

const books = new WeakMap<object, CountdownBook>();
export function countdownBook(client: Client): CountdownBook {
  let b = books.get(client);
  if (!b) books.set(client, (b = new CountdownBook(client)));
  return b;
}

/** The countdown of `projectId`, kept current while `on`. */
export function useCountdown(projectId: string | null, on = true): { supported: boolean | null; countdown: Countdown | null; book: CountdownBook } {
  const client = useSupabaseClient();
  const book = countdownBook(client);
  const state = useSyncExternalStore(book.subscribe, book.get, book.get);
  useEffect(() => (on ? book.use() : undefined), [book, on]);
  return { supported: state.supported, countdown: projectId ? (state.byProject.get(projectId) ?? null) : null, book };
}
