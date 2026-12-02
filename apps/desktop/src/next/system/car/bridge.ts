/**
 * How the car reaches each place that has one, and how something opened in a
 * place (a task of the other car, a file in its vault) moves the car.
 *
 *  - Projects: its season is the car. Both ways.
 *  - Vault: the car's vault, when Admin, Cars knows which one it is. Both ways,
 *    and never while something is being sent or got, or while something is open
 *    in the Vault on screen: the switch waits, and the switcher says so.
 *  - Agora: the car its sheet shows and new requests are for, when one car (not
 *    every car) was chosen there.
 *  - Today follows Projects and the Vault by itself.
 */
import { jobsStore } from "../../vault/services/jobs";
import { syncStore, vaultStore } from "../../vault/services/store";
import { heldStore, switchVaultTo, vaultBusy, vaultHeld } from "../../vault/services/switch";
import { carStore, carsInVault, chooseCar, currentCarOf, keptVault, sayCar, setKeptVault, setWaiting } from "./store";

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
      chooseCar(s.activeProjectId, "follow", "Projects went to its season.");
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

/**
 * The car whose vault should be open. `start`: restored or re-pointed, not
 * picked: a vault of no car (a past year) that is open then stays, unless it is
 * `was`, the vault the car was in before.
 */
interface Want { carId: string; start: boolean; was: string | null; /** Said once its vault is open. */ note?: string }

let controls: { keep: () => void; now: () => void } | null = null;
/** Stop waiting for the vault: it stays where it is, also after a restart; the car stays switched. */
export function keepVault(): void {
  if (controls) controls.keep();
  else setWaiting(null);
}
/** The person asked: switch the waiting vault now, whatever is open in the Vault. A transfer still waits. */
export function switchVaultNow(): void {
  controls?.now();
}

export function bridgeVault(): () => void {
  const first = carStore.get();
  let want: Want | null = first.currentId ? { carId: first.currentId, start: true, was: currentCarOf(first)?.vaultId ?? null } : null;
  let lastVault = vaultStore.get()?.vaultId ?? null;
  /** The vault this bridge asked for and has not seen open yet: its arrival is not the person's choice. */
  let requested: string | null = null;
  let linkCar = first.currentId;
  let link = currentCarOf(first)?.vaultId ?? null;
  let seenPick = first.pickSeq;

  const drop = () => {
    want = null;
    setWaiting(null);
  };
  const attempt = (force = false) => {
    if (!want) return;
    const st = carStore.get();
    if (st.currentId !== want.carId) return drop();
    if (!st.cars) return; // the list is still coming
    if (want.start && !st.fresh) return; // last time's links: wait for the server's
    const car = currentCarOf(st);
    if (!car?.vaultId) return drop(); // no vault is known for it: the vault stays
    const v = vaultStore.get();
    if (!v || v.vaultsState === "loading") return;
    // An ask that can no longer land (its vault left the list) holds nothing up.
    if (requested && !v.vaults.some((x) => x.id === requested)) requested = null;
    if (requested && requested !== car.vaultId) return; // an earlier ask lands first, then this goes again
    if (v.vaultId === car.vaultId) {
      if (st.uid) setKeptVault(st.uid, car.id, null);
      return drop();
    }
    if (!v.vaults.some((x) => x.id === car.vaultId)) {
      if (v.vaultsState !== "ready") return;
      return drop(); // not open to this account
    }
    if (want.start && v.vaultId) {
      if (st.uid && keptVault(st.uid, car.id) === v.vaultId) return drop();
      if (v.vaultId !== want.was && carsInVault(st, v.vaultId).length === 0) return drop();
    }
    if (vaultBusy()) return setWaiting({ carId: car.id, vaultId: car.vaultId, why: "busy" });
    if (!force && vaultHeld()) return setWaiting({ carId: car.id, vaultId: car.vaultId, why: "held" });
    // Taken first: the vault can answer within the call, and that drops `want`.
    const note = want.note;
    requested = car.vaultId;
    const no = switchVaultTo(car.vaultId, { force });
    if (no) {
      requested = null;
      return setWaiting({ carId: car.id, vaultId: car.vaultId, why: vaultBusy() ? "busy" : "held" });
    }
    drop();
    if (note) sayCar(note);
  };

  const offCar = onCarChange((id) => {
    const st = carStore.get();
    want = id ? { carId: id, start: st.cause === "start", was: null } : null;
    if (!id) requested = null; // signed out
    linkCar = id;
    link = currentCarOf(st)?.vaultId ?? null;
    setWaiting(null);
    attempt();
  });
  const offList = carStore.subscribe(() => {
    const st = carStore.get();
    const car = currentCarOf(st);
    if (car && car.id === linkCar && car.vaultId !== link) {
      // The server says the car is in another vault now (re-pointed in Admin, or last time's list was old).
      want = { carId: car.id, start: true, was: link, note: `${car.name}'s vault was changed in Admin. Its new vault is open.` };
      link = car.vaultId;
    }
    if (st.pickSeq !== seenPick) {
      seenPick = st.pickSeq;
      if (car) {
        if (st.uid) setKeptVault(st.uid, car.id, null);
        want = { carId: car.id, start: false, was: null };
      }
    }
    if (want && !st.waiting) attempt();
  });
  const offVault = vaultStore.subscribe(() => {
    const id = vaultStore.get()?.vaultId ?? null;
    if (!vaultStore.get()) requested = null; // signed out, or the vault went away
    const prev = lastVault;
    lastVault = id;
    if (requested && id === requested) {
      // What this bridge asked for. The car may have moved on meanwhile: ask again for its vault.
      requested = null;
      const car = currentCarOf(carStore.get());
      if (car?.vaultId && car.vaultId !== id) want = { carId: car.id, start: false, was: null };
      attempt();
      return;
    }
    if (prev && id && prev !== id) {
      const st = carStore.get();
      const car = currentCarOf(st);
      if (car?.vaultId !== id) {
        // The person opened another vault: in its menu, or a file from Search or a notice.
        drop();
        requested = null;
        const cars = carsInVault(st, id);
        if (cars.length === 1) chooseCar(cars[0]!.id, "follow", "Its vault was opened.");
        else if (st.uid && car) setKeptVault(st.uid, car.id, id);
        return;
      }
    }
    attempt();
  });
  const retry = () => {
    if (carStore.get().waiting) attempt();
  };
  const offJobs = jobsStore.subscribe(retry);
  const offSync = syncStore.subscribe(retry);
  const offHeld = heldStore.subscribe(retry);
  const mine = {
    keep: () => {
      const st = carStore.get();
      const open = vaultStore.get()?.vaultId ?? null;
      if (st.uid && st.currentId && open) setKeptVault(st.uid, st.currentId, open);
      drop();
    },
    now: () => attempt(true),
  };
  controls = mine;
  attempt();
  return () => {
    if (controls === mine) controls = null;
    offCar();
    offList();
    offVault();
    offJobs();
    offSync();
    offHeld();
  };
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
