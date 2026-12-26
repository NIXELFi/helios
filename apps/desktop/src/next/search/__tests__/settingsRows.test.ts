import { describe, expect, it, vi } from "vitest";
import { matchScore } from "../../shell/commands";
import { settingsRows } from "../settingsRows";
import { paneOf } from "../../system/settings/SettingsPanel";

const reach = (vault = true) => ({ setSettingsTab: vi.fn(), updatePrefs: vi.fn(), recheck: vi.fn(), vault, theme: "dark" as const });

describe("Settings in the command palette", () => {
  it("each pane is found by name and opens on its own pane", () => {
    const r = reach();
    const rows = settingsRows(r);
    const appearance = rows.find((x) => x.title === "Settings: Appearance")!;
    expect(matchScore("appearance", appearance.title)).toBeGreaterThan(16);
    appearance.run();
    expect(r.setSettingsTab).toHaveBeenCalledWith("appearance");
    expect(paneOf("appearance")).toBe("appearance");
    expect(paneOf("account")).toBe("account");
    expect(paneOf("vault")).toBe("vault");
    expect(paneOf("data")).toBe("computer");
    expect(rows.map((x) => x.title)).toContain("Settings: Shortcuts");
  });

  it("has no Vault pane without a team", () => {
    expect(settingsRows(reach(false)).some((x) => x.title === "Settings: Vault")).toBe(false);
  });

  it("Check for updates asks and shows Updates", () => {
    const r = reach();
    settingsRows(r).find((x) => x.title === "Check for updates")!.run();
    expect(r.recheck).toHaveBeenCalled();
    expect(r.setSettingsTab).toHaveBeenCalledWith("about");
  });

  it("switches the theme, and marks the one in use", () => {
    const r = reach();
    const rows = settingsRows(r);
    expect(rows.find((x) => x.title === "Dark theme")!.checked).toBe(true);
    rows.find((x) => x.title === "Light theme")!.run();
    expect(r.updatePrefs).toHaveBeenCalledWith({ theme: "light" });
  });
});
