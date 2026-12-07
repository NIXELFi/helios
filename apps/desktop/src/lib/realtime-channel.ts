/**
 * One Supabase realtime channel kept open: rebuilt after it fails, with a
 * capped backoff, a fresh session before every rebuild, and an immediate retry
 * when the network or the window comes back. Shared by the PM and vault feeds.
 *
 * Why the session is freshened first (2026-12-07, a user's console): after a
 * laptop sleeps past its access token's expiry, supabase-js keeps the token it
 * last pushed to realtime (TOKEN_REFRESHED calls realtime.setAuth(token), a
 * pinned token), so every rejoin sent the stale JWT and failed with
 * "InvalidJWTToken: Token has expired 31010 seconds ago" until auth's own ticker
 * caught up. getSession() refreshes an expired session and pushes the new token.
 *
 * Why the log is quieter: every retry used to print two lines (the failure, and
 * the CLOSED our own teardown of the old channel caused), so an hour offline
 * filled the console. Now: one line when it drops, one every 20 tries while it
 * stays down, one when it is back.
 */

const BASE_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 30000;
/** While down, say so again every this many tries. */
const REMIND_EVERY = 20;

type Channel = { on: (...a: any[]) => Channel; subscribe: (cb: (status: string, err?: unknown) => void) => unknown };

export interface RealtimeClientLike {
  channel?: (name: string) => any;
  removeChannel?: (ch: any) => unknown;
  auth?: { getSession?: () => Promise<{ data: { session: { access_token?: string } | null } }> };
  realtime?: { setAuth?: (token?: string | null) => unknown };
}

export interface KeepChannelOptions {
  /** Prefix for console lines, e.g. "[pm realtime]". */
  label: string;
  /** The channel's topic name; must be unique per subscriber. */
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

  const teardown = () => {
    if (current != null && typeof c.removeChannel === "function") c.removeChannel(current);
    current = null;
  };

  const connect = () => {
    if (disposed) return;
    teardown();
    // Status from a channel we already replaced (the CLOSED our own
    // removeChannel fires, a late error) is not news.
    const gen = ++generation;
    const ch = opts.build(c.channel!(opts.name) as Channel);
    current = ch.subscribe((status: string, err?: unknown) => {
      if (disposed || gen !== generation) return;
      if (status === "SUBSCRIBED") {
        if (downSince !== null) {
          const secs = Math.round((Date.now() - downSince) / 1000);
          console.info(`${opts.label} connected again after ${attempt} ${attempt === 1 ? "try" : "tries"} (${secs} s)`);
        }
        attempt = 0;
        downSince = null;
        opts.onJoin?.(joined);
        joined = true;
        return;
      }
      if (status !== "CHANNEL_ERROR" && status !== "TIMED_OUT") return;
      const why = [status, describeErr(err)].filter(Boolean).join(" ");
      if (downSince === null) {
        downSince = Date.now();
        console.warn(`${opts.label} connection lost: ${why}. Retrying in the background.`);
      } else if (attempt % REMIND_EVERY === 0) {
        console.warn(`${opts.label} still not connected after ${attempt} tries: ${why}`);
      }
      schedule();
    });
  };

  /** Refresh an expired session before joining, so the join does not carry a stale token. */
  const reconnect = async () => {
    if (disposed) return;
    const getSession = c.auth?.getSession;
    if (typeof getSession === "function") {
      try {
        const { data } = await getSession.call(c.auth);
        const token = data.session?.access_token;
        if (token && typeof c.realtime?.setAuth === "function") await c.realtime.setAuth(token);
      } catch {
        // Offline or auth unreachable: the join below fails and is retried.
      }
    }
    connect();
  };

  const schedule = () => {
    if (timer || disposed) return; // one retry pending at a time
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
    if (disposed || downSince === null) return;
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
