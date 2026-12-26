import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginManifest } from "@helios/plugin-sdk";
import { makeHandlers } from "../capabilityHandlers";

type Fake = { name: string; webkitRelativePath: string; arrayBuffer: () => Promise<ArrayBuffer> };
const fake = (name: string, rel = "", byte = 1): Fake => ({ name, webkitRelativePath: rel, arrayBuffer: async () => new Uint8Array([byte]).buffer });

/** Make every `input.click()` "choose" these files (or cancel when null). */
function choose(files: Fake[] | null): { inputs: HTMLInputElement[] } {
  const inputs: HTMLInputElement[] = [];
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    inputs.push(this);
    if (files) {
      Object.defineProperty(this, "files", { value: files, configurable: true });
      this.dispatchEvent(new Event("change"));
    } else this.dispatchEvent(new Event("cancel"));
  });
  return { inputs };
}

const handlers = () => makeHandlers({ id: "t", permissions: ["file.read"] } as unknown as PluginManifest, { log: () => {}, notify: () => {}, userId: null });
const read = (params: unknown) => handlers()["file.read"]!(params as never) as Promise<unknown>;

describe("host file.read", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("without `multiple` still returns one file object (or null)", async () => {
    const { inputs } = choose([fake("a.tir", "", 7), fake("b.tir")]);
    expect(await read({ accept: ".tir" })).toEqual({ name: "a.tir", bytes: new Uint8Array([7]) });
    expect(inputs[0]!.multiple).toBe(false);
    expect(inputs[0]!.accept).toBe(".tir");
    vi.restoreAllMocks();
    choose(null);
    expect(await read({})).toBeNull();
  });

  it("with `multiple` returns an array and enables multi-select", async () => {
    const { inputs } = choose([fake("a.csv"), fake("b.csv")]);
    const r = (await read({ accept: ".csv", multiple: true })) as { name: string; path?: string }[];
    expect(r.map((f) => f.name)).toEqual(["a.csv", "b.csv"]);
    expect(r.every((f) => f.path === undefined)).toBe(true);
    expect(inputs[0]!.multiple).toBe(true);
    expect((inputs[0] as unknown as { webkitdirectory: boolean }).webkitdirectory).toBeFalsy();
    expect(inputs[0]!.accept).toBe(".csv");
  });

  it("with `directory` picks a folder, ignores accept and returns relative paths", async () => {
    const { inputs } = choose([fake("run12.dat", "Round8/Hoosier/run12.dat")]);
    const r = (await read({ accept: ".csv", multiple: true, directory: true })) as { name: string; path?: string }[];
    expect(r).toEqual([{ name: "run12.dat", bytes: new Uint8Array([1]), path: "Round8/Hoosier/run12.dat" }]);
    expect((inputs[0] as unknown as { webkitdirectory: boolean }).webkitdirectory).toBe(true);
    expect(inputs[0]!.accept).toBe("");
  });

  it("a cancelled multi pick is an empty array", async () => {
    choose(null);
    expect(await read({ multiple: true })).toEqual([]);
  });
});
