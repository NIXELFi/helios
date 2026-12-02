import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { create } from "zustand";

const h = vi.hoisted(() => ({ menu: null as unknown[] | null }));
vi.mock("../../../kit", async (real) => ({ ...(await real<object>()), openMenu: (_: unknown, items: unknown[]) => { h.menu = items; } }));

import { NxScope } from "../../../kit";
import { nav } from "../../../shell/nav";
import { jobs } from "../../../vault/services/jobs";
import { syncStore, vaultStore, type VaultServices } from "../../../vault/services/store";
import { holdsFor, setVaultHeld } from "../../../vault/services/switch";
import { KEY_GROUPS, shownRows } from "../../settings/keyRows";
import { AGORA_CAR_KEY, bridgeAgora, bridgePm, bridgeVault, keepVault, switchVaultNow, type PmSnap } from "../bridge";
import { CarSwitch, carMenu, openCarMenu } from "../CarSwitch";
import { readCars, type CarClient } from "../read";
import { __resetCars, carStore, chooseCar, currentCarOf, firstCar, rememberKey, setCars, startCars, type Car } from "../store";

const UID = "u1";
const car = (id: string, name: string, o: Partial<Car> = {}): Car => ({ id, name, code: null, program: null, archived: false, vaultId: null, ...o });
const IC = car("ic", "Alpha 9", { program: "ic", vaultId: "vA" });
const EV = car("ev", "Alpha 9e", { program: "ev", vaultId: "vB" });
const OLD = car("old", "Alpha 8", { archived: true, vaultId: "vOld" });

beforeEach(() => {
  localStorage.clear();
  __resetCars();
  jobs.reset();
  syncStore.set(null);
  vaultStore.set(null);
  setVaultHeld(false);
  h.menu = null;
});
afterEach(() => cleanup());

/* ---------- the store ---------- */

describe("the current car", () => {
  it("starts on the season Projects remembered on this computer", () => {
    localStorage.setItem(rememberKey(UID), "ev");
    startCars(UID);
    setCars(UID, [IC, EV]);
    expect(carStore.get().currentId).toBe("ev");
  });

  it("with nothing remembered, takes the newest car still running, never a past one", () => {
    startCars(UID);
    setCars(UID, [car("a", "Alpha 10", { archived: true }), car("b", "Alpha 9"), car("c", "Alpha 9e")]);
    expect(carStore.get().currentId).toBe("c");
    expect(firstCar([OLD])?.id).toBe("old");
  });

  it("remembers a choice per account, and the list for the next start", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    chooseCar("ev");
    expect(localStorage.getItem(rememberKey(UID))).toBe("ev");
    __resetCars();
    startCars(UID);
    // Before the server answers, last time's list is there.
    expect(currentCarOf(carStore.get())?.name).toBe("Alpha 9e");
    expect(localStorage.getItem(rememberKey("other"))).toBeNull();
  });

  it("keeps the car when the list is read again, and moves off one that is gone", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    setCars(UID, [EV, IC]);
    expect(carStore.get().currentId).toBe("ic");
    setCars(UID, [EV]);
    expect(carStore.get().currentId).toBe("ev");
    expect(carStore.get().cause).toBe("start");
  });

  it("says why only when it moved by itself", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ev", "pick");
    expect(carStore.get().said).toBeNull();
    chooseCar("ic", "follow", "The task you opened is on it.");
    expect(carStore.get().said?.text).toBe("Switched to Alpha 9. The task you opened is on it.");
  });

  it("signed out, there is no car", () => {
    startCars(UID);
    setCars(UID, [IC]);
    startCars(null);
    expect(carStore.get().cars).toBeNull();
    chooseCar("ic");
    expect(carStore.get().currentId).toBeNull();
  });
});

/* ---------- reading ---------- */

describe("reading the cars", () => {
  const client = (tables: Record<string, { data: unknown; error: unknown }>): CarClient => {
    const q = (t: string) => {
      const ans = () => Promise.resolve(tables[t] ?? { data: [], error: null });
      const chain: Record<string, unknown> = {};
      for (const k of ["select", "in", "not", "order"]) chain[k] = () => Object.assign(ans(), chain);
      return chain;
    };
    return { schema: () => ({ from: (t: string) => q(`pm.${t}`) }), from: q } as unknown as CarClient;
  };

  it("finds each car's vault through its master assembly, and leaves out templates", async () => {
    const cars = await readCars(client({
      "pm.projects": { data: [{ id: "ic", name: "Alpha 9", car_code: "A9", program: "ic", status: "active" }, { id: "t", name: "Template", status: "template" }, { id: "old", name: "Alpha 8", status: "archived" }], error: null },
      "pm.project_cars": { data: [{ project_id: "ic", file_id: "f1" }], error: null },
      files: { data: [{ id: "f1", vault_id: "vA" }], error: null },
    }));
    expect(cars).toEqual([
      { id: "ic", name: "Alpha 9", code: "A9", program: "ic", archived: false, vaultId: "vA" },
      { id: "old", name: "Alpha 8", code: null, program: null, archived: true, vaultId: null },
    ]);
  });

  it("an older server with no car table still lists the cars, with no vault", async () => {
    const cars = await readCars(client({
      "pm.projects": { data: [{ id: "ic", name: "Alpha 9" }], error: null },
      "pm.project_cars": { data: null, error: { code: "42P01", message: "relation does not exist" } },
    }));
    expect(cars.map((c) => [c.id, c.vaultId])).toEqual([["ic", null]]);
  });
});

/* ---------- Projects ---------- */

describe("Projects follows the car, and the car follows Projects", () => {
  const makePm = () => create<PmSnap>((set) => ({
    hydrated: false, activeProjectId: "", projectData: {},
    setActiveProject: (id: string) => set({ activeProjectId: id }),
  }));

  it("opens the car's season once Projects is read, and on every switch", () => {
    const pm = makePm();
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ev");
    const off = bridgePm(pm);
    // Read with another season remembered by an older build: the car wins, nothing follows back.
    pm.setState({ hydrated: true, activeProjectId: "ic", projectData: { ic: {}, ev: {} } });
    expect(pm.getState().activeProjectId).toBe("ev");
    expect(carStore.get().currentId).toBe("ev");
    chooseCar("ic");
    expect(pm.getState().activeProjectId).toBe("ic");
    off();
  });

  it("a task of the other car opened in Projects switches the car, and says so", () => {
    const pm = makePm();
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const off = bridgePm(pm);
    pm.setState({ hydrated: true, activeProjectId: "ic", projectData: { ic: {}, ev: {} } });
    pm.getState().setActiveProject("ev");
    expect(carStore.get().currentId).toBe("ev");
    expect(carStore.get().said?.text).toBe("Switched to Alpha 9e. Projects went to its season.");
    off();
  });

  it("a season just made, not in the list yet, asks for the list again", () => {
    const pm = makePm();
    const again = vi.fn();
    startCars(UID);
    setCars(UID, [IC]);
    const off = bridgePm(pm, again);
    pm.setState({ hydrated: true, activeProjectId: "ic", projectData: { ic: {}, n: {} } });
    pm.getState().setActiveProject("n");
    expect(again).toHaveBeenCalled();
    expect(carStore.get().currentId).toBe("n");
    off();
  });
});

/* ---------- Vault ---------- */

function fakeVault(o: { vaultId: string | null; vaults?: string[]; refuse?: string | null; later?: boolean }) {
  const setVault = vi.fn((id: string) => {
    if (o.refuse) return o.refuse;
    // `later`: as React does, the open vault changes after the call returns.
    if (!o.later) put(id);
    return null;
  });
  const put = (id: string | null) => vaultStore.set({ ...(vaultStore.get() ?? {}), vaultId: id, setVault } as unknown as VaultServices);
  vaultStore.set({ vaultId: o.vaultId, vaults: (o.vaults ?? ["vA", "vB", "vOld", "vX"]).map((id) => ({ id, name: id })), vaultsState: "ready", setVault } as unknown as VaultServices);
  return { setVault, put };
}

describe("the Vault follows the car", () => {
  it("switches to the car's vault, where that vault was left", () => {
    localStorage.setItem("helios.next.vault.vB", JSON.stringify({ kind: "recent" }));
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    chooseCar("ev");
    expect(v.setVault).toHaveBeenCalledWith("vB");
    expect(vaultStore.get()?.vaultId).toBe("vB");
    expect(nav.placeOf("vault")).toEqual({ kind: "recent" });
    off();
  });

  it("never interrupts a transfer: it waits, then switches when it is done", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    jobs.file("f1", { verb: "checkin", phase: "running" });
    chooseCar("ev");
    expect(v.setVault).not.toHaveBeenCalled();
    expect(carStore.get().waiting).toEqual({ carId: "ev", vaultId: "vB", why: "busy" });
    expect(vaultStore.get()?.vaultId).toBe("vA");
    jobs.file("f1", null);
    expect(v.setVault).toHaveBeenCalledWith("vB");
    expect(carStore.get().waiting).toBeNull();
    off();
  });

  it("a sync pass counts as a transfer too", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    syncStore.set({ enabled: true, status: { busy: true }, resume: () => {} } as never);
    chooseCar("ev");
    expect(v.setVault).not.toHaveBeenCalled();
    syncStore.set({ enabled: true, status: { busy: false }, resume: () => {} } as never);
    expect(v.setVault).toHaveBeenCalledWith("vB");
    off();
  });

  it("Keep the vault where it is stops waiting; the car stays switched", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    jobs.file("f1", { verb: "get", phase: "running" });
    chooseCar("ev");
    expect(carMenu().some((i) => !!i && i !== "-" && "label" in i && i.label === "Keep the vault where it is")).toBe(true);
    keepVault();
    jobs.file("f1", null);
    expect(v.setVault).not.toHaveBeenCalled();
    expect(carStore.get().currentId).toBe("ev");
    expect(carStore.get().waiting).toBeNull();
    off();
  });

  it("a car with no vault chosen in Admin leaves the vault alone", () => {
    startCars(UID);
    setCars(UID, [IC, car("x", "Beta")]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    chooseCar("x");
    expect(v.setVault).not.toHaveBeenCalled();
    off();
  });

  it("at start, a past year's vault stays open; another car's vault does not", () => {
    startCars(UID);
    setCars(UID, [IC, EV, OLD]);
    chooseCar("ev");
    const v = fakeVault({ vaultId: "vX" });
    let off = bridgeVault();
    expect(v.setVault).not.toHaveBeenCalled();
    off();
    const w = fakeVault({ vaultId: "vA" });
    off = bridgeVault();
    expect(w.setVault).toHaveBeenCalledWith("vB");
    off();
  });

  it("waits for the Vault to come up, then opens the car's vault", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const off = bridgeVault();
    chooseCar("ev");
    const v = fakeVault({ vaultId: "vA" });
    expect(v.setVault).toHaveBeenCalledWith("vB");
    off();
  });

  it("a file of the other car's vault, opened from Search or a notice, switches the car", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    v.put("vB");
    expect(carStore.get().currentId).toBe("ev");
    expect(carStore.get().said?.text).toBe("Switched to Alpha 9e. Its vault was opened.");
    // A vault of no car, or of two, moves nothing.
    v.put("vX");
    expect(carStore.get().currentId).toBe("ev");
    off();
  });

  it("two cars in one vault: switching between them leaves the vault", () => {
    startCars(UID);
    setCars(UID, [{ ...IC, vaultId: "vS" }, { ...EV, vaultId: "vS" }]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vS", vaults: ["vS"] });
    const off = bridgeVault();
    chooseCar("ev");
    expect(v.setVault).not.toHaveBeenCalled();
    v.put("vS");
    expect(carStore.get().currentId).toBe("ev");
    off();
  });
});

/* ---------- Agora ---------- */

describe("Agora follows the car", () => {
  it("one car chosen there becomes the new car; Both cars stays both", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const off = bridgeAgora();
    localStorage.setItem(AGORA_CAR_KEY, "ic");
    chooseCar("ev");
    expect(localStorage.getItem(AGORA_CAR_KEY)).toBe("ev");
    localStorage.removeItem(AGORA_CAR_KEY);
    chooseCar("ic");
    expect(localStorage.getItem(AGORA_CAR_KEY)).toBeNull();
    off();
  });
});

/* ---------- the switcher ---------- */

describe("the switcher", () => {
  const show = (where: "side" | "bar" = "side") => render(<NxScope><CarSwitch where={where} /></NxScope>);

  it("one car: its name, no menu, and the key is left alone", () => {
    startCars(UID);
    setCars(UID, [IC]);
    show();
    expect(screen.getByText("Alpha 9")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(openCarMenu()).toBe(false);
  });

  it("no cars, or signed out: nothing", () => {
    const { container } = show();
    expect(container.textContent).toBe("");
  });

  it("several: a button that lists them, current checked, past seasons apart", () => {
    startCars(UID);
    setCars(UID, [IC, EV, OLD]);
    chooseCar("ic");
    show();
    fireEvent.click(screen.getByRole("button", { name: /Car: Alpha 9\. Switch car/ }));
    const items = (h.menu ?? []) as ({ label?: string; checked?: boolean; head?: string; run?: () => void } | string)[];
    const labels = items.map((i) => (typeof i === "string" ? i : (i.label ?? `#${i.head}`)));
    expect(labels).toEqual(["#Work on", "Alpha 9e", "Alpha 9", "-", "#Past seasons", "Alpha 8"]);
    expect(items.find((i) => typeof i !== "string" && i.label === "Alpha 9")).toMatchObject({ checked: true });
    act(() => (items.find((i) => typeof i !== "string" && i.label === "Alpha 9e") as { run: () => void }).run());
    expect(carStore.get().currentId).toBe("ev");
    expect(screen.getByRole("button").textContent).toContain("Alpha 9e");
  });

  it("shows for a moment why it moved by itself", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    show();
    act(() => chooseCar("ev", "follow", "Its vault was opened."));
    expect(document.querySelector(".nx-carsaid")?.textContent).toBe("Switched to Alpha 9e. Its vault was opened.");
  });
});

/* ---------- review fixes ---------- */

const labelsOf = (items: unknown[]) => items.map((i) => (typeof i === "string" ? i : i && typeof i === "object" ? ((i as { label?: string; head?: string }).label ?? `#${(i as { head: string }).head}`) : null));
const itemOf = (items: unknown[], label: string) => items.find((i) => !!i && typeof i === "object" && (i as { label?: string }).label === label) as { label: string; run: () => void; why?: string | null; checked?: boolean } | undefined;

describe("M1: the vault never switches under the person's hands", () => {
  it("an open line, plan or dialog in the Vault holds the switch; it says so and offers Switch the vault now", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    setVaultHeld(true);
    chooseCar("ev");
    expect(v.setVault).not.toHaveBeenCalled();
    expect(carStore.get().waiting).toEqual({ carId: "ev", vaultId: "vB", why: "held" });
    const now = itemOf(carMenu(), "Switch the vault now, closing what is open");
    expect(now?.why ?? null).toBeNull();
    act(() => switchVaultNow());
    expect(v.setVault).toHaveBeenCalledWith("vB");
    expect(carStore.get().waiting).toBeNull();
    off();
  });

  it("when the line closes, the waiting switch goes through", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    setVaultHeld(true);
    chooseCar("ev");
    expect(v.setVault).not.toHaveBeenCalled();
    setVaultHeld(false);
    expect(v.setVault).toHaveBeenCalledWith("vB");
    off();
  });

  it("Switch the vault now still never cuts a transfer", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    jobs.file("f1", { verb: "checkin", phase: "running" });
    chooseCar("ev");
    expect(carStore.get().waiting?.why).toBe("busy");
    expect(itemOf(carMenu(), "Switch the vault now, closing what is open")?.why).toMatch(/sent or got/);
    switchVaultNow();
    expect(v.setVault).not.toHaveBeenCalled();
    off();
  });
});

describe("M3: at start the server's link wins over last time's", () => {
  it("waits for the list from the server, then opens the car's new vault", () => {
    // Last time the car was in vOld; an admin has since pointed it at vA.
    startCars(UID);
    setCars(UID, [{ ...IC, vaultId: "vOld" }, EV]);
    chooseCar("ic");
    __resetCars();
    startCars(UID);
    const v = fakeVault({ vaultId: "vOld" });
    const off = bridgeVault();
    expect(v.setVault).not.toHaveBeenCalled();
    setCars(UID, [IC, EV]);
    expect(v.setVault).toHaveBeenCalledWith("vA");
    off();
  });

  it("the current car pointed at another vault while open: the vault follows", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    setCars(UID, [{ ...IC, vaultId: "vX" }, EV]);
    expect(v.setVault).toHaveBeenCalledWith("vX");
    off();
  });
});

describe("L3: the vault the bridge asked for is not a choice of the person", () => {
  it("A, B, A before the vault answers ends on A", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA", later: true });
    const off = bridgeVault();
    chooseCar("ev");
    chooseCar("ic");
    v.put("vB"); // the first ask lands
    expect(carStore.get().currentId).toBe("ic");
    expect(v.setVault).toHaveBeenLastCalledWith("vA");
    v.put("vA");
    expect(carStore.get().currentId).toBe("ic");
    expect(vaultStore.get()?.vaultId).toBe("vA");
    off();
  });
});

describe("L1, L2: a vault kept by hand", () => {
  it("Keep the vault where it is lasts past a restart; picking the car again goes back to its vault", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    let v = fakeVault({ vaultId: "vA" });
    let off = bridgeVault();
    jobs.file("f1", { verb: "get", phase: "running" });
    chooseCar("ev");
    keepVault();
    jobs.file("f1", null);
    off();
    // Restart: still on vA, which is the other car's vault.
    __resetCars();
    startCars(UID);
    setCars(UID, [IC, EV]);
    v = fakeVault({ vaultId: "vA" });
    off = bridgeVault();
    expect(v.setVault).not.toHaveBeenCalled();
    // Choosing the checked car again asks for its vault.
    chooseCar("ev");
    expect(v.setVault).toHaveBeenCalledWith("vB");
    off();
  });

  it("a past year's vault opened by hand stays after a restart", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    let v = fakeVault({ vaultId: "vA" });
    let off = bridgeVault();
    v.put("vX");
    off();
    __resetCars();
    startCars(UID);
    setCars(UID, [IC, EV]);
    v = fakeVault({ vaultId: "vX" });
    off = bridgeVault();
    expect(v.setVault).not.toHaveBeenCalled();
    off();
  });
});

describe("M2, L5: the Projects season menu", () => {
  it("lists Projects' seasons when the car list is not there, checked by Projects' own season", () => {
    startCars(UID);
    const items = carMenu({ seasons: [{ id: "ic", name: "Alpha 9" }, { id: "ev", name: "Alpha 9e" }], activeId: "ev" });
    expect(labelsOf(items)).toEqual(["#Work on", "Alpha 9e", "Alpha 9"]);
    expect(itemOf(items, "Alpha 9e")?.checked).toBe(true);
  });

  it("adds a season only Projects knows", () => {
    startCars(UID);
    setCars(UID, [IC]);
    chooseCar("ic");
    const items = carMenu({ seasons: [{ id: "ic", name: "Alpha 9" }, { id: "n", name: "Alpha 10" }], activeId: "n" });
    expect(labelsOf(items)).toEqual(["#Work on", "Alpha 10", "Alpha 9"]);
    expect(itemOf(items, "Alpha 10")?.checked).toBe(true);
    expect(itemOf(items, "Alpha 9")?.checked).toBe(false);
  });
});

describe("L6: the key", () => {
  it("Settings lists Switch car only with more than one car", () => {
    const has = () => KEY_GROUPS.some((g) => shownRows(g).some((r) => r.act === "Switch car"));
    startCars(UID);
    setCars(UID, [IC]);
    expect(has()).toBe(false);
    setCars(UID, [IC, EV]);
    expect(has()).toBe(true);
  });
});

/* ---------- re-review ---------- */

describe("N1: a hidden Vault with something open still holds", () => {
  it("an open line, plan or question holds, whether the Vault is on screen or not", () => {
    expect(holdsFor({ line: { kind: "checkin" }, ask: null, plan: null })).toBe(true);
    expect(holdsFor({ line: null, ask: { kind: "discard" }, plan: null })).toBe(true);
    expect(holdsFor({ line: null, ask: null, plan: { op: "get" } })).toBe(true);
    expect(holdsFor({ line: null, ask: null, plan: null })).toBe(false);
  });
});

describe("N2: Switch the vault now says what it closes", () => {
  it("names closing what is open", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    setVaultHeld(true);
    chooseCar("ev");
    expect(labelsOf(carMenu())).toContain("Switch the vault now, closing what is open");
    off();
  });
});

describe("N3: an ask that cannot land does not block the next", () => {
  const three = () => {
    startCars(UID);
    setCars(UID, [IC, EV, car("x", "Gamma", { vaultId: "vX" })]);
    chooseCar("ic");
  };
  it("the asked vault left the list", () => {
    three();
    const v = fakeVault({ vaultId: "vA", later: true });
    const off = bridgeVault();
    chooseCar("ev");
    vaultStore.set({ ...vaultStore.get()!, vaults: [{ id: "vA" }, { id: "vX" }] } as unknown as VaultServices);
    chooseCar("x");
    expect(v.setVault).toHaveBeenLastCalledWith("vX");
    off();
  });
  it("signed out and in again", () => {
    three();
    const v = fakeVault({ vaultId: "vA", later: true });
    const off = bridgeVault();
    chooseCar("ev");
    startCars(null);
    // Back in on Gamma (picked elsewhere meanwhile): the ask for vB from before must not hold it up.
    localStorage.setItem(rememberKey(UID), "x");
    startCars(UID);
    setCars(UID, [IC, EV, car("x", "Gamma", { vaultId: "vX" })]);
    expect(v.setVault).toHaveBeenLastCalledWith("vX");
    off();
  });
});

describe("N4: a vault re-pointed in Admin says so", () => {
  it("shows the bubble when the vault moves because the link changed", () => {
    startCars(UID);
    setCars(UID, [IC, EV]);
    chooseCar("ic");
    const v = fakeVault({ vaultId: "vA" });
    const off = bridgeVault();
    setCars(UID, [{ ...IC, vaultId: "vX" }, EV]);
    expect(v.setVault).toHaveBeenCalledWith("vX");
    expect(carStore.get().said?.text).toBe("Alpha 9's vault was changed in Admin. Its new vault is open.");
    off();
  });
});
