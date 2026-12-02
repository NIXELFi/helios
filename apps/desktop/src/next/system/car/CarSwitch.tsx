import { useEffect } from "react";
import { IconBolt, IconCar, IconChevronDown, IconEngine } from "@tabler/icons-react";
import { Icon, KEYS, Mark, cx, openMenu, type MenuItem } from "../../kit";
import { keepVault } from "./bridge";
import { carStore, chooseCar, clearSaid, currentCarOf, ordered, useCarState, type Car } from "./store";

const SAID_MS = 5000;

export function CarGlyph({ car, size = 14 }: { car: Pick<Car, "program">; size?: number }) {
  return <Icon as={car.program === "ev" ? IconBolt : car.program === "ic" ? IconEngine : IconCar} size={size} />;
}

/** The cars, the current one checked; finished seasons after. */
export function carMenu(): MenuItem[] {
  const st = carStore.get();
  const list = ordered(st.cars ?? []);
  const now = list.filter((c) => !c.archived);
  const past = list.filter((c) => c.archived);
  const item = (c: Car): MenuItem => ({ label: c.name, lead: <CarGlyph car={c} />, checked: c.id === st.currentId, run: () => chooseCar(c.id, "pick") });
  const waitingFor = st.waiting ? st.cars?.find((c) => c.id === st.waiting!.carId) : undefined;
  return [
    { head: "Work on" },
    ...now.map(item),
    ...(past.length ? ["-" as const, { head: "Past seasons" }, ...past.map(item)] : []),
    ...(waitingFor ? ["-" as const, { label: "Keep the vault where it is", run: keepVault }] : []),
  ];
}

/** A car to show: the switcher draws something. */
export const useHasCar = (): boolean => !!currentCarOf(useCarState());

/** The switcher that is on screen: the sidebar's, or the toolbar's when the sidebar is away. */
const shown = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('[data-t="car-switch"]')].find((el) => el.getClientRects().length > 0 && !el.closest("[hidden], .nx-gone")) ?? null;

/** The key: opens the menu where the switcher is. False when there is nothing to choose. */
export function openCarMenu(): boolean {
  const st = carStore.get();
  if ((st.cars?.length ?? 0) < 2) return false;
  const at = shown();
  openMenu(at ?? { x: 16, y: 48 }, carMenu(), { label: "Cars", target: at });
  return true;
}

/**
 * The car the window works on, at the top of the sidebar (or of the toolbar
 * while the sidebar is away). One car: just its name. None: nothing, and the
 * caller draws what it drew before.
 */
export function CarSwitch({ where }: { where: "side" | "bar" }) {
  const st = useCarState();
  const car = currentCarOf(st);
  const many = (st.cars?.length ?? 0) > 1;
  const said = st.said && Date.now() - st.said.at < SAID_MS ? st.said : null;
  useEffect(() => {
    if (!st.said) return;
    const t = setTimeout(clearSaid, Math.max(0, SAID_MS - (Date.now() - st.said.at)));
    return () => clearTimeout(t);
  }, [st.said]);
  if (!car) return null;
  const vaultWaits = st.waiting?.carId === car.id;
  const tip = vaultWaits ? `The Vault switches to ${car.name}'s vault when what is being sent or got is done.` : `The car Helios is on. Projects, Vault, Agora and Today show ${car.name}.`;
  if (!many) {
    return (
      <span className={cx("nx-carsw nx-carone", where === "bar" && "nx-carbar")} data-help="shell.car" data-tip={tip}>
        <CarGlyph car={car} />
        <span className="nx-cut">{car.name}</span>
      </span>
    );
  }
  return (
    <span className={cx("nx-carwrap", where === "bar" && "nx-carbar")}>
      <button
        type="button" className="nx-carsw" data-t="car-switch" data-help="shell.car" aria-haspopup="menu"
        aria-label={`Car: ${car.name}. Switch car`} data-tip={tip} data-chord={KEYS.car}
        onClick={(e) => openMenu(e.currentTarget, carMenu(), { label: "Cars", target: e.currentTarget })}
      >
        <CarGlyph car={car} />
        <span className="nx-cut">{car.name}</span>
        {vaultWaits ? <Mark name="ask" title="The vault waits" /> : <Icon as={IconChevronDown} size={12} className="nx-carchev" />}
      </button>
      {said && <span className="nx-carsaid" role="status">{said.text}</span>}
    </span>
  );
}
