/**
 * One Supabase realtime channel kept open: a fresh session as soon as it
 * fails, a rebuild with a capped backoff if it does not come back by itself, and
 * an immediate retry when the network or the window comes back. Shared by the
 * PM and vault feeds.
 *
 * Why the session is freshened (2026-12-07, a user's console): after a laptop
 * slept past its access token's expiry, supabase-js kept the token it last
 * pinned on realtime (TOKEN_REFRESHED calls realtime.setAuth(token)), so every
 * rejoin sent the stale JWT ("InvalidJWTToken: Token has expired 31010 seconds
 * ago") until auth's own ticker caught up. getSession() refreshes an expired
 * session, and the TOKEN_REFRESHED it emits pins the new token on realtime and
 * on every joined channel. Nothing here pins a token itself: one read just
 * before a sign-out would pin it again after.
 *
 * Why each rebuild gets its own topic: realtime-js hands back an existing
 * channel for a topic, and removeChannel() leaves asynchronously. A rebuild on
 * the same topic could get the channel that is still leaving, whose subscribe()
 * does nothing; once it left, no status ever came and the feed was dead.
 *
 * Why the log is quieter: every retry used to print two lines (the failure, and
 * the CLOSED our own teardown of the old channel caused). Now: one line when it
 * drops, one every 20 rebuilds while it stays down, one when it is back.
 */

const BASE_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 30000;
/** While down, say so again every this many rebuilds. */
const REMIND_EVERY = 20;
/** A getSession that does not answer (a stuck auth lock) does not hold the retries. */
const SESSION_TIMEOUT_MS = 5000;

type Channel = { on: (...a: any[]) => Channel; subscribe: (cb: (status: string, err?: unknown) => void) => unknown };

export interface RealtimeClientLike {
  channel?: (name: string) => any;
  removeChannel?: (ch: any) => unknown;
  auth?: { getSession?: () => Promise<unknown> };
}

export interface KeepChannelOptions {
  /** Prefix for console lines, e.g. "[pm realtime]". */
  label: string;
  /** The channel's topic name; must be unique per subscriber. A rebuild adds a suffix. */
  name: string;
  /** Register the channel's handlers. Return the channel. */
  build: (ch: Channel) => Channel;
  /** Called on every join; `again` is false the first time. */
  onJoin?: (again: boolean) => void;
}

const describeErr = (err: unknown): string => {
  if (!err) return "";
  if (err instanceof Error) return err.message;
  if (typeof err === "object" && err && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
};

/** Open the channel and keep it open. Returns a teardown. No-op without a realtime API. */
export function keepChannel(clientIn: unknown, opts: KeepChannelOptions): () => void {
  const c = clientIn as RealtimeClientLike;
  if (typeof c.channel !== "function") return () => {};

  let attempt = 0;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let current: unknown = null;
  let disposed = false;
  let joined = false;
  let downSince: number | null = null;
  let reminded = 0;
  let reconnecting = false;

  const teardown = () => {
    if (current != null && typeof c.removeChannel === "function") void c.removeChannel(current);
    current = null;
  };

  /** Refresh an expired session; its TOKEN_REFRESHED pins the new token on realtime. */
  const freshen = async () => {
    const getSession = c.auth?.getSession;
    if (typeof getSession !== "function") return;
    try {
      await Promise.race([getSession.call(c.auth), new Promise((r) => setTimeout(r, SESSION_TIMEOUT_MS))]);
    } catch {
      // Offline or auth unreachable: the join fails and is retried.
    }
  };

  const connect = () => {
    if (disposed) return;
    // Status from a channel we already replaced (the CLOSED our own
    // removeChannel fires, a late error) is not news. Counted first: that
    // CLOSED can come before removeChannel returns.
    const gen = ++generation;
    teardown();
    const ch = opts.build(c.channel!(gen === 1 ? opts.name : `${opts.name}:${gen}`) as Channel);
    current = ch.subscribe((status: string, err?: unknown) => {
      if (disposed || gen !== generation) return;
      if (status === "SUBSCRIBED") {
        // realtime-js rejoins a channel by itself: a rebuild still pending would tear down a live one.
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (downSince !== null) {
          const secs = Math.round((Date.now() - downSince) / 1000);
          console.info(`${opts.label} connected again (${secs} s)`);
        }
        attempt = 0;
        reminded = 0;
        downSince = null;
        opts.onJoin?.(joined);
        joined = true;
        return;
      }
      // CLOSED here is the server's doing, and realtime-js does not join a closed channel again.
      if (status !== "CHANNEL_ERROR" && status !== "TIMED_OUT" && status !== "CLOSED") return;
      const why = [status, describeErr(err)].filter(Boolean).join(" ");
      if (downSince === null) {
        downSince = Date.now();
        console.warn(`${opts.label} connection lost: ${why}. Retrying in the background.`);
        // The library's own rejoin (1 s, 2 s, 5 s...) should carry a good token.
        void freshen();
      } else if (attempt >= reminded + REMIND_EVERY) {
        reminded = attempt;
        console.warn(`${opts.label} still not connected after ${attempt} tries: ${why}`);
      }
      schedule();
    });
  };

  const reconnect = async () => {
    if (disposed || reconnecting) return;
    reconnecting = true;
    try {
      await freshen();
    } finally {
      reconnecting = false;
    }
    if (disposed) return;
    connect();
  };

  const schedule = () => {
    if (timer || disposed || reconnecting) return; // one retry pending at a time
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
    attempt += 1;
    timer = setTimeout(() => {
      timer = null;
      // Offline: skip the attempt (the "online" event retries at once). Still
      // ticking, because onLine can read false behind some VPNs.
      if (typeof navigator !== "undefined" && navigator.onLine === false) return schedule();
      void reconnect();
    }, delay);
  };

  /** Network back, or the window shown after a sleep: retry now if it is down. */
  const wake = () => {
    if (disposed || downSince === null || reconnecting) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    attempt += 1;
    void reconnect();
  };
  const hasWindow = typeof window !== "undefined" && typeof window.addEventListener === "function";
  if (hasWindow) {
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
  }

  connect();

  return () => {
    disposed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (hasWindow) {
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    }
    teardown();
  };
}
