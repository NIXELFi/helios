import { useEffect, useRef } from "react";
import { IconCar } from "@tabler/icons-react";
import { useCommands, useShell, type ProviderProps } from "../../shell";
import { startBridges, type PmLike } from "./bridge";
import { readCars, type CarClient } from "./read";
import { chooseCar, ordered, setCars, startCars, useCarState } from "./store";

/** The list again after this long, when the window comes back to the front. */
const AGAIN_MS = 5 * 60_000;

/**
 * Keeps the car of the window: who is signed in, the list of cars, and the
 * bridges that carry a switch to every place. Light: two small reads.
 */
export function CarHost({ enabled, children }: ProviderProps) {
  const { s } = useShell();
  const uid = enabled ? (s.user?.id ?? null) : null;
  const client = s.client as unknown as CarClient | null;
  const reread = useRef<() => void>(() => {});

  useEffect(() => startCars(uid), [uid]);

  useEffect(() => {
    if (!uid || !client) return;
    let live = true;
    let at = 0;
    const read = () => {
      at = Date.now();
      readCars(client).then((cars) => live && setCars(uid, cars), () => {});
    };
    reread.current = read;
    read();
    const onFocus = () => {
      if (Date.now() - at > AGAIN_MS) read();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      reread.current = () => {};
      window.removeEventListener("focus", onFocus);
    };
  }, [uid, client]);

  // Projects' store is a large module: it is loaded beside the frame, not in it.
  useEffect(() => {
    let off: (() => void) | null = null;
    let gone = false;
    void import("../../../modules/pm/lib/pmStore").then(({ usePmStore }) => {
      if (gone) return;
      off = startBridges(usePmStore as unknown as PmLike, () => reread.current());
    }, () => {
      if (!gone) off = startBridges(null, () => {});
    });
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  return (
    <>
      {enabled && <CarCommands />}
      {children}
    </>
  );
}

/** "Switch to ..." in Search, one per car. */
function CarCommands() {
  const st = useCarState();
  const cars = st.cars ?? [];
  useCommands(() => (cars.length < 2 ? [] : ordered(cars).filter((c) => c.id !== st.currentId).map((c) => ({
    id: `car:${c.id}`, title: `Switch to ${c.name}`, also: "car project season vault change", icon: IconCar, quiet: c.archived, run: () => chooseCar(c.id, "pick"),
  }))), [cars, st.currentId]);
  return null;
}
