/** An assembly that was just checked in: its references are written a moment after the version. */
import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ list: null as null | { groups: { items: unknown[] }[]; columns: { id: string; cell: (i: never, row: never) => ReactElement }[]; empty?: { props: { children?: unknown } } }, refetch: vi.fn(), refs: new Map<string, { childFileId: string | null; childPathHint: string; quantity?: number | null }[]>() }));
vi.mock("../../../modules/vault/data/useVaultBom", () => ({ useVaultBom: () => ({ data: { files: new Map([["top", { name: "Top.SLDASM", massGrams: null }], ["a", { name: "a.SLDPRT", massGrams: 100 }]]), refs: h.refs }, error: null, refetch: h.refetch }) }));
vi.mock("../cells", () => ({ HereCell: () => null, WithCell: () => null, RowPicture: () => null, hereMark: () => null }));
vi.mock("../services/jobs", async (o) => ({ ...(await o() as object), useRowJobs: () => new Map() }));
vi.mock("../../kit", async (o) => ({ ...(await o() as object), DataList: (p: NonNullable<typeof h.list>) => { h.list = p; return p.empty ?? null; } }));

import { BrowserContext, type Browser } from "../ctx";
import { AssemblyPane } from "../AssemblyPane";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const pane = (createdAt: string, latest = "v2") => {
  const file = { id: "top", vault_id: "v", folder_id: null, name: "Top.SLDASM", latest_version_id: latest, created_at: createdAt, latest: { id: latest, version_num: 2, created_at: createdAt } };
  const v = { vaultId: "v", vault: { id: "v", name: "Car" }, files: [file], fileById: new Map([["top", file]]), states: new Map(), folders: [], folderById: new Map(), nameOf: () => "Someone", perms: {} };
  const b = { v, file: null, sel: { ids: new Set(), hand: false }, setSel: () => {}, openFile: () => {}, say: () => {} } as unknown as Browser;
  return <BrowserContext.Provider value={b}><AssemblyPane inPlace={["top"]} onPeek={() => {}} /></BrowserContext.Provider>;
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); h.refetch.mockReset(); h.refs = new Map(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("a version of a moment ago is still being read: asked for twice more, then no more", async () => {
  const r = render(pane("2026-12-22T11:59:55Z"));
  expect(r.container.textContent).toContain("Reading what is in it");
  await pass(4_900);
  expect(h.refetch).not.toHaveBeenCalled();
  await pass(200);
  expect(h.refetch).toHaveBeenCalledTimes(1);
  await pass(15_000);
  expect(h.refetch).toHaveBeenCalledTimes(2);
  await pass(60_000);
  expect(h.refetch).toHaveBeenCalledTimes(2);
  expect(r.container.textContent).toContain("References not recorded for Top.SLDASM");
});
it("stops asking once they are there", async () => {
  const r = render(pane("2026-12-22T11:59:55Z"));
  await pass(5_100);
  expect(h.refetch).toHaveBeenCalledTimes(1);
  h.refs = new Map([["top", [{ childFileId: "a", childPathHint: "a.SLDPRT" }]]]);
  r.rerender(pane("2026-12-22T11:59:55Z"));
  await pass(60_000);
  expect(h.refetch).toHaveBeenCalledTimes(1);
});
it("asks nothing more once it is closed", async () => {
  const r = render(pane("2026-12-22T11:59:55Z"));
  r.unmount();
  await pass(60_000);
  expect(h.refetch).not.toHaveBeenCalled();
});
it("an old version without references says so at once, and is not asked for again", async () => {
  const r = render(pane("2026-12-20T00:00:00Z"));
  expect(r.container.textContent).toContain("References not recorded for Top.SLDASM");
  await pass(60_000);
  expect(h.refetch).not.toHaveBeenCalled();
});

const piece = (quantity: number | null) => ({ childFileId: "a", childPathHint: "a.SLDPRT", quantity });
const cell = (id: string) => render(h.list!.columns.find((c) => c.id === id)!.cell(h.list!.groups[0]!.items[0] as never, {} as never)).container.textContent;
it("shows how many there are, and what they weigh together", () => {
  h.refs = new Map([["top", [piece(4)]]]);
  const r = render(pane("2026-12-20T00:00:00Z"));
  expect(cell("qty")).toBe("4");
  expect(r.container.textContent).toContain("1 part, 4 pieces, 400 g");
  fireEvent.click(r.getByText("As a parts list"));
  expect(cell("mass")).toBe("400 g");
});
it("a count nobody took is never shown as one", () => {
  h.refs = new Map([["top", [piece(null)]]]);
  const r = render(pane("2026-12-20T00:00:00Z"));
  expect(cell("qty")).toBe("\u2265 1");
  expect(r.container.textContent).toContain("1 part, at least 1 piece, at least 100 g");
  // One of them weighs what it weighs.
  expect(cell("mass")).toBe("100 g");
  fireEvent.click(r.getByText("As a parts list"));
  expect(cell("mass")).toBe("\u2265 100 g");
});
it("everything in it suppressed is not the same as not recorded", () => {
  h.refs = new Map([["top", [piece(0)]]]);
  expect(render(pane("2026-12-20T00:00:00Z")).container.textContent).toContain("Nothing stands in it as it was saved.");
});
