/**
 * How the car reaches each place that has one, and how something opened in a
 * place (a task of the other car, a file in its vault) moves the car.
 *
 *  - Projects: its season is the car. Both ways.
 *  - Vault: the car's vault, when Admin, Cars knows which one it is. Both ways,
 *    and never while something is being sent or got: the switch waits.
 *  - Agora: the car its sheet shows and new requests are for, when one car (not
 *    every car) was chosen there.
 *  - Today follows Projects and the Vault by itself.
 */
import { jobsStore } from "../../vault/services/jobs";
import { syncStore, vaultStore } from "../../vault/services/store";
import { switchVaultTo } from "../../vault/services/switch";
import { carStore, carsInVault, chooseCar, currentCarOf, setWaiting } from "./store";

/** Calls `on(id)` when the current car is another one; not for the car already there. */
function onCarChange(on: (id: string | null) => void): () => void {
  let last = carStore.get().currentId;
  return carStore.subscribe(() => {
    const id = carStore.get().currentId;
    if (id === last) return;
    last = id;
    on(id);
  });
}

/* ---------- Projects ---------- */

export interface PmSnap {
  hydrated: boolean;
  activeProjectId: string;
  projectData: Record<string, unknown>;
  setActiveProject: (id: string) => void;
}
export interface PmLike {
  getState: () => PmSnap;
  subscribe: (l: (s: PmSnap, prev: PmSnap) => void) => () => void;
}

/** `unknown`: Projects went to a season the list does not have yet (one just made). */
export function bridgePm(pm: PmLike, unknown: () => void = () => {}): () => void {
  const push = () => {
    const id = carStore.get().currentId;
    const s = pm.getState();
    if (!id || !s.hydrated || s.activeProjectId === id || !s.projectData[id]) return;
    s.setActiveProject(id);
  };
  const offCar = onCarChange(push);
  const offPm = pm.subscribe((s, prev) => {
    const car = carStore.get();
    // Moved inside Projects (not the first read, not a sign out): a task of the other car was opened.
    if (prev.hydrated && prev.activeProjectId && s.hydrated && s.activeProjectId && s.activeProjectId !== prev.activeProjectId && s.activeProjectId !== car.currentId) {
      if (!car.cars?.some((c) => c.id === s.activeProjectId)) unknown();
      chooseCar(s.activeProjectId, "follow", "The task you opened is on it.");
      return;
    }
    push();
  });
  push();
  return () => {
    offCar();
    offPm();
  };
}

/* ---------- Vault ---------- */

export function bridgeVault(): () => void {
  /** The car whose vault should be open. `start`: restored, not picked; a vault of no car (a past year) then stays. */
  let want: { carId: string; start: boolean } | null = carStore.get().currentId ? { carId: carStore.get().currentId!, start: true } : null;
  let lastVault = vaultStore.get()?.vaultId ?? null;

  const drop = () => {
    want = null;
    setWaiting(null);
  };
  const attempt = () => {
    if (!want) return;
    const st = carStore.get();
    if (st.currentId !== want.carId) return drop();
    if (!st.cars) return; // the list is still coming
    const car = currentCarOf(st);
    if (!car?.vaultId) return drop(); // no vault is known for it: the vault stays
    const v = vaultStore.get();
    if (!v || v.vaultsState === "loading") return;
    if (v.vaultId === car.vaultId) return drop();
    if (!v.vaults.some((x) => x.id === car.vaultId)) {
      if (v.vaultsState !== "ready") return;
      return drop(); // not open to this account
    }
    if (want.start && v.vaultId && carsInVault(st, v.vaultId).length === 0) return drop();
    const no = switchVaultTo(car.vaultId);
    if (no) return setWaiting({ carId: car.id, vaultId: car.vaultId });
    drop();
  };

  const offCar = onCarChange((id) => {
    const st = carStore.get();
    want = id ? { carId: id, start: st.cause === "start" } : null;
    setWaiting(null);
    attempt();
  });
  // The list came (with each car's vault), or the waiting ended.
  const offList = carStore.subscribe(() => {
    if (want && !carStore.get().waiting) attempt();
  });
  const offVault = vaultStore.subscribe(() => {
    const id = vaultStore.get()?.vaultId ?? null;
    const prev = lastVault;
    lastVault = id;
    if (prev && id && prev !== id) {
      const st = carStore.get();
      if (currentCarOf(st)?.vaultId !== id) {
        // The person opened another vault: in its menu, or a file from Search or a notice.
        drop();
        const cars = carsInVault(st, id);
        if (cars.length === 1) chooseCar(cars[0]!.id, "follow", "Its vault was opened.");
        return;
      }
    }
    attempt();
  });
  const offJobs = jobsStore.subscribe(() => {
    if (carStore.get().waiting) attempt();
  });
  const offSync = syncStore.subscribe(() => {
    if (carStore.get().waiting) attempt();
  });
  cancelWant = drop;
  attempt();
  return () => {
    if (cancelWant === drop) cancelWant = null;
    offCar();
    offList();
    offVault();
    offJobs();
    offSync();
  };
}

let cancelWant: (() => void) | null = null;
/** Stop waiting for the vault: it stays where it is, the car stays switched. */
export function keepVault(): void {
  if (cancelWant) cancelWant();
  else setWaiting(null);
}

/* ---------- Agora ---------- */

/** Agora's own choice of car (also the classic Purchasing's). Unset: every car. */
export const AGORA_CAR_KEY = "helios:purchasing:project";

export function bridgeAgora(): () => void {
  return onCarChange((id) => {
    if (!id || carStore.get().cause === "start") return;
    try {
      const was = localStorage.getItem(AGORA_CAR_KEY);
      // "Both cars" stays both cars: that is a view of its own.
      if (was && was !== id) localStorage.setItem(AGORA_CAR_KEY, id);
    } catch {
      /* private mode */
    }
  });
}

/** Everything, for the window. */
export function startBridges(pm: PmLike | null, unknown: () => void): () => void {
  const offs = [bridgeVault(), bridgeAgora(), pm ? bridgePm(pm, unknown) : () => {}];
  return () => offs.forEach((f) => f());
}
