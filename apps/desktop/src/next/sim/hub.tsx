/* One archive, one sync, one launcher for the whole module. The logic is the shipped module's own (useSimCenter). */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useHeliosAuth, userDisplayName } from "../../auth/AuthShell";
import { requestSignIn } from "../../lib/open-auth";
import { useSimCenter, type SimCenter } from "../../modules/sim/state/useSimCenter";
import { fetchSharedTelemetry } from "../../modules/sim/lib/share";
import { hasTelemetry, readRunTelemetry, runBest, type DeviceClass, type SimRun, type VehicleModel } from "../../modules/sim/api";
import { useBusy, useModuleActive, useModulePlace } from "../shell";
import { useNote, useStored } from "../kit";
import type { BoardPick } from "./model/boards";
import { lapTrace, type LapTrace } from "./model/trace";
import type { SimPlace } from "./place";

export interface Hub {
  c: SimCenter;
  driver: { id: string; name: string } | null;
  signIn: () => void;
  place: SimPlace;
  go: (p: SimPlace, o?: { replace?: boolean }) => void;
  /** Never been here: no place is remembered. */
  cold: boolean;
  /** The team's times are not in what is shown. */
  local: boolean;
  byId: ReadonlyMap<string, SimRun>;
  pick: BoardPick;
  setPick: (p: Partial<BoardPick>) => void;
  note: ReturnType<typeof useNote>;
  isMe: (id: string | null | undefined) => boolean;
  inspector: boolean;
  setInspector: (v: boolean) => void;
}
const FIRST: SimPlace = { at: "board", track: "autocross" };
const Ctx = createContext<Hub | null>(null);
export const useHub = (): Hub => useContext(Ctx)!;

export function HubProvider({ children }: { children: ReactNode }) {
  const { user, client } = useHeliosAuth();
  const driver = useMemo(() => (user ? { id: user.id, name: userDisplayName(user) } : null), [user]);
  const active = useModuleActive();
  const [been, go] = useModulePlace<SimPlace | null>("sim", null);
  const place = been ?? FIRST;
  const cold = been === null;
  // A session that ends shows its summary where it belongs. It never moves the place.
  const c = useSimCenter({ active, client, driver, labelJoin: ", " });
  const note = useNote();
  const byId = useMemo(() => new Map(c.allRuns.map((r) => [r.runId, r])), [c.allRuns]);
  const [pickS, setPickS] = useStored<BoardPick>("helios.next.sim.board", { device: null, model: null, era: null });
  const setPick = useCallback((p: Partial<BoardPick>) => setPickS({ ...pickS, ...p }), [pickS, setPickS]);
  const [inspector, setInspector] = useStored("helios.next.sim.inspector", true);
  useBusy("sim-install", c.update.installing ? "The simulator is being installed" : null);
  useBusy("sim-fetch", c.fetching ? "A lap is being fetched" : null);
  const value = useMemo<Hub>(() => ({ c, driver, signIn: requestSignIn, place, go: go as Hub["go"], cold, local: c.sync.kind === "signed-out" || (c.sync.kind !== "ok" && c.sync.at === null), byId, pick: pickS, setPick, note, isMe: (id) => !!driver && !!id && id === driver.id, inspector, setInspector }), [c, driver, place, go, cold, byId, pickS, setPick, note, inspector, setInspector]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/* ---------- laps to draw ---------- */

const texts = new Map<string, string | null>();
const subs = new Set<() => void>();
const put = (id: string, v: string | null) => {
  texts.set(id, v);
  if (texts.size > 8) texts.delete(texts.keys().next().value!);
  for (const s of subs) s();
};

export interface LapState {
  state: "none" | "idle" | "loading" | "ready" | "missing" | "failed";
  trace: LapTrace | null;
  error: string | null;
  /** Brings a teammate's lap here to look at. Nothing is written to disk. */
  load: () => void;
}

/** A lap of a run. One on this disk is read at once; a shared one only when asked, because it is a download. */
export function useLap(run: SimRun | null, lap: number | null): LapState {
  const { client } = useHeliosAuth();
  const [, bump] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => { const s = () => bump((n) => n + 1); subs.add(s); return () => void subs.delete(s); }, []);
  const id = run?.runId ?? null;
  const can = !!run && hasTelemetry(run);
  const remote = !!run?.remote;
  const load = useCallback(() => {
    if (!run || !id || texts.has(id) || busy === id) return;
    setBusy(id);
    setError(null);
    const get = run.remote ? (client ? fetchSharedTelemetry(client, run) : Promise.reject(new Error("Sign in to see a teammate's lap"))) : readRunTelemetry(run.runId);
    get.then((t) => put(id, typeof t === "string" ? t : null)).catch((e) => setError({ id, text: e instanceof Error ? e.message : String(e) })).finally(() => setBusy(null));
  }, [run, id, busy, client]);
  useEffect(() => { if (can && !remote && id && !texts.has(id) && error?.id !== id) load(); }, [can, remote, id, load, error]);
  const text = id ? texts.get(id) : undefined;
  const n = lap ?? run?.stats.bestLapNumber ?? null;
  const trace = useMemo(() => (typeof text === "string" && n !== null ? lapTrace(text, n) : null), [text, n]);
  const state: LapState["state"] = !can ? "none" : error && error.id === id ? "failed" : text === undefined ? (busy === id ? "loading" : "idle") : trace ? "ready" : "missing";
  return { state, trace, error: error?.id === id ? error!.text : null, load };
}

export const best = (r: SimRun | null | undefined): number | null => (r ? runBest(r) : null);
export type { DeviceClass, VehicleModel };
