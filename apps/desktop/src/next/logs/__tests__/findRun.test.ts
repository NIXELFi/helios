import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ picked: "", opened: [] as { id: string }[], remove: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => h.picked }));
vi.mock("../../../lib/logs/logs-store", () => ({ logs: { get: () => ({ runs: [{ id: "user:/a.csv", path: "/a.csv" }], sessions: [] }), add: async () => ({ opened: h.opened, failures: [] }), remove: h.remove } }));
vi.mock("../model", () => ({ showOpened: () => {}, did: () => {} }));

import { findRun } from "../runs";

beforeEach(() => h.remove.mockClear());

it("the same file again keeps the run", async () => {
  h.picked = "/a.csv"; h.opened = [{ id: "user:/a.csv" }];
  await findRun("user:/a.csv");
  expect(h.remove).not.toHaveBeenCalled();
});
it("another file takes the place of the old one", async () => {
  h.picked = "/b.csv"; h.opened = [{ id: "user:/b.csv" }];
  await findRun("user:/a.csv");
  expect(h.remove).toHaveBeenCalledWith("user:/a.csv");
});
