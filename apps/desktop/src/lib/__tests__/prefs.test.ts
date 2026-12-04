import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PREFS,
  PREFS_KEY,
  isQuietNow,
  notificationAllowed,
  readPrefs,
  sanitize,
  UI_ROUND,
  usePrefs,
} from "../prefs";

beforeEach(() => {
  localStorage.clear();
  usePrefs.setState({ prefs: DEFAULT_PREFS });
});

describe("readPrefs", () => {
  it("returns defaults when nothing is stored or the blob is garbage", () => {
    expect(readPrefs()).toEqual(DEFAULT_PREFS);
    localStorage.setItem(PREFS_KEY, "{not json");
    expect(readPrefs()).toEqual(DEFAULT_PREFS);
  });

  it("deep-merges a partial stored blob over the defaults", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, landing: "logs", notifications: { vault: false } }));
    const p = readPrefs();
    expect(p.landing).toBe("logs");
    expect(p.notifications.vault).toBe(false);
    expect(p.notifications.updates).toBe(true);
    expect(p.notifications.quiet).toEqual(DEFAULT_PREFS.notifications.quiet);
  });

  it("ignores values outside the allowed set", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, landing: "vault", closeToTray: "yes" }));
    const p = readPrefs();
    expect(p.landing).toBe(DEFAULT_PREFS.landing);
    expect(p.closeToTray).toBe(true);
  });

  it("theme defaults to dark and rejects unknown values", () => {
    expect(readPrefs().theme).toBe("dark");
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, theme: "sepia" }));
    expect(readPrefs().theme).toBe("dark");
    usePrefs.getState().update({ theme: "light" });
    expect(readPrefs().theme).toBe("light");
  });

  it("auto-update defaults on and round-trips", () => {
    expect(readPrefs().autoUpdate).toBe(true);
    usePrefs.getState().update({ autoUpdate: false });
    expect(readPrefs().autoUpdate).toBe(false);
  });
});

describe("new look by default (one move, then the user's choice)", () => {
  /** The store as a fresh boot builds it from what is in localStorage. */
  async function boot() {
    vi.resetModules();
    return (await import("../prefs")).usePrefs.getState().prefs;
  }
  const stored = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");

  it("a fresh install starts on the new look", async () => {
    expect(DEFAULT_PREFS.ui).toBe("next");
    expect((await boot()).ui).toBe("next");
  });

  it("a blob from before the move goes to the new look, even if it said classic, and the move is saved", async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, ui: "classic", landing: "logs" }));
    const p = await boot();
    expect(p.ui).toBe("next");
    expect(p.landing).toBe("logs");
    expect(stored()).toMatchObject({ ui: "next", uiRound: UI_ROUND, landing: "logs" });
  });

  it("classic chosen after the move stays classic on every later start", async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, ui: "classic" }));
    vi.resetModules();
    const mod = await import("../prefs");
    expect(mod.usePrefs.getState().prefs.ui).toBe("next"); // the move
    mod.usePrefs.getState().update({ ui: "classic" }); // then they switch back
    expect(stored()).toMatchObject({ ui: "classic", uiRound: UI_ROUND });
    expect((await boot()).ui).toBe("classic");
    expect((await boot()).ui).toBe("classic");
    expect(readPrefs().ui).toBe("classic");
  });

  it("an unrelated settings change keeps the classic choice", async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, ui: "classic", uiRound: UI_ROUND }));
    vi.resetModules();
    const mod = await import("../prefs");
    mod.usePrefs.getState().update({ theme: "light" });
    expect(stored()).toMatchObject({ ui: "classic", uiRound: UI_ROUND, theme: "light" });
  });

  it("a blob already moved is not rewritten at boot", async () => {
    const blob = JSON.stringify({ v: 1, ui: "classic", uiRound: UI_ROUND });
    localStorage.setItem(PREFS_KEY, blob);
    expect((await boot()).ui).toBe("classic");
    expect(localStorage.getItem(PREFS_KEY)).toBe(blob);
  });

  it("garbage in ui or uiRound falls to the new look", () => {
    expect(sanitize({ ui: "classic", uiRound: "1" }).ui).toBe("next");
    expect(sanitize({ ui: "classic", uiRound: Number.NaN }).ui).toBe("next");
    expect(sanitize({ ui: "pink", uiRound: UI_ROUND }).ui).toBe("next");
    expect(sanitize({ ui: "classic", uiRound: UI_ROUND }).ui).toBe("classic");
  });
});

describe("usePrefs store", () => {
  it("update() merges and persists", () => {
    usePrefs.getState().update({ landing: "last" });
    usePrefs.getState().update({ notifications: { enabled: false } });
    const stored = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    expect(stored.landing).toBe("last");
    expect(stored.notifications.enabled).toBe(false);
    expect(stored.notifications.vault).toBe(true);
    expect(usePrefs.getState().prefs.notifications.enabled).toBe(false);
  });
});

describe("isQuietNow", () => {
  const quiet = { enabled: true, start: "22:00", end: "07:00" };
  const at = (h: number, m = 0) => new Date(2026, 8, 16, h, m);
  it("handles a window that wraps midnight", () => {
    expect(isQuietNow(quiet, at(23))).toBe(true);
    expect(isQuietNow(quiet, at(3))).toBe(true);
    expect(isQuietNow(quiet, at(6, 59))).toBe(true);
    expect(isQuietNow(quiet, at(7))).toBe(false);
    expect(isQuietNow(quiet, at(12))).toBe(false);
    expect(isQuietNow(quiet, at(21, 59))).toBe(false);
  });
  it("handles a same-day window", () => {
    const q = { enabled: true, start: "12:00", end: "13:30" };
    expect(isQuietNow(q, at(12, 30))).toBe(true);
    expect(isQuietNow(q, at(14))).toBe(false);
  });
  it("is never quiet when disabled or when start equals end", () => {
    expect(isQuietNow({ ...quiet, enabled: false }, at(23))).toBe(false);
    expect(isQuietNow({ enabled: true, start: "09:00", end: "09:00" }, at(9))).toBe(false);
  });
});

describe("notificationAllowed", () => {
  it("respects the master switch, the per-source switch and quiet hours", () => {
    const p = DEFAULT_PREFS;
    const day = new Date(2026, 8, 16, 12);
    expect(notificationAllowed("vault", p, day)).toBe(true);
    expect(notificationAllowed("vault", { ...p, notifications: { ...p.notifications, enabled: false } }, day)).toBe(false);
    expect(notificationAllowed("vault", { ...p, notifications: { ...p.notifications, vault: false } }, day)).toBe(false);
    expect(notificationAllowed("updates", { ...p, notifications: { ...p.notifications, vault: false } }, day)).toBe(true);
    const night = new Date(2026, 8, 16, 23);
    const quietOn = { ...p, notifications: { ...p.notifications, quiet: { enabled: true, start: "22:00", end: "07:00" } } };
    expect(notificationAllowed("vault", quietOn, night)).toBe(false);
    expect(notificationAllowed("vault", quietOn, day)).toBe(true);
  });
});
