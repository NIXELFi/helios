// clipboard.write: the host writes the clipboard for a sandboxed plugin (which
// can't reach it itself). Write-only: text or PNG bytes, nothing else.

import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PluginManifest } from "@helios/plugin-sdk";
import { makeHandlers } from "../capabilityHandlers";

const manifest: PluginManifest = {
  format: 1,
  id: "test.clip",
  name: "clip",
  version: "1.0.0",
  entry: "dist/index.html",
  sdk: "^1.0.0",
  permissions: ["clipboard.write"],
};

const copy = async (params: unknown) => makeHandlers(manifest, { log: () => {}, notify: () => {}, userId: "u" })["clipboard.write"]!(params);

const write = vi.fn(async (_items: unknown[]) => {});
const writeText = vi.fn(async (_t: string) => {});

class FakeClipboardItem {
  constructor(public items: Record<string, Blob>) {}
}

beforeEach(() => {
  write.mockClear();
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { write, writeText }, configurable: true });
  (globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem = FakeClipboardItem;
});

describe("clipboard.write", () => {
  it("writes PNG bytes as an image/png item", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    await copy({ bytes, type: "image/png" });
    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0]![0][0] as FakeClipboardItem;
    const blob = item.items["image/png"]!;
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(4);
  });

  it("writes text", async () => {
    await copy({ text: "a\tb", type: "text/plain" });
    expect(writeText).toHaveBeenCalledWith("a\tb");
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses without a recent click", async () => {
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    await expect(copy({ text: "x", type: "text/plain" })).rejects.toThrow(/click/);
    expect(writeText).not.toHaveBeenCalled();
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    await copy({ text: "x", type: "text/plain" });
    expect(writeText).toHaveBeenCalledTimes(1);
    delete (navigator as { userActivation?: unknown }).userActivation;
  });

  it("refuses anything that isn't text or PNG bytes", async () => {
    await expect(copy({ bytes: new Uint8Array([1]), type: "text/html" })).rejects.toThrow();
    await expect(copy({ type: "image/png" })).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
  });
});
