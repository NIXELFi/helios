import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ErrorBlock, Face, NxScope, TickLine, assignFaces, faceFill, isExpired, openMenu, closeFloat } from "../kit";
import { shelves } from "../vault/rows";
import { getWhy, serverWhy } from "../vault/guards";
import type { VaultServices } from "../vault/services/store";
import type { Folder, VaultFile } from "../../modules/vault/data/types";
import { OPEN_AUTH_EVENT } from "../../lib/open-auth";

afterEach(() => {
  act(() => closeFloat(false));
  cleanup();
});

describe("faces", () => {
  it("a face drawn before the directory came follows it", () => {
    const { container } = render(<Face name="Maya Okafor" />);
    const el = container.querySelector<HTMLElement>(".nx-face")!;
    const team = Array.from({ length: 9 }, (_, i) => `Person ${i}`).concat("Maya Okafor");
    act(() => assignFaces([team]));
    const want = document.createElement("i");
    want.style.background = faceFill("Maya Okafor");
    expect(el.style.background).toBe(want.style.background);
    expect(new Set(team.map(faceFill)).size).toBe(10);
    act(() => assignFaces([]));
  });
});

describe("floats over a panel", () => {
  it("only the newest scope draws the menu", () => {
    render(<><NxScope><i /></NxScope><NxScope><i /></NxScope></>);
    act(() => openMenu({ x: 5, y: 5 }, [{ label: "One" }]));
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(document.querySelectorAll(".nx-live").length).toBe(2);
  });
});

describe("errors", () => {
  it("a session that ran out says so and offers the sign in", () => {
    const asked = vi.fn();
    window.addEventListener(OPEN_AUTH_EVENT, asked);
    render(<ErrorBlock detail="PGRST301: JWT expired">Agora could not be read.</ErrorBlock>);
    expect(screen.getByText("Your sign in ran out.")).toBeInTheDocument();
    act(() => screen.getByText("Sign in again...").click());
    expect(asked).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_AUTH_EVENT, asked);
    expect(isExpired("canceling statement due to statement timeout")).toBe(false);
  });
  it("a version with no date prints no lone comma", () => {
    render(<TickLine label="v" value="a" onChange={() => {}} items={[{ id: "a", label: "v1", date: "", person: "Maya", picture: null, describe: "x" } as never]} />);
    expect(document.querySelector(".nx-tickcap")!.textContent).not.toMatch(/,/);
  });
});

describe("a kept list", () => {
  const v = (o: Partial<VaultServices>) => ({ offlineSince: null, filesError: null, foldersError: null, locksError: null, lockByFile: new Map(), vaultPath: "/h", rootMissing: false, localFiles: [], ...o }) as VaultServices;
  it("is for looking: a lock list older than its failure is not acted on", () => {
    expect(serverWhy(v({}))).toBeNull();
    expect(serverWhy(v({ locksError: "Asking the vault again" }))).toBe("Could not ask who has it");
    expect(serverWhy(v({ filesError: "x" }))).toBe("The vault did not answer");
    expect(serverWhy(v({ lockByFile: null }))).toBe("Asking the vault");
    expect(getWhy(v({ filesError: "x" }))).toBe("The vault did not answer");
  });
});

describe("a place with nothing but folders", () => {
  const folder = (id: string, parent: string | null): Folder => ({ id, vault_id: "v", parent_id: parent, name: id, created_at: "x" });
  const file = (id: string, folder_id: string | null, at: string, name = `${id}.SLDPRT`): VaultFile => ({ id, vault_id: "v", folder_id, name, latest_version_id: id, created_at: at, published_at: at, latest: { id, file_id: id, version_num: 1, sha256: id, size_bytes: 1, author_id: "a", comment: null, parent_version_id: null, revision: null, created_at: at } });
  it("pictures come from any depth, newest first, parts only, and only what this computer has", () => {
    const folders = [folder("sus", null), folder("up", "sus"), folder("deep", "up"), folder("aero", null), folder("loopA", "loopB"), folder("loopB", "loopA")];
    const files = [file("old", "deep", "2026-01-01"), file("new", "up", "2026-03-01"), file("sheet", "sus", "2026-04-01", "sheet.SLDDRW"), file("gone", "up", "2026-05-01"), file("root", null, "2026-06-01"), file("l", "loopA", "2026-06-01")];
    const m = shelves(["sus", "aero"], files, folders, (f) => f.id !== "gone", 2);
    expect(m.get("sus")!.parts.map((f) => f.id)).toEqual(["new", "old"]);
    expect(m.get("sus")!.newest!.id).toBe("gone");
    expect(m.get("aero")).toEqual({ newest: null, parts: [] });
  });
});
