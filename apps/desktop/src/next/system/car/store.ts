/**
 * The car the whole window works on: one of the team's projects (pm.projects),
 * read from the data, never named here. Projects, the Vault, Agora and Today
 * follow it (bridge.ts); a module that wants it reads `useCurrentCar()`.
 *
 * Remembered per account on this computer under the key Projects (both looks)
 * already keeps its season in, so the classic look and the new one agree.
 */
import { useSyncExternalStore } from "react";

export interface Car {
  id: string;
  name: string;
  /** pm.projects.car_code, for the places that name a car short (Agora). */
  code: string | null;
  program: "ic" | "ev" | null;
  /** Finished seasons are listed apart. */
  archived: boolean;
  /**
   * The vault the car is in: the vault of the master assembly chosen for it in
   * Admin, Cars (pm.project_cars.file_id). Null when none is chosen, or when that
   * vault is not open to this account. Never guessed from a name.
   */
  vaultId: string | null;
}

/** Why the car changed: restored at start, picked by the person, or followed from something opened elsewhere. */
export type CarCause = "start" | "pick" | "follow";

export interface CarState {
  uid: string | null;
  /** Null until read (or found from the last time). */
  cars: readonly Car[] | null;
  currentId: string | null;
  cause: CarCause;
  /** The car changed, its vault did not yet: something is being sent or got. */
  waiting: { carId: string; vaultId: string } | null;
  /** A short sentence beside the switcher after it moved by itself. */
  said: { text: string; at: number } | null;
}

const EMPTY: CarState = { uid: null, cars: null, currentId: null, cause: "start", waiting: null, said: null };

function makeStore<T>(initial: T) {
  let v = initial;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(next: T) {
      if (Object.is(next, v)) return;
      v = next;
      for (const s of [...subs]) s();
    },
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
  };
}

export const carStore = makeStore<CarState>(EMPTY);

/* ---------- on this computer ---------- */

/** The key Projects keeps its season in (modules/pm/lib/pmStore.ts, `activeProjectKey`). */
export const rememberKey = (uid: string): string => `helios:activeProject:${uid}`;
/** The cars as last read, so the switcher is there at once on the next start. */
const listKey = (uid: string): string => `helios.next.cars.${uid}`;

export function readRemembered(uid: string): string | null {
  try {
    return localStorage.getItem(rememberKey(uid));
  } catch {
    return null;
  }
}
function remember(uid: string, id: string): void {
  try {
    localStorage.setItem(rememberKey(uid), id);
  } catch {
    /* private mode: it holds for this session */
  }
}
const isCar = (x: unknown): x is Car => !!x && typeof x === "object" && typeof (x as Car).id === "string" && typeof (x as Car).name === "string";
function readList(uid: string): Car[] | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(listKey(uid)) ?? "null");
    return Array.isArray(raw) && raw.every(isCar) ? raw.map((c) => ({ ...c, code: c.code ?? null, program: c.program ?? null, archived: !!c.archived, vaultId: c.vaultId ?? null })) : null;
  } catch {
    return null;
  }
}
function writeList(uid: string, cars: readonly Car[]): void {
  try {
    localStorage.setItem(listKey(uid), JSON.stringify(cars));
  } catch {
    /* same */
  }
}

/* ---------- order and the first choice ---------- */

const byName = (a: Car, b: Car) => b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: "base" });
/** As the menu lists them: this season's first, newest name first; finished ones after. */
export function ordered(cars: readonly Car[]): Car[] {
  return [...cars].sort((a, b) => Number(a.archived) - Number(b.archived) || byName(a, b));
}
/** With nothing remembered: the newest car still running. Projects picks the same way. */
export const firstCar = (cars: readonly Car[]): Car | null => ordered(cars)[0] ?? null;

function resolve(cars: readonly Car[], uid: string, keep: string | null): string | null {
  if (keep && cars.some((c) => c.id === keep)) return keep;
  const was = readRemembered(uid);
  if (was && cars.some((c) => c.id === was)) return was;
  return firstCar(cars)?.id ?? null;
}

/* ---------- changes ---------- */

/** Who is signed in. Null: nobody, and nothing is shown. The cars of last time come back at once. */
export function startCars(uid: string | null): void {
  const cur = carStore.get();
  if (cur.uid === uid) return;
  if (!uid) return carStore.set(EMPTY);
  const cars = readList(uid);
  carStore.set({ ...EMPTY, uid, cars, currentId: cars ? resolve(cars, uid, null) : readRemembered(uid) });
}

/** The list as the server said it. The current car stays when it is still there. */
export function setCars(uid: string, cars: readonly Car[]): void {
  const cur = carStore.get();
  if (cur.uid !== uid) return;
  writeList(uid, cars);
  const currentId = resolve(cars, uid, cur.currentId);
  const moved = currentId !== cur.currentId;
  if (moved && currentId) remember(uid, currentId);
  carStore.set({ ...cur, cars, currentId, cause: moved ? "start" : cur.cause, waiting: moved ? null : cur.waiting });
}

/**
 * Work on this car. `follow`: something of that car was opened elsewhere (a
 * task, a file); the switcher says so for a moment.
 */
export function chooseCar(id: string, cause: Exclude<CarCause, "start"> = "pick", why?: string): void {
  const cur = carStore.get();
  if (!cur.uid || cur.currentId === id) return;
  remember(cur.uid, id);
  const car = cur.cars?.find((c) => c.id === id);
  const said = cause === "follow" && car ? { text: `Switched to ${car.name}.${why ? ` ${why}` : ""}`, at: Date.now() } : null;
  carStore.set({ ...cur, currentId: id, cause, waiting: null, said });
}

export function setWaiting(w: CarState["waiting"]): void {
  const cur = carStore.get();
  if (cur.waiting === w || (cur.waiting && w && cur.waiting.carId === w.carId && cur.waiting.vaultId === w.vaultId)) return;
  carStore.set({ ...cur, waiting: w });
}
export function clearSaid(): void {
  const cur = carStore.get();
  if (cur.said) carStore.set({ ...cur, said: null });
}

/* ---------- reading ---------- */

export const currentCarOf = (s: CarState): Car | null => (s.currentId ? (s.cars?.find((c) => c.id === s.currentId) ?? null) : null);
/** Cars that are in this vault. */
export const carsInVault = (s: CarState, vaultId: string | null): Car[] => (vaultId ? (s.cars ?? []).filter((c) => c.vaultId === vaultId) : []);

export const useCarState = (): CarState => useSyncExternalStore(carStore.subscribe, carStore.get, carStore.get);

export interface CurrentCar {
  /** Null before the list came, signed out, or a team with no projects. */
  car: Car | null;
  cars: readonly Car[];
  /** More than one to choose from: the switcher has a menu. */
  many: boolean;
  choose: (id: string) => void;
}
const pick = (id: string) => chooseCar(id, "pick");
/** The car this window works on. Read it; switching is the switcher's job, or `choose`. */
export function useCurrentCar(): CurrentCar {
  const s = useCarState();
  const cars = s.cars ?? [];
  return { car: currentCarOf(s), cars, many: cars.length > 1, choose: pick };
}

/** Tests only. */
export function __resetCars(): void {
  carStore.set(EMPTY);
}
