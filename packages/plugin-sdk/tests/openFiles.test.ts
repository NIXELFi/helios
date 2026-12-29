import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("../src/client", () => ({
  HeliosPluginClient: class {
    context = null;
    ready() {
      return Promise.resolve(null);
    }
    call = call;
  },
}));
import { openFile, openFiles } from "../src/index";

const file = (name: string, path?: string) => ({ name, bytes: new Uint8Array([1]), ...(path ? { path } : {}) });

describe("openFiles", () => {
  beforeEach(() => call.mockReset());

  it("asks the host for several files and returns the array", async () => {
    call.mockResolvedValue([file("a.csv"), file("b.csv")]);
    const r = await openFiles({ accept: ".csv" });
    expect(call).toHaveBeenCalledWith("file.read", { accept: ".csv", multiple: true, directory: undefined });
    expect(r.map((f) => f.name)).toEqual(["a.csv", "b.csv"]);
  });

  it("passes directory picks through, keeping each relative path", async () => {
    call.mockResolvedValue([file("run12.dat", "Round8/Hoosier/run12.dat")]);
    const r = await openFiles({ directory: true });
    expect(call).toHaveBeenCalledWith("file.read", { accept: undefined, multiple: true, directory: true });
    expect(r[0]!.path).toBe("Round8/Hoosier/run12.dat");
  });

  it("normalises an older host's single object or null to an array", async () => {
    call.mockResolvedValueOnce(file("a.csv"));
    expect((await openFiles()).map((f) => f.name)).toEqual(["a.csv"]);
    call.mockResolvedValueOnce(null);
    expect(await openFiles()).toEqual([]);
  });

  it("leaves the single-file call unchanged", async () => {
    call.mockResolvedValue(null);
    await openFile({ accept: ".tir" });
    expect(call).toHaveBeenCalledWith("file.read", { accept: ".tir" });
  });
});
