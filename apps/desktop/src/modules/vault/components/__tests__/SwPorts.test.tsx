import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ docs: [] as unknown[], year: null as number | null, here: null as number | null, open: vi.fn(), toast: vi.fn() }));
vi.mock("../../../../lib/platform", () => ({ IS_WINDOWS: true, FILE_MANAGER: "Explorer" }));
vi.mock("../../../../shell/module-activity", () => ({ useModuleLive: () => true }));
vi.mock("../../data/useSwDocs", () => ({ useSwDocs: () => h.docs }));
vi.mock("../../data/useSwYears", async (real) => ({ ...(await real<object>()), useSwYears: () => ({ yearOf: () => h.year, newestHere: h.here }) }));
vi.mock("../../data/sw-open", () => ({ openInSolidWorks: h.open }));
vi.mock("../../data/toast", () => ({ toast: h.toast }));

import { SwChangesBanner } from "../SwChangesBanner";
import { SwFileFacts } from "../SwFileFacts";
import { swUnsaved } from "../../data/sw-unsaved";
import type { Lock, VaultFile } from "../../data/types";

const file = (id: string, name: string) => ({ id, name, folder_id: null }) as VaultFile;
const lock = (file_id: string, user_id: string) => ({ id: file_id, file_id, user_id, released_at: null }) as Lock;
const doc = (path: string, dirty = true) => ({ path, dirty, readOnly: true, visible: true });
const files = [file("a", "Top.SLDASM"), file("b", "Mine.SLDPRT"), file("c", "Theirs.SLDASM")];

afterEach(() => {
  cleanup();
  h.toast.mockReset();
  h.open.mockReset();
});

describe("unsaved in SolidWorks", () => {
  it("is what is not mine, somebody else's first, and nothing while the locks are not known", () => {
    const docs = [doc("C:\\H\\V\\top.sldasm"), doc("C:/H/V/Mine.SLDPRT"), doc("C:/H/V/Theirs.SLDASM"), doc("C:/Other/Top.SLDASM")];
    const locks = [lock("b", "me"), lock("c", "them")];
    expect(swUnsaved(docs, files, [], "C:/H/V", locks, "me").map((x) => [x.file.id, x.holder])).toEqual([["c", "them"], ["a", null]]);
    expect(swUnsaved(docs, files, [], "C:/H/V", null, "me")).toEqual([]);
    expect(swUnsaved([doc("C:/H/V/Top.SLDASM", false)], files, [], "C:/H/V", locks, "me")).toEqual([]);
  });
  it("is shown, hidden, and shown again for the next change in the same file", () => {
    vi.useFakeTimers();
    const ui = () => <SwChangesBanner files={files} folders={[]} vaultPath="C:/H/V" locks={[]} me="me" nameOf={() => null} onSelect={() => {}} />;
    h.docs = [doc("C:/H/V/Top.SLDASM")];
    const { rerender } = render(ui());
    expect(screen.getByTestId("sw-changes").textContent).toContain("Top.SLDASM");
    fireEvent.click(screen.getByText("Hide"));
    expect(screen.queryByTestId("sw-changes")).toBeNull();
    h.docs = [];
    rerender(ui());
    act(() => void vi.advanceTimersByTime(21_000));
    h.docs = [doc("C:/H/V/Top.SLDASM")];
    rerender(ui());
    expect(screen.queryByTestId("sw-changes")).not.toBeNull();
    vi.useRealTimers();
  });
});

describe("what SolidWorks is to a file", () => {
  it("says the year, warns when it is too new, and opens it", async () => {
    h.year = 2026;
    h.here = 2025;
    h.open.mockResolvedValue({ ok: false, text: "It is busy." });
    render(<SwFileFacts name="p.SLDPRT" path="C:/v/p.SLDPRT" sha="x" />);
    expect(screen.getByText("Saved in SolidWorks 2026")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("This computer has 2025");
    await act(async () => { fireEvent.click(screen.getByText("Open in SolidWorks")); });
    expect(h.open).toHaveBeenCalledWith("C:/v/p.SLDPRT", "p.SLDPRT");
    expect(h.toast).toHaveBeenLastCalledWith("It is busy.", "error");
  });
  it("is nothing for other files, and cannot open what is not here", () => {
    h.year = null;
    const { container, rerender } = render(<SwFileFacts name="data.csv" path="C:/v/data.csv" sha="x" />);
    expect(container.textContent).toBe("");
    rerender(<SwFileFacts name="p.SLDPRT" path={null} sha="x" />);
    expect((screen.getByText("Open in SolidWorks") as HTMLButtonElement).disabled).toBe(true);
  });
});
