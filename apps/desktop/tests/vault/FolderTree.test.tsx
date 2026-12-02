import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { FolderTree } from "../../src/modules/vault/components/FolderTree";
import type { Folder, VaultFile } from "../../src/modules/vault/data/types";

const folders: Folder[] = [
  { id: "f1", vault_id: "v", parent_id: null, name: "chassis", created_at: "2026-01-01" },
  { id: "f2", vault_id: "v", parent_id: "f1", name: "frame", created_at: "2026-01-01" },
  { id: "f3", vault_id: "v", parent_id: null, name: "powertrain", created_at: "2026-01-01" },
];

describe("<FolderTree>", () => {
  it("renders top-level folders", () => {
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} />);
    // Exact name: the folder ROW is named just "chassis"; the chevron button
    // is named "Expand chassis", so a /chassis/i substring would match both.
    expect(screen.getByRole("button", { name: "chassis" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "powertrain" })).toBeInTheDocument();
  });

  it("does not render nested folders until parent is expanded", () => {
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} />);
    expect(screen.queryByRole("button", { name: /frame/i })).not.toBeInTheDocument();
  });

  it("expands children when parent is expanded", () => {
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} />);
    fireEvent.click(screen.getByLabelText(/expand chassis/i));
    expect(screen.getByRole("button", { name: /frame/i })).toBeInTheDocument();
  });

  it("calls onSelect with the folder id when a row is clicked", () => {
    const onSelect = vi.fn();
    render(<FolderTree folders={folders} selected={null} onSelect={onSelect} />);
    // Exact name targets the row, not the "Expand chassis" chevron button.
    fireEvent.click(screen.getByRole("button", { name: "chassis" }));
    expect(onSelect).toHaveBeenCalledWith("f1");
  });

  it("renders a 'Vault root' entry that calls onSelect(null)", () => {
    const onSelect = vi.fn();
    render(<FolderTree folders={folders} selected="f1" onSelect={onSelect} />);
    const all = screen.getByRole("button", { name: /vault root/i });
    expect(all).toBeInTheDocument();
    fireEvent.click(all);
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("auto-expands the ancestor chain when a deep folder is selected", () => {
    // 'frame' has parent 'chassis'; passing selected='f2' should reveal 'frame'
    // without requiring a manual click on the chassis chevron.
    render(<FolderTree folders={folders} selected="f2" onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /frame/i })).toBeInTheDocument();
  });

  it("marks the selected row with aria-current='page'", () => {
    render(<FolderTree folders={folders} selected="f3" onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /powertrain/i })).toHaveAttribute("aria-current", "page");
  });

  // X6: the expand/collapse chevron must be a real, keyboard-focusable button
  // — not a <span role="none"> that drops it from the a11y tree.
  describe("expand/collapse chevron (X6)", () => {
    it("is a real <button type='button'> exposed in the a11y tree", () => {
      render(<FolderTree folders={folders} selected={null} onSelect={() => {}} />);
      const chevron = screen.getByRole("button", { name: /expand chassis/i });
      expect(chevron.tagName).toBe("BUTTON");
      expect(chevron).toHaveAttribute("type", "button");
    });

    it("toggles expansion on Enter without selecting the folder", () => {
      const onSelect = vi.fn();
      render(<FolderTree folders={folders} selected={null} onSelect={onSelect} />);
      const chevron = screen.getByRole("button", { name: /expand chassis/i });
      fireEvent.keyDown(chevron, { key: "Enter" });
      expect(screen.getByRole("button", { name: /frame/i })).toBeInTheDocument();
      // Activating the chevron must not navigate-select the folder.
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("toggles expansion on Space", () => {
      render(<FolderTree folders={folders} selected={null} onSelect={() => {}} />);
      const chevron = screen.getByRole("button", { name: /expand chassis/i });
      fireEvent.keyDown(chevron, { key: " " });
      expect(screen.getByRole("button", { name: /frame/i })).toBeInTheDocument();
      // Collapse again
      fireEvent.keyDown(screen.getByRole("button", { name: /collapse chassis/i }), { key: " " });
      expect(screen.queryByRole("button", { name: /frame/i })).not.toBeInTheDocument();
    });
  });

  // MARQUEE-LEAK: starting a marquee drag adds window mousemove/mouseup
  // listeners that the old code only removed in onUp. Unmounting mid-drag (e.g.
  // the user switches screens while dragging) leaked them AND let a later
  // mousemove call setMarquee on an unmounted component. The fix is an effect
  // cleanup that tears down any active drag listeners on unmount.
  it("removes window drag listeners on unmount mid-drag (no leak / setState-after-unmount)", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const files: VaultFile[] = [
      { id: "x1", vault_id: "v", folder_id: null, name: "a.sldprt", latest_version_id: null, created_at: "x" },
    ];
    const { container, unmount } = render(
      <FolderTree
        folders={folders}
        files={files}
        selected={null}
        onSelect={() => {}}
        treeSelection={{ files: new Set(), folders: new Set() }}
        onTreeSelectionChange={() => {}}
      />,
    );
    // Begin a marquee: mousedown on the container whitespace, then move past
    // the >4px threshold so the drag (and its window listeners) is live.
    const root = container.firstChild as HTMLElement;
    fireEvent.mouseDown(root, { button: 0, clientX: 0, clientY: 0 });
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 50, clientY: 50, buttons: 1 }));
    });
    const addedMove = addSpy.mock.calls.filter((c) => c[0] === "mousemove").map((c) => c[1]);
    const addedUp = addSpy.mock.calls.filter((c) => c[0] === "mouseup").map((c) => c[1]);
    expect(addedMove.length).toBeGreaterThan(0);

    // Unmount while the drag is still active.
    unmount();

    // The exact move + up handlers added for the drag must have been removed.
    const removedMove = removeSpy.mock.calls.filter((c) => c[0] === "mousemove").map((c) => c[1]);
    const removedUp = removeSpy.mock.calls.filter((c) => c[0] === "mouseup").map((c) => c[1]);
    for (const fn of addedMove) expect(removedMove).toContain(fn);
    for (const fn of addedUp) expect(removedUp).toContain(fn);

    // A post-unmount mousemove must not throw (listener is gone; no setState).
    expect(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 99, clientY: 99 }));
    }).not.toThrow();

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  // V11: reset the shift-select anchor when the folder set changes (vault
  // switch). The two vaults below reuse the SAME file ids in a DIFFERENT
  // order, so a surviving anchor would still be "found" by id in the new
  // vault's row order and drive a wrong shift-range. After the reset the
  // anchor is cleared, so the shift-click collapses to just the clicked row.
  it("resets the shift-select anchor when the folders prop changes (V11)", () => {
    const onTreeSelectionChange = vi.fn();
    // Vault A order: x1 (top), x2 (bottom). Anchor will be set on x1.
    const filesA: VaultFile[] = [
      { id: "x1", vault_id: "v", folder_id: null, name: "a-aaa.sldprt", latest_version_id: null, created_at: "x" },
      { id: "x2", vault_id: "v", folder_id: null, name: "a-zzz.sldprt", latest_version_id: null, created_at: "x" },
    ];
    // Vault B reuses ids x1/x2 but flips their order (x2 top, x1 bottom).
    const filesB: VaultFile[] = [
      { id: "x2", vault_id: "w", folder_id: null, name: "b-aaa.sldprt", latest_version_id: null, created_at: "x" },
      { id: "x1", vault_id: "w", folder_id: null, name: "b-zzz.sldprt", latest_version_id: null, created_at: "x" },
    ];
    const foldersA: Folder[] = [{ id: "fa", vault_id: "v", parent_id: null, name: "alpha", created_at: "x" }];
    const foldersB: Folder[] = [{ id: "fb", vault_id: "w", parent_id: null, name: "beta", created_at: "x" }];

    const { rerender } = render(
      <FolderTree
        folders={foldersA}
        files={filesA}
        selected={null}
        onSelect={() => {}}
        treeSelection={{ files: new Set(), folders: new Set() }}
        onTreeSelectionChange={onTreeSelectionChange}
      />,
    );
    // Plain-click a-aaa (x1) to set the anchor in vault A.
    fireEvent.click(screen.getByText("a-aaa.sldprt"));

    // Switch vaults: new folders + files (ids reused, order flipped).
    rerender(
      <FolderTree
        folders={foldersB}
        files={filesB}
        selected={null}
        onSelect={() => {}}
        treeSelection={{ files: new Set(), folders: new Set() }}
        onTreeSelectionChange={onTreeSelectionChange}
      />,
    );
    onTreeSelectionChange.mockClear();

    // Shift-click b-aaa (x2, now the TOP row). If the stale x1 anchor survived
    // it would be found at the BOTTOM in vault B and select the full x2..x1
    // range. With the anchor reset, only x2 is selected.
    fireEvent.click(screen.getByText("b-aaa.sldprt"), { shiftKey: true });
    expect(onTreeSelectionChange).toHaveBeenCalled();
    const next = onTreeSelectionChange.mock.calls.at(-1)![0];
    expect(next.files.has("x1")).toBe(false);
    expect(next.files.has("x2")).toBe(true);
  });
});

describe("dragging files out of the tree, and back", () => {
  const files = [{ id: "a", vault_id: "v", folder_id: null, name: "Tab.SLDPRT", latest_version_id: null, created_at: "x" }, { id: "b", vault_id: "v", folder_id: null, name: "Rib.SLDPRT", latest_version_id: null, created_at: "x" }] as unknown as VaultFile[];
  const OWN = "application/x-helios-vault-files";
  const back = { types: ["Files", OWN], getData: (t: string) => (t === OWN ? '["a","b"]' : ""), files: [], dropEffect: "" };

  it("a leaf begins it with all that is picked", () => {
    const out = vi.fn();
    const sel = { files: new Set(["a", "b"]), folders: new Set<string>() };
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} treeSelection={sel} onTreeSelectionChange={() => {}} onDragOut={out} />);
    const leaf = screen.getByText("Tab.SLDPRT").closest('[data-row-kind="file"]')!;
    expect(leaf).toHaveAttribute("draggable", "true");
    fireEvent.dragStart(leaf, { dataTransfer: { types: [], setData: () => {} } });
    expect(out.mock.calls[0]![1]).toEqual(["a", "b"]);
  });

  it("our own come back as files and are moved by an admin, all in one go", () => {
    const onMoveFiles = vi.fn();
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} onMoveFiles={onMoveFiles} onDragOut={() => {}} />);
    const row = screen.getByRole("button", { name: "chassis" });
    fireEvent.dragOver(row, { dataTransfer: back });
    expect(row.className).toContain("ring-1 ring-asu-gold");
    fireEvent.drop(row, { dataTransfer: back });
    expect(onMoveFiles.mock.calls).toEqual([[["a", "b"], "f1"]]);
    expect(row.className.split(" ")).not.toContain("ring-asu-gold");
  });

  it("one that looks like ours and is not marked moves nothing", () => {
    const onMoveFiles = vi.fn();
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} onMoveFiles={onMoveFiles} onDragOut={() => {}} />);
    const row = screen.getByRole("button", { name: "chassis" });
    fireEvent.drop(row, { dataTransfer: { types: ["Files"], getData: () => "", files: [{ name: "Tab.SLDPRT" }] } });
    fireEvent.drop(row, { dataTransfer: { types: ["Files", OWN], getData: () => "", files: [{ name: "Tab.SLDPRT" }] } });
    fireEvent.drop(row, { dataTransfer: { types: ["Files", OWN], getData: () => "[]", files: [] } });
    expect(onMoveFiles).not.toHaveBeenCalled();
  });

  it("the row under it is let go of by a drop anywhere", () => {
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} onMoveFiles={() => {}} onDragOut={() => {}} />);
    const row = screen.getByRole("button", { name: "chassis" });
    for (const type of ["drop", "dragend"]) {
      fireEvent.dragOver(row, { dataTransfer: back });
      expect(row.className.split(" ")).toContain("bg-asu-gold/10");
      act(() => void document.body.dispatchEvent(new Event(type, { bubbles: true })));
      expect(row.className.split(" ")).not.toContain("bg-asu-gold/10");
    }
  });

  it("nothing is done with them for others, nor with files from Explorer", () => {
    const onMoveFiles = vi.fn();
    const r = render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} onDragOut={() => {}} />);
    fireEvent.drop(screen.getByRole("button", { name: "chassis" }), { dataTransfer: back });
    r.unmount();
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} onMoveFiles={onMoveFiles} />);
    fireEvent.drop(screen.getByRole("button", { name: "chassis" }), { dataTransfer: { types: ["Files"], getData: () => "", files: [] } });
    expect(onMoveFiles).not.toHaveBeenCalled();
  });

  it("folders among the picks are told, so that it can be said", () => {
    const out = vi.fn();
    render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} treeSelection={{ files: new Set(["a"]), folders: new Set(["f1"]) }} onTreeSelectionChange={() => {}} onDragOut={out} />);
    fireEvent.dragStart(screen.getByText("Tab.SLDPRT").closest('[data-row-kind="file"]')!, { dataTransfer: { types: [], setData: () => {} } });
    expect(out.mock.calls[0]!.slice(1)).toEqual([["a"], 1]);
  });
});

describe("the box that picks rows, and rows that can be dragged", () => {
  const files = ["a", "b", "c"].map((id) => ({ id, vault_id: "v", folder_id: null, name: `${id}.SLDPRT`, latest_version_id: null, created_at: "x" })) as unknown as VaultFile[];
  const three = { files: new Set(["a", "b", "c"]), folders: new Set<string>() };
  const set = (drag: boolean) => {
    const pick = vi.fn();
    const r = render(<FolderTree folders={folders} selected={null} onSelect={() => {}} files={files} treeSelection={three} onTreeSelectionChange={pick} {...(drag ? { onDragOut: () => {} } : {})} />);
    return { pick, root: r.container.firstChild as HTMLElement, leaf: screen.getByText("a.SLDPRT").closest('[data-row-kind="file"]') as HTMLElement, box: () => r.container.querySelector(".pointer-events-none.fixed") };
  };
  const move = (x: number, y: number, buttons = 1) => act(() => void window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, buttons })));

  it("never begins on one, and the picks survive a drag", () => {
    const t = set(true);
    fireEvent.mouseDown(t.leaf, { button: 0, clientX: 5, clientY: 5 });
    move(9, 12);
    fireEvent.dragStart(t.leaf, { dataTransfer: { types: [], setData: () => {} } });
    move(60, 90, 0);
    act(() => void window.dispatchEvent(new MouseEvent("mouseup")));
    expect(t.box()).toBeNull();
    expect(t.pick).not.toHaveBeenCalled();
  });
  it("still begins on one that cannot be", () => {
    const t = set(false);
    fireEvent.mouseDown(t.leaf, { button: 0, clientX: 5, clientY: 5 });
    move(30, 30);
    expect(t.box()).not.toBeNull();
  });
  it("ends when a drag begins, and when the button is found let go of", () => {
    for (const end of [() => fireEvent.dragStart(screen.getByText("b.SLDPRT").closest('[data-row-kind="file"]')!, { dataTransfer: { types: [], setData: () => {} } }), () => move(50, 50, 0)]) {
      const t = set(true);
      fireEvent.mouseDown(t.root, { button: 0, clientX: 5, clientY: 5 });
      move(30, 30);
      expect(t.box()).not.toBeNull();
      act(() => void end());
      expect(t.box()).toBeNull();
      t.pick.mockClear();
      move(80, 80);
      expect(t.box()).toBeNull();
      expect(t.pick).not.toHaveBeenCalled();
      cleanup();
    }
  });
});
