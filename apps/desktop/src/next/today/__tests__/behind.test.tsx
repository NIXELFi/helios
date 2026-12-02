/** A file that is older here can be got from where it is named, and Check out goes to the Vault without doing it. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ open: vi.fn(), get: vi.fn(), menu: [] as { label?: string; why?: string | null; run?: () => void }[], vault: {} as Record<string, unknown> }));
vi.mock("../../kit", async (o) => ({ ...(await o() as object), PartPicture: () => null, openContextMenu: (_: unknown, m: never) => { h.menu = m; } }));
vi.mock("../../shell", async (o) => ({ ...(await o() as object), ModuleBar: () => null, useModuleActive: () => true, useModuleKeys: () => {}, useModulePlace: () => [{ on: "f" }, () => {}], useShell: () => ({ s: { user: { id: "me" }, setSettingsTab: () => {} }, open: h.open }) }));
vi.mock("../Hero", () => ({ CarPicture: () => null, FileStage: () => null, Hero: (p: { title: string; actions: never; onContextMenu: () => void }) => <section aria-label="hero" onContextMenu={p.onContextMenu}>{p.title}{p.actions}</section> }));
vi.mock("../Film", () => ({ Film: () => null }));
vi.mock("../Plan", () => ({ Plan: () => null }));
vi.mock("../Since", () => ({ Since: () => null }));
vi.mock("../Waiting", () => ({ Waiting: () => null }));
vi.mock("../data/local", async (o) => ({ ...(await o() as object), useLastLog: () => null, useOpened: () => ["f"], usePrevDay: () => null }));
vi.mock("../data/useNow", () => ({ useNow: () => new Date("2026-11-30"), useOnline: () => true }));
vi.mock("../data/useSavedAt", () => ({ useSavedAt: () => null }));
vi.mock("../data/useAgora", () => ({ useTodayAgora: () => null }));
vi.mock("../data/usePm", () => ({ useTodayPm: () => ({ tasks: [], deps: [], users: [], teams: new Set(), teamNames: [], subteams: [], milestones: [], elsewhere: [], many: false, project: null, ready: true, ws: { phase: "ready", refresh: () => {} } }) }));
vi.mock("../data/useVault", () => ({ useTodayVault: () => h.vault }));
vi.mock("../../../modules/org/data/useOrgData", () => ({ useMyCapabilities: () => ({ caps: [], can: () => false, canAnywhere: () => false }) }));

import { View } from "../View";

const file = { id: "f", name: "toe_link.SLDPRT", where: "U", folderId: null, version: 4, size: 10, note: null, by: null, byId: "o", at: "2026-11-01T00:00:00Z", latestSha: "s", local: { path: "/h/f", sha: "t", num: 3 }, state: "behind", holder: null };
beforeEach(() => {
  h.open.mockReset();
  h.get.mockReset().mockResolvedValue({ text: "x" });
  h.vault = { status: "ready", error: null, vaultName: "V", files: [file], byId: new Map([["f", file]]), staleAt: null, known: true, noFolder: false, rootMissing: false, offlineSince: null, spotlightId: null, canEdit: true, get: h.get, getWhy: null, getting: null, getError: null, retry: () => {}, folders: [] };
});
afterEach(cleanup);

it("has a Get on the stage and in the menu", () => {
  render(<View />);
  fireEvent.click(screen.getByText("Get v4"));
  expect(h.get).toHaveBeenCalledWith(["f"]);
  fireEvent.contextMenu(screen.getByLabelText("hero"));
  h.menu.find((i) => i?.label === "Get v4")!.run!();
  expect(h.get).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("Check out..."));
  expect(h.open).toHaveBeenCalledWith("vault", { kind: "file", fileId: "f", then: "checkout" });
});
