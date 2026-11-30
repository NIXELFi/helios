import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { openInSolidWorks, swOpenText } from "../sw-open";

const text = (status: string, detail: string | null = null) => swOpenText({ status, detail }, "p.SLDPRT");

beforeEach(() => void invoke.mockReset());

describe("opening in SolidWorks", () => {
  it("says nothing when it opened, was open, or SolidWorks is starting", () => {
    expect(["opened", "active", "starting"].map((s) => text(s))).toEqual([null, null, null]);
  });
  it("says what SolidWorks said", () => {
    expect(text("error", "8192")).toContain("newer SolidWorks");
    expect(text("error", String(8192 + 1))).toContain("newer SolidWorks");
    expect(text("error", "65536")).toContain("close that one first");
    expect(text("error", "4194304")).toContain("damaged");
    expect(text("error", "1")).toBe("SolidWorks did not open p.SLDPRT (error 1).");
    expect(text("error", "-1")).toBe("SolidWorks did not open p.SLDPRT.");
    expect(text("same-name", "C:\\Users\\me\\p.SLDPRT")).toContain("from C:\\Users\\me\\p.SLDPRT");
  });
  it("never takes not knowing for opened", async () => {
    for (const s of ["none", "unreachable", "slow", "failed", "something new"]) expect(text(s)).toBeTruthy();
    invoke.mockRejectedValue("it is not on this computer");
    expect(await openInSolidWorks("C:/v/p.SLDPRT", "p.SLDPRT")).toEqual({ ok: false, text: "Not opened: it is not on this computer." });
    invoke.mockResolvedValue({ status: "opened", detail: null });
    expect((await openInSolidWorks("C:/v/p.SLDPRT", "p.SLDPRT")).ok).toBe(true);
  });
});
