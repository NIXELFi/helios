import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ setZoom: vi.fn() }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom: h.setZoom }) }));
import { DEFAULT_PREFS, sanitize } from "../prefs";
import { applyTextSize, stepTextSize, textSizeKey } from "../text-size";

const key = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, code: "", ctrlKey: false, metaKey: false, altKey: false, ...o });

describe("text size", () => {
  it("steps through the offered sizes and stops at the ends", () => {
    expect(stepTextSize(100, 1)).toBe(110);
    expect(stepTextSize(150, 1)).toBe(150);
    expect(stepTextSize(90, -1)).toBe(90);
    expect(stepTextSize(125, 0)).toBe(100);
    expect(stepTextSize(133, 1)).toBe(110);
  });

  it("is kept with the settings, and a damaged value is normal", () => {
    expect(DEFAULT_PREFS.textSize).toBe(100);
    expect(sanitize({ textSize: 125 }).textSize).toBe(125);
    expect(sanitize({ textSize: 400 }).textSize).toBe(100);
    expect(sanitize({ textSize: "big" }).textSize).toBe(100);
  });

  it("Ctrl on Windows, Cmd on a Mac, with = + - 0 and the keypad", () => {
    expect(textSizeKey(key("=", { ctrlKey: true }), false)).toBe(1);
    expect(textSizeKey(key("+", { ctrlKey: true }), false)).toBe(1);
    expect(textSizeKey(key("-", { ctrlKey: true }), false)).toBe(-1);
    expect(textSizeKey(key("0", { ctrlKey: true }), false)).toBe(0);
    expect(textSizeKey(key("", { ctrlKey: true, code: "NumpadAdd" }), false)).toBe(1);
    expect(textSizeKey(key("=", { metaKey: true }), true)).toBe(1);
    // Not without the modifier, not with the other one, not with Alt.
    expect(textSizeKey(key("="), false)).toBeNull();
    expect(textSizeKey(key("=", { metaKey: true }), false)).toBeNull();
    expect(textSizeKey(key("=", { ctrlKey: true }), true)).toBeNull();
    expect(textSizeKey(key("-", { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(textSizeKey(key("e", { ctrlKey: true }), false)).toBeNull();
  });

  afterEach(() => document.documentElement.style.removeProperty("zoom"));
  it("zooms the webview", async () => {
    h.setZoom.mockReset().mockResolvedValue(undefined);
    await applyTextSize(125);
    expect(h.setZoom).toHaveBeenCalledWith(1.25);
    expect(document.documentElement.style.getPropertyValue("zoom")).toBe("");
  });
  it("zooms the page where there is no webview, and normal takes it off", async () => {
    h.setZoom.mockReset().mockRejectedValue(new Error("not in Tauri"));
    const set = vi.spyOn(document.documentElement.style, "setProperty");
    const off = vi.spyOn(document.documentElement.style, "removeProperty");
    await applyTextSize(125);
    expect(set).toHaveBeenCalledWith("zoom", "1.25");
    await applyTextSize(100);
    expect(off).toHaveBeenCalledWith("zoom");
  });
});
