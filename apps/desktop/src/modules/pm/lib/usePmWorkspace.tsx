import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useSupabaseClientOrNull, useUser, type SupabaseClient } from "@helios/auth";
import { useThrottledFocus } from "../../../lib/use-throttled-focus";
import {
  buildWorkspace,
  fetchTaskRowsByIds,
  fetchWorkspaceRaw,
  type RawWorkspace,
  type Workspace,
} from "./data";
import { advancePmCursor, applyPmEvents, pmEventFrom, spliceTaskRows, type PmEvent } from "./pm-apply";
import { fetchPmCursor, pmCursorChanged, type PmCursor } from "./workspace-cursor";
import { subscribePmRealtime, type PmRealtimeEvent } from "./pm-realtime";
import { loadSnapshotWithMeta, saveSnapshot } from "./workspace-snapshot";
import { readPersistedActiveProject, usePmStore } from "./pmStore";

// The PM workspace lifecycle: load, cache, realtime, probe, backstop, focus,
// hidden buffering and reload. It used to live inside PmModule, which meant the
// workspace only existed while PM was mounted. It is the same code; PmModule is
// now one caller and the next UI's Projects provider is the other. Exactly one
// of them may be mounted at a time (two would open two realtime channels and
// hydrate twice): the Shell's `ui` pref decides which, and a second mount says
// so in the console.

// Cheap task-change probe cadence — keeps task churn feeling live (~20s)
// without re-pulling the whole workspace every cycle.
const PM_PROBE_MS = 20_000;
// Slow full re-hydrate backstop. The cheap probe only tracks tasks/activity, so
// this catches the long tail (milestone/vendor/event/page edits, which have no
// cheap change signal) while PM is on screen but idle. Realtime is the live
// path for all of those tables, so this really is a backstop — at 3 minutes it
// was re-pulling the whole workspace 20 times an hour per idle client for
// nothing (load audit 2026-09-09). It only ticks while PM is live.
const PM_BACKSTOP_MS = 600_000;
// Nobody has touched the window for this long: the two timers slow down. They
// do not stop and realtime still applies, so a screen left on the wall stays
// current. The first input after it catches up at once.
const PM_IDLE_MS = 600_000;
const PM_IDLE_PROBE_MS = 300_000;
const PM_IDLE_BACKSTOP_MS = 3_600_000;
const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "focus"] as const;
// Coalesce a burst of realtime events (e.g. a multi-row edit, or tasks +
// task_subteams firing together) into one re-hydrate. Short enough to still feel
// instant.
const PM_REALTIME_DEBOUNCE_MS = 150;
// Persisting the cold-launch snapshot means JSON.stringify-ing the whole
// workspace. At one write per applied event that is pure jank, so writes are
// trailing-debounced and flushed on unmount.
const PM_SNAPSHOT_DEBOUNCE_MS = 2_000;
// How many realtime events to buffer while PM is off screen. Past this, replaying
// them is no cheaper than one full pull, so we stop buffering and mark the
// workspace stale (the re-activation effect then refreshes).
const PM_HIDDEN_EVENT_CAP = 50;

// Default project when the user has no persisted selection: the newest season
// by NATURAL name order ("SDM27" beats "SDM26", and a future "SDM28" will beat
// both) — DB row order put SDM26 first, which is how new users ended up
// creating tasks in last year's project. A persisted selection always wins.
function defaultProjectId(projects: ReadonlyArray<{ id: string; name: string }>): string {
  if (projects.length === 0) return "";
  return [...projects].sort((a, b) =>
    b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: "base" }),
  )[0]!.id;
}


/** What the views can say about the data they are drawing. */
export interface PmWorkspaceState {
  phase: "loading" | "ready" | "error";
  /** Why the last pull failed. Set while `phase` is "error", or beside cached data whose refresh failed. */
  error: string | null;
  /** Is what is on screen this launch's network answer, or the last launch's snapshot? */
  source: "cache" | "network";
  /** When the snapshot on screen was saved (only while `source` is "cache"). */
  cachedAt: string | null;
  /** Last time the server answered, ms. */
  lastSyncAt: number | null;
  /** Since when it has not answered, ms. Null while it does. */
  offlineSince: number | null;
  /** Pull everything again now. After a failed cold start this starts over. */
  refresh(): void;
}

const IDLE: PmWorkspaceState = {
  phase: "loading",
  error: null,
  source: "cache",
  cachedAt: null,
  lastSyncAt: null,
  offlineSince: null,
  refresh: () => {},
};

let shared: PmWorkspaceState = IDLE;
const subscribers = new Set<() => void>();
function put(patch: Partial<PmWorkspaceState>): void {
  let moved = false;
  for (const k of Object.keys(patch) as (keyof PmWorkspaceState)[]) {
    if (!Object.is(shared[k], patch[k])) moved = true;
  }
  if (!moved) return;
  shared = { ...shared, ...patch };
  for (const s of subscribers) s();
}
const subscribe = (cb: () => void) => {
  subscribers.add(cb);
  return () => void subscribers.delete(cb);
};
const read = () => shared;

/** The workspace's state, from anywhere. There is one workspace per window. */
export function usePmWorkspaceState(): PmWorkspaceState {
  return useSyncExternalStore(subscribe, read, read);
}
export const readPmWorkspaceState = read;

function answered(): void {
  put({ lastSyncAt: Date.now(), offlineSince: null, error: null });
}
function unanswered(e: unknown): void {
  put({ offlineSince: shared.offlineSince ?? Date.now(), error: e instanceof Error ? e.message : String(e) });
}

// A pull that began before a local write finished describes the past. Adopting
// it paints the edit away on screen until the next pull (BUGS-pm B10). The
// background refresh has always skipped such a pull; the first load and the
// forced reload cannot skip, so they wait for the writes and pull again.
const SETTLE_WAIT_MS = 10_000;
const SETTLE_TRIES = 4;
function writesDrained(): Promise<void> {
  if (usePmStore.getState().inFlightWrites === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsub();
      resolve();
    };
    // A write that never answers must not hold the screen forever.
    const timer = setTimeout(done, SETTLE_WAIT_MS);
    const unsub = usePmStore.subscribe((s) => {
      if (s.inFlightWrites === 0) done();
    });
  });
}
async function fetchSettled(c: SupabaseClient, still: () => boolean): Promise<RawWorkspace> {
  for (let attempt = 1; ; attempt++) {
    const before = usePmStore.getState().writeEpoch;
    const raw = await fetchWorkspaceRaw(c);
    const now = usePmStore.getState();
    if (!still() || attempt >= SETTLE_TRIES) return raw;
    if (now.inFlightWrites === 0 && now.writeEpoch === before) return raw;
    await writesDrained();
  }
}

let mounted = 0;

export interface PmWorkspaceOptions {
  client: SupabaseClient | null;
  /** Null: signed out, nothing runs. */
  userId: string | null;
  /** A place that shows PM data is on screen and the window is visible. */
  live: boolean;
}

/** Runs the lifecycle for as long as it is mounted. Mount it once. */
export function usePmWorkspace({ client, userId, live }: PmWorkspaceOptions): PmWorkspaceState {
  useEffect(() => {
    mounted += 1;
    if (mounted > 1) console.error("pm: the workspace is mounted twice; two realtime channels are open");
    return () => {
      mounted -= 1;
    };
  }, []);

  // Callers pass the user's ID, NOT the user object — the same
  // hazard useMyRole (AuthShell) already guards. onAuthStateChange hands the
  // provider a fresh `user` object on every benign event (incl. the ~hourly
  // TOKEN_REFRESHED), and depending on `user` would re-run both effects: the
  // first would re-`hydrateFrom(loadSnapshot(...))` mid-session, replacing the
  // whole store from a possibly-stale localStorage snapshot (visibly reverting
  // recent edits and desynchronising any in-flight rollback pre-image), and the
  // second would tear down and re-subscribe the realtime channel + both
  // intervals. Neither effect body needs anything from `user` but its id.
  // "Is PM the module on screen, in a visible window?" The Shell keeps every
  // visited module mounted, so without this a backgrounded PM kept probing and
  // full-refreshing forever. Mirrored into a ref so the long-lived effect below
  // reads the current value without re-subscribing realtime on every flip.
  const liveRef = useRef(live);
  liveRef.current = live;
  // Set when PM is not live and the buffered events below can't carry the
  // change (the buffer overflowed): don't re-pull in the background, just
  // remember the workspace moved and do ONE full refresh on return.
  const staleWhileHiddenRef = useRef(false);
  // Realtime events that arrived while PM was off screen, replayed through the
  // incremental path on return so a background module costs zero requests while
  // hidden and (usually) one on the way back.
  const hiddenEventsRef = useRef<PmEvent[]>([]);
  // The last raw rows the server gave us, with the store's writeEpoch at the
  // moment they were adopted. Keeping them lets a teammate's edit be applied
  // locally (applyPmEvents → buildWorkspace) instead of re-pulling the whole
  // workspace on every event — the load audit measured ~1,650 of those full
  // pulls a day.
  //
  // Null until the first NETWORK load resolves: a cold launch paints from the
  // built snapshot, which cannot be un-built, so the incremental path falls
  // back to a full refresh while this is null. The epoch is the other half of
  // that safety: writes to the UNPUBLISHED pm tables (vendors, subsystems,
  // projects, build records) never echo over realtime, so once the store has
  // committed one, rebuilding from these rows would silently revert it —
  // a moved epoch means "re-pull once before trusting the cache again".
  const rawRef = useRef<{ raw: RawWorkspace; epoch: number } | null>(null);
  // The refresh effect publishes its three entry points here so the
  // re-activation effect and the focus handler can reach them.
  const probeRef = useRef<(() => Promise<void>) | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);
  const applyEventsRef = useRef<((events: PmEvent[]) => void) | null>(null);
  const firstRef = useRef<(() => void) | null>(null);

  // Trailing-debounced snapshot write, shared by every path that produces a
  // workspace. flushSnapshot() runs it immediately (unmount) so the cold-launch
  // cache is never left behind by a pending timer.
  const snapshotRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    pending: { ws: Workspace; uid: string } | null;
  }>({ timer: null, pending: null });
  const flushSnapshot = () => {
    const s = snapshotRef.current;
    if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
    }
    const pending = s.pending;
    s.pending = null;
    if (pending) void saveSnapshot(pending.ws, pending.uid, new Date().toISOString());
  };
  const saveSnapshotDebounced = (ws: Workspace, uid: string) => {
    const s = snapshotRef.current;
    s.pending = { ws, uid };
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      s.timer = null;
      flushSnapshot();
    }, PM_SNAPSHOT_DEBOUNCE_MS);
  };
  useEffect(() => flushSnapshot, []);

  // Window focus used to force a FULL workspace pull, on every alt-tab, with no
  // throttle. The cheap probe detects task churn and the backstop covers the
  // long tail, so a returning user costs one small request at most every 15 s.
  useThrottledFocus(() => {
    void probeRef.current?.();
  }, 15_000);

  // Catch up when PM comes back on screen (module re-activated, or the window
  // un-hidden): replay whatever realtime buffered while we were away (0 or 1
  // request), a cheap probe if nothing arrived, and a full refresh only if the
  // buffer overflowed.
  const wasLiveRef = useRef(live);
  useEffect(() => {
    const wasLive = wasLiveRef.current;
    wasLiveRef.current = live;
    if (!live || wasLive) return;
    const buffered = hiddenEventsRef.current;
    hiddenEventsRef.current = [];
    const stale = staleWhileHiddenRef.current;
    staleWhileHiddenRef.current = false;
    const applyEvents = applyEventsRef.current;
    if (stale || (buffered.length > 0 && !applyEvents)) {
      refreshRef.current?.();
    } else if (buffered.length > 0 && applyEvents) {
      applyEvents(buffered);
    } else {
      void probeRef.current?.();
    }
  }, [live]);

  useEffect(() => {
    if (!client || !userId) return;
    const c = client;
    const uid = userId;
    let active = true;
    put({ ...IDLE });

    const hydrateFrom = (ws: Workspace) => {
      const persisted = readPersistedActiveProject(uid);
      const activeProjectId =
        persisted && ws.projectData[persisted] ? persisted : defaultProjectId(ws.projects);
      usePmStore.getState().hydrate({
        projects: ws.projects,
        projectData: ws.projectData,
        activeProjectId,
        currentUserId: uid,
        baselineOrg: ws.baselineOrg,
        roles: ws.roles,
        client: c,
      });
    };

    // Expose an authoritative, awaitable full reload to the store so a
    // server-backed create (createProject → the admin-only RPC) can re-pull the
    // whole workspace the moment it commits — reusing this exact loadWorkspace +
    // hydrate path rather than a separate one. It must never be
    // silently skipped, so instead of refresh()'s skip it waits for in-flight
    // writes and pulls again (fetchSettled). saveSnapshot keeps the cold-launch
    // cache current.
    usePmStore.getState().registerReloadWorkspace(async () => {
      const raw = await fetchSettled(c, () => active);
      const ws = buildWorkspace(raw);
      rawRef.current = { raw, epoch: usePmStore.getState().writeEpoch };
      hydrateFrom(ws);
      saveSnapshotDebounced(ws, uid);
      put({ phase: "ready", source: "network", cachedAt: null });
      answered();
    });

    // 1. Stale-while-revalidate: paint instantly from the cached snapshot so PM
    //    cold-launch shows the last workspace at once instead of a spinner.
    //    The read takes a moment: what the server said meanwhile is never painted over.
    let painted = false;
    const paint = loadSnapshotWithMeta(uid).then((snap) => {
      if (!active || !snap || rawRef.current) return;
      painted = true;
      hydrateFrom(snap.workspace);
      put({ phase: "ready", source: "cache", cachedAt: snap.savedAt });
    });

    // 2. Revalidate from the network, then refresh the cache for next launch.
    const first = async () => {
      try {
        const raw = await fetchSettled(c, () => active);
        if (!active) return;
        const ws = buildWorkspace(raw);
        rawRef.current = { raw, epoch: usePmStore.getState().writeEpoch };
        hydrateFrom(ws);
        saveSnapshotDebounced(ws, uid);
        put({ phase: "ready", source: "network", cachedAt: null });
        answered();
      } catch (e) {
        if (!active) return;
        // Already painted from cache → keep it rather than wiping the screen on
        // a transient failure. Only hard-error on a cold start with no cache.
        unanswered(e);
        await paint;
        if (active && !painted) put({ phase: "error" });
      }
    };
    firstRef.current = () => {
      put({ phase: "loading", error: null });
      void first();
    };
    void first();
    return () => {
      active = false;
      firstRef.current = null;
      put({ ...IDLE });
      // Drop the reload hook so a server-backed create can't fire against a
      // stale client/user after sign-out or a client swap.
      usePmStore.getState().registerReloadWorkspace(null);
      // The cached rows belong to THIS user under THIS client. Drop them so the
      // incremental path can't apply a new session's events to them.
      rawRef.current = null;
    };
  }, [client, userId]);

  // Keep the workspace fresh without a full app reload, re-hydrating from the
  // `pm` schema so server-side changes (the activity-feed trigger, edits from
  // another session, computed fields) appear. Preserves the active project + UI
  // state, and SKIPS while a write is in flight so it never clobbers an
  // in-flight optimistic edit.
  //
  // Freshness comes from four signals instead of a blind 20s full re-pull:
  //   - REALTIME on the published pm tables (subscribePmRealtime) — the live
  //     path, so a teammate's task/milestone/comment edit lands near-instantly,
  //   - a cheap task/activity change-probe (fetchPmCursor) every PM_PROBE_MS —
  //     covers the UNpublished tables + any missed realtime event,
  //   - window focus — one throttled probe (see useThrottledFocus above), and
  //   - a slow full-rehydrate backstop (PM_BACKSTOP_MS) for the long tail while
  //     PM stays on screen but idle.
  //
  // All four stand down while PM isn't live (another module is on screen, or
  // the window is hidden): the timers no-op and realtime only BUFFERS its
  // payloads, which the re-activation effect above replays incrementally.
  useEffect(() => {
    if (!client || !userId) return;
    const c = client;
    const uid = userId;
    // Guards every async continuation below: the effect is torn down on
    // sign-out and on a client swap, and a fetch that was already in flight
    // must not hydrate the store afterwards.
    let active = true;
    let running = false;
    // Set when a refresh aborts because a write started/finished mid-fetch. We
    // can't just drop that refresh — the change that triggered it (a probe/
    // realtime/focus signal) would be lost until the next cycle. Instead we
    // re-arm one retry the moment all in-flight writes drain (see the store
    // subscription below), so the pending change lands promptly. The next probe
    // honours it too: a read that failed, or lost to a write that had already
    // finished, has no drain to wait for.
    let retryPending = false;
    // Events that arrived while a read was running, applied when it ends.
    let queued: PmEvent[] = [];
    // A full pull asked for while a read was running, run when it ends.
    let again = false;
    // The channel dropped since the server was last compared with: events may
    // be missing, so the ones that do arrive prove nothing about the rest.
    // Counted, so a comparison that began before a drop does not clear it.
    let gaps = 0;
    let gapsSeen = 0;
    // A pull that keeps failing must not be repeated on every probe.
    let failures = 0;
    let retryAt = 0;
    let lastPull = Date.now();

    // Push a freshly built workspace into the store, preserving the active
    // project and any pending write-error toast. Shared by the full refresh and
    // the incremental apply so both hydrate identically.
    const hydrateBackground = (ws: Workspace) => {
      const cur = usePmStore.getState();
      const keep =
        cur.activeProjectId && ws.projectData[cur.activeProjectId]
          ? cur.activeProjectId
          : defaultProjectId(ws.projects);
      usePmStore.getState().hydrate({
        projects: ws.projects,
        projectData: ws.projectData,
        activeProjectId: keep,
        currentUserId: uid,
        baselineOrg: ws.baselineOrg,
        roles: ws.roles,
        client: c,
        // Background re-hydrate: don't wipe a pending "Change not saved" toast.
        preserveWriteError: true,
      });
      // Keep the cold-launch cache fresh. serializeSnapshot caps size, so a
      // huge workspace just isn't persisted rather than janking the write.
      saveSnapshotDebounced(ws, uid);
    };

    // A read just ended: take up what arrived during it.
    const settle = () => {
      running = false;
      if (!active) return;
      const batch = queued;
      queued = [];
      const full = again;
      again = false;
      if (!liveRef.current) {
        if (full) staleWhileHiddenRef.current = true;
        bufferEarlier(batch);
        return;
      }
      if (full) {
        queued = batch;
        void refresh();
      } else {
        void applyIncremental(batch);
      }
    };

    /** `cursor` was read before this pull, so it is the baseline once adopted. */
    async function refresh(cursor: PmCursor | null = null) {
      const st = usePmStore.getState();
      if (running) {
        again = true;
        return;
      }
      if (!st.hydrated || st.inFlightWrites > 0) {
        retryPending = true;
        queued = []; // the owed pull covers them
        return;
      }
      running = true;
      const epochBefore = st.writeEpoch;
      const gapsBefore = gaps;
      try {
        const raw = await fetchWorkspaceRaw(c);
        // Sign-out / client swap while the pull was in flight.
        if (!active) return;
        const cur = usePmStore.getState();
        // Abort if any write started (and maybe finished) during the fetch — the
        // snapshot may predate it, so re-hydrating would clobber that edit.
        if (cur.inFlightWrites > 0 || cur.writeEpoch !== epochBefore) {
          retryPending = true;
          return;
        }
        const ws = buildWorkspace(raw);
        rawRef.current = { raw, epoch: cur.writeEpoch };
        hydrateBackground(ws);
        retryPending = false; // this refresh succeeded — nothing left to re-arm
        prevCursor = cursor;
        gapsSeen = gapsBefore;
        failures = 0;
        retryAt = 0;
        lastPull = Date.now();
        put({ source: "network", cachedAt: null });
        answered();
      } catch (e) {
        // transient refresh failure — the next focus/interval retries
        if (active) {
          unanswered(e);
          retryPending = true;
          failures += 1;
          retryAt = Date.now() + Math.min(PM_PROBE_MS * 2 ** (failures - 1), PM_BACKSTOP_MS);
        }
      } finally {
        settle();
      }
    }

    /**
     * The live path: rebuild the workspace from the cached raw rows plus the
     * realtime payloads, so a teammate's edit costs this client 0 requests for a
     * flat table and 1 (the changed task rows, with their embeds) for a task —
     * instead of the full ~17-read pull every event used to trigger.
     *
     * Falls back to refresh() whenever the events can't be applied safely: no
     * raw cache yet (cold launch painted from the snapshot), an unknown table,
     * or a DELETE whose old row didn't carry its key.
     */
    async function applyIncremental(events: PmEvent[]) {
      if (events.length === 0) return;
      const st = usePmStore.getState();
      // Same guards as refresh(). Unlike a probe-driven refresh, dropping these
      // events would LOSE the change, so keep them or re-arm a retry.
      if (running) {
        queued.push(...events);
        return;
      }
      if (!st.hydrated || st.inFlightWrites > 0) {
        retryPending = true;
        return;
      }
      const cached = rawRef.current;
      // No cache yet (cold launch painted from the snapshot), or the store has
      // committed a local write these rows never saw — a write to one of the
      // UNPUBLISHED tables never echoes back, so rebuilding from the cache
      // would revert it on screen. One full pull re-syncs both.
      if (!cached || cached.epoch !== st.writeEpoch) {
        fullRefresh();
        return;
      }
      const applied = applyPmEvents(cached.raw, events);
      if (applied.full) {
        fullRefresh();
        return;
      }
      running = true;
      const epochBefore = st.writeEpoch;
      try {
        let next = applied.raw;
        if (applied.refetchTaskIds.length > 0) {
          const rows = await fetchTaskRowsByIds(c, applied.refetchTaskIds);
          if (!active) return;
          const cur = usePmStore.getState();
          // A write, or another pull (the first load, a forced reload), got in
          // first. These rows are older than what is on screen.
          if (cur.inFlightWrites > 0 || cur.writeEpoch !== epochBefore || rawRef.current !== cached) {
            if (cur.inFlightWrites > 0) retryPending = true;
            else queued.unshift(...events);
            return;
          }
          next = spliceTaskRows(next, applied.refetchTaskIds, rows);
        }
        if (next === cached.raw) return; // nothing actually moved
        rawRef.current = { raw: next, epoch: epochBefore };
        hydrateBackground(buildWorkspace(next));
        // Expect exactly what was applied. If the server has moved by more than
        // that, something was missed and the next probe pulls everything.
        if (prevCursor && gaps === gapsSeen) prevCursor = advancePmCursor(prevCursor, cached.raw, next, events);
      } catch {
        // The task re-read failed: the next probe pulls everything.
        if (active) retryPending = true;
      } finally {
        settle();
      }
    }
    // What the server's cursor should say if nothing was missed. A full pull
    // resets it to null (re-baseline on the next probe) unless it came with the
    // cursor that was read before it; applied events carry it forward.
    let prevCursor: PmCursor | null = null;
    async function probe() {
      // Hidden module / hidden window: nothing is on screen to keep fresh.
      if (!liveRef.current) return;
      const st = usePmStore.getState();
      // Mirror refresh()'s guards: don't probe before hydration, mid-write, or
      // while a refresh is already running.
      if (!st.hydrated || st.inFlightWrites > 0 || running) return;
      const gapsBefore = gaps;
      try {
        const next = await fetchPmCursor(c);
        if (!active) return;
        answered();
        if (running) return; // a read began meanwhile; the next tick compares
        if (retryPending || pmCursorChanged(prevCursor, next)) {
          // The baseline moves only when the pull is adopted.
          if (Date.now() >= retryAt) void refresh(next);
        } else {
          prevCursor = next;
          gapsSeen = gapsBefore;
        }
      } catch {
        // Probe failed: fall back to a full refresh so the safety net holds.
        if (active) fullRefresh();
      }
    }
    function fullRefresh() {
      void refresh();
    }

    // Publish the three entry points for the focus handler and the re-activation
    // effect at component scope (both live outside this effect's closure).
    probeRef.current = probe;
    refreshRef.current = fullRefresh;
    put({
      refresh: () => {
        if (shared.phase === "error") firstRef.current?.();
        else fullRefresh();
      },
    });
    applyEventsRef.current = (events: PmEvent[]) => void applyIncremental(events);

    // Back from no network: do not wait for the next tick to find out.
    const onOnline = () => {
      if (liveRef.current && shared.offlineSince !== null) fullRefresh();
    };
    window.addEventListener("online", onOnline);

    let lastInput = Date.now();
    let lastProbe = Date.now();
    const idle = () => Date.now() - lastInput >= PM_IDLE_MS;
    const onInput = () => {
      const wasIdle = idle();
      lastInput = Date.now();
      if (!wasIdle || !liveRef.current) return;
      if (Date.now() - lastPull >= PM_BACKSTOP_MS) fullRefresh();
      else void probe();
    };
    for (const e of INPUT_EVENTS) window.addEventListener(e, onInput, { capture: true, passive: true });

    const probeInterval = window.setInterval(() => {
      if (idle() && Date.now() - lastProbe < PM_IDLE_PROBE_MS) return;
      lastProbe = Date.now();
      void probe();
    }, PM_PROBE_MS);
    const backstopInterval = window.setInterval(() => {
      if (!liveRef.current) return;
      if (idle() && Date.now() - lastPull < PM_IDLE_BACKSTOP_MS) return;
      fullRefresh();
    }, PM_BACKSTOP_MS);

    // Realtime is the live path: the published pm tables (tasks, comments,
    // dependencies, task_subteams, milestones, calendar_events, subteams) push
    // changes instantly, so a teammate's edit appears in well under a second
    // instead of waiting up to PM_PROBE_MS. The payloads are APPLIED to the
    // cached rows (applyIncremental) rather than triggering a full re-pull;
    // the probe/focus/backstop above remain the safety net for the UNpublished
    // tables and any missed events. Debounced so a burst (tasks +
    // task_subteams + activity for one edit) coalesces into one rebuild.
    let realtimeDebounce: ReturnType<typeof setTimeout> | null = null;
    let pendingEvents: PmEvent[] = [];
    // Off screen: nothing would repaint, and every client in the org gets this
    // event at once. Hold the events and replay them on return. Past the cap,
    // one full pull is cheaper than the backlog, so drop it and mark stale.
    function bufferWhileHidden(events: PmEvent[]) {
      if (staleWhileHiddenRef.current) return; // already owed a full refresh
      const buffered = hiddenEventsRef.current;
      if (buffered.length + events.length > PM_HIDDEN_EVENT_CAP) {
        hiddenEventsRef.current = [];
        staleWhileHiddenRef.current = true;
        return;
      }
      buffered.push(...events);
    }
    // For events from before the window was hidden: they go ahead of the ones
    // buffered since, or an older row would be applied over a newer one.
    function bufferEarlier(events: PmEvent[]) {
      const later = hiddenEventsRef.current;
      hiddenEventsRef.current = [];
      bufferWhileHidden([...events, ...later]);
    }
    const onRealtime = (e: PmRealtimeEvent) => {
      const event = pmEventFrom(e.table, e.payload);
      if (!liveRef.current) {
        bufferWhileHidden([event]);
        return;
      }
      pendingEvents.push(event);
      if (realtimeDebounce) clearTimeout(realtimeDebounce);
      realtimeDebounce = setTimeout(() => {
        realtimeDebounce = null;
        const batch = pendingEvents;
        pendingEvents = [];
        // PM may have gone off screen inside the debounce window.
        if (!liveRef.current) {
          bufferEarlier(batch);
          return;
        }
        void applyIncremental(batch);
      }, PM_REALTIME_DEBOUNCE_MS);
    };
    const unsubscribeRealtime = subscribePmRealtime(c, onRealtime, () => {
      gaps += 1;
    });

    // Re-arm a refresh that was aborted mid-fetch by an in-flight write: the
    // moment all writes drain (inFlightWrites → 0) and a retry is pending, run
    // one full refresh so the change that triggered the aborted refresh isn't
    // dropped until the next probe/backstop tick.
    let lastInFlight = usePmStore.getState().inFlightWrites;
    const unsubscribeStore = usePmStore.subscribe((state) => {
      const now = state.inFlightWrites;
      if (lastInFlight > 0 && now === 0 && retryPending) {
        retryPending = false;
        fullRefresh();
      }
      lastInFlight = now;
    });

    return () => {
      active = false;
      probeRef.current = null;
      refreshRef.current = null;
      applyEventsRef.current = null;
      // Buffered events belong to the session that just ended.
      hiddenEventsRef.current = [];
      staleWhileHiddenRef.current = false;
      window.removeEventListener("online", onOnline);
      for (const e of INPUT_EVENTS) window.removeEventListener(e, onInput, { capture: true });
      window.clearInterval(probeInterval);
      window.clearInterval(backstopInterval);
      if (realtimeDebounce) clearTimeout(realtimeDebounce);
      unsubscribeRealtime();
      unsubscribeStore();
    };
  }, [client, userId]);

  return usePmWorkspaceState();
}

/**
 * `usePmWorkspace` as an element, for callers that mount it beside a tree rather
 * than inside a component. Children render at once and never wait for data.
 */
export function PmWorkspaceProvider({ client, userId, live, children }: PmWorkspaceOptions & { children?: ReactNode }) {
  usePmWorkspace({ client, userId, live });
  return <>{children}</>;
}

/** The same, reading the signed-in user and client from the auth context. */
export function PmWorkspaceRuntime({ live, enabled = true }: { live: boolean; enabled?: boolean }) {
  const client = useSupabaseClientOrNull();
  const user = useUser();
  usePmWorkspace({ client, userId: enabled ? (user?.id ?? null) : null, live });
  return null;
}
