import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
const writeFile = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile }));
import { saveFile } from "../capabilityHandlers";

describe("a plugin saving a file", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    save.mockReset();
    writeFile.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });
  it("asks where, writes there, and says true", async () => {
    save.mockResolvedValue("/home/out.csv");
    expect(await saveFile("a,b", "out.csv")).toBe(true);
    expect(save).toHaveBeenCalledWith({ defaultPath: "out.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
    expect(writeFile).toHaveBeenCalledWith("/home/out.csv", new TextEncoder().encode("a,b"));
  });
  it("says false when the person cancels, and writes nothing", async () => {
    save.mockResolvedValue(null);
    expect(await saveFile(new Uint8Array([1]), "x.bin")).toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
  });
  it("never lets a suggested name choose a folder", async () => {
    save.mockResolvedValue(null);
    await saveFile("x", "../../etc/pass\\wd.txt");
    expect(save.mock.calls[0]![0].defaultPath).toBe("wd.txt");
  });
  it("a failed write is an error, not a success", async () => {
    save.mockResolvedValue("/ro/x.txt");
    writeFile.mockRejectedValue(new Error("denied"));
    await expect(saveFile("x", "x.txt")).rejects.toThrow("denied");
  });
});
