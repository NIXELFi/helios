// The project tree: overview, then one section per block kind with its folders
// and items, then the changelog. Everything is editable in place: rename,
// folders, move (menu or drag and drop), duplicate, delete.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  IconChartLine,
  IconChevronRight,
  IconDots,
  IconFilter,
  IconFolder,
  IconFolderOpen,
  IconHistory,
  IconLayoutGrid,
  IconLayoutDashboard,
  IconPlus,
  IconTable,
  IconTarget,
  IconWheel,
  type Icon as TablerIcon,
} from "@tabler/icons-react";
import { VARIANT_LABEL, type MfVariant } from "@helios/tire-core";
import { isInHelios } from "../host";
import { Btn, Check, Confirm, cx, Icon } from "../nx/kit";
import {
  addFolder,
  deleteFolder,
  deleteItem,
  deleteMany,
  duplicateItem,
  duplicateMany,
  folderItemIds,
  folderTreeIds,
  moveTo,
  combineProcessed,
  newProcessed,
  newFit,
  newCompare,
  newPlot,
  newTemplateModel,
  placeQuiet,
  PLOT_LABEL,
  renameFolder,
  renameItem,
  renameMany,
  renameSection,
  sectionLabel,
  toggleCollapsed,
  usedBy,
} from "../project/actions";
import { findItem, getProject, itemsOf, select, useProject, useUi } from "../project/store";
import type { BlockKind, PlotKind, Selection, TireProject, TreeFolder } from "../project/types";
import { KIND_LABEL, LIST_KEY, treeOf } from "../project/types";
import { exportFolder, exportSection, importFilesDialog, importFolderDialog, importZipDialog, IMPORT_ACCEPT, type ImportTarget } from "../project/bundle";
import { ContextMenu } from "./ContextMenu";
import type { MenuItem } from "./Menu";

export const KIND_ICON: Record<BlockKind, TablerIcon> = {
  dataset: IconTable,
  collection: IconFilter,
  model: IconWheel,
  fit: IconTarget,
  plot: IconChartLine,
  compare: IconLayoutGrid,
};

const ORDER: BlockKind[] = ["dataset", "collection", "model", "fit", "plot", "compare"];

type Target = { t: "bulk" } | { t: "add"; kind: BlockKind } | { t: "item"; kind: BlockKind; id: string } | { t: "folder"; id: string } | { t: "section"; kind: BlockKind };
type Editing = string; // "i:<id>" | "f:<id>" | "s:<kind>"
type Drag = { kind: BlockKind; ids: string[] };
type Row = { id: string; kind: BlockKind; folder: boolean; name: string };
type Confirming = { t: "bulk" } | { t: "item"; kind: BlockKind; id: string } | { t: "folder"; id: string };

/** What "+" does for a kind: creation choices (run may be async), plus import choices that place their own results. */
type AddEntry = { label: string; run: () => unknown } | { head: string } | "sep";
type ImportEntry = { label: string; run: (target: ImportTarget) => unknown };

function addEntries(kind: BlockKind): { single: boolean; entries: AddEntry[]; imports: ImportEntry[] } {
  const p = getProject();
  switch (kind) {
    case "dataset":
      return {
        single: false,
        entries: [],
        imports: [
          { label: "Import files…", run: (t) => importFilesDialog(IMPORT_ACCEPT, t) },
          { label: "Import folder…", run: (t) => importFolderDialog(t) },
          { label: "Import folder from .zip…", run: (t) => importZipDialog(t) },
        ],
      };
    case "collection":
      return { single: true, entries: [{ label: "New processed data set", run: () => newProcessed(p.datasets[0] ? [p.datasets[0].id] : []) }], imports: [] };
    case "model":
      return {
        single: false,
        entries: [
          { head: "New from template" },
          ...(["mf61", "mf62", "mf52"] as MfVariant[]).map((v) => ({ label: VARIANT_LABEL[v], run: () => newTemplateModel(v) })),
        ],
        imports: [
          { label: "Import .tir files…", run: (t) => importFilesDialog(".tir,.zip", t) },
          { label: "Import folder…", run: (t) => importFolderDialog(t) },
          { label: "Import folder from .zip…", run: (t) => importZipDialog(t) },
        ],
      };
    case "fit":
      return { single: true, entries: [{ label: "New fit", run: () => newFit(p.models[0]?.id ?? null, p.collections[0]?.id ?? null) }], imports: [] };
    case "plot":
      return {
        single: false,
        entries: (Object.keys(PLOT_LABEL) as PlotKind[]).map((k) => ({
          label: PLOT_LABEL[k],
          run: () => newPlot(k, p.models.slice(0, 2).map((m) => m.id), p.collections.slice(0, 1).map((c) => c.id)),
        })),
        imports: [],
      };
    case "compare":
      return { single: true, entries: [{ label: "New comparison", run: () => newCompare([]) }], imports: [] };
  }
}

const idsOf = (p: TireProject, kind: BlockKind) => itemsOf(p, kind).map((x) => (x as { id: string }).id);

/** Run an add action, then put whatever it created into `folder`. */
async function createIn(kind: BlockKind, folder: string, run: () => unknown): Promise<void> {
  const before = new Set(idsOf(getProject(), kind));
  await run();
  placeQuiet(idsOf(getProject(), kind).filter((i) => !before.has(i)), folder);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function RenameInput({ value, onCommit, onCancel }: { value: string; onCommit: (v: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(text);
    else onCancel();
  };
  return (
    <label className="nx-field nx-sm tl-rename" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(true);
          else if (e.key === "Escape") finish(false);
        }}
        aria-label="Name"
      />
    </label>
  );
}

/** Find/replace plus prefix/suffix over several names, with a live preview. */
function BulkRename({ rows, onApply, onCancel }: { rows: Row[]; onApply: (names: string[]) => void; onCancel: () => void }) {
  const [find, setFind] = useState("");
  const [repl, setRepl] = useState("");
  const [pre, setPre] = useState("");
  const [suf, setSuf] = useState("");
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onCancel]);
  const names = rows.map((r) => pre + (find ? r.name.split(find).join(repl) : r.name) + suf);
  const changed = rows.filter((r, i) => names[i].trim() && names[i].trim() !== r.name).length;
  const field = (label: string, v: string, set: (s: string) => void, auto?: boolean) => (
    <label className="tl-lab">
      <span>{label}</span>
      <span className="nx-field nx-sm">
        <input value={v} autoFocus={auto} onChange={(e) => set(e.target.value)} />
      </span>
    </label>
  );
  return (
    <div className="nx-scrim nx-center" onClick={onCancel}>
      <div className="nx-dialog" role="dialog" onClick={(e) => e.stopPropagation()}>
        <h2 className="nx-h-pane">Rename {rows.length} items</h2>
        <div className="nx-dialogbody tl-block">
          <div className="tl-grid2">
            {field("Find", find, setFind, true)}
            {field("Replace with", repl, setRepl)}
            {field("Prefix", pre, setPre)}
            {field("Suffix", suf, setSuf)}
          </div>
          <div className="tl-renprev">
            {rows.slice(0, 8).map((r, i) => (
              <div key={r.id}>
                <span className="nx-q">{r.name}</span> → <b>{names[i].trim() || r.name}</b>
              </div>
            ))}
            {rows.length > 8 && <div className="nx-q">and {rows.length - 8} more</div>}
          </div>
        </div>
        <div className="nx-acts">
          <Btn onClick={onCancel}>Cancel</Btn>
          <Btn filled disabled={!changed} onClick={() => changed && onApply(names)}>
            Rename {changed}
          </Btn>
        </div>
      </div>
    </div>
  );
}

export function Sidebar() {
  const p = useProject((x) => x);
  const sel = useUi((s) => s.selection);
  const isSel = (s: Selection) => sel.kind === s.kind && ("id" in sel ? "id" in s && s.id === sel.id : true);
  const tree = treeOf(p);

  const [editing, setEditing] = useState<Editing | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; target: Target } | null>(null);
  const [confirm, setConfirm] = useState<Confirming | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  // Multi-selection (display state only, never saved).
  const [multi, setMulti] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [withContents, setWithContents] = useState(false);
  const [bulkRename, setBulkRename] = useState(false);

  /** Visible rows per section, in tree order. */
  const orderOf = (kind: BlockKind): Row[] => {
    const items = itemsOf(p, kind) as unknown as { id: string; name: string }[];
    const known = new Set(tree.folders.map((f) => f.id));
    const out: Row[] = [];
    const walk = (parent: string | null) => {
      for (const f of tree.folders) {
        if (f.kind !== kind || (f.parent ?? null) !== parent) continue;
        out.push({ id: f.id, kind, folder: true, name: f.name });
        if (!tree.collapsed.includes(f.id)) walk(f.id);
      }
      for (const it of items) {
        const where = tree.place[it.id];
        if ((where && known.has(where) ? where : null) === parent) out.push({ id: it.id, kind, folder: false, name: it.name });
      }
    };
    if (!tree.collapsed.includes(kind)) walk(null);
    return out;
  };
  const order: Row[] = ORDER.flatMap(orderOf);
  const selSet = new Set(multi.filter((id) => order.some((r) => r.id === id)));
  const selRows = order.filter((r) => selSet.has(r.id));
  const inMulti = (id: string) => selSet.size >= 2 && selSet.has(id);

  const clickRow = (e: React.MouseEvent, row: Row, open: () => void) => {
    if (e.ctrlKey || e.metaKey) {
      setMulti(selSet.has(row.id) ? [...selSet].filter((x) => x !== row.id) : [...selSet, row.id]);
      setAnchor(row.id);
      return;
    }
    const a = e.shiftKey ? order.find((r) => r.id === anchor) : undefined;
    if (a && a.kind === row.kind) {
      const rows = orderOf(row.kind);
      const i = rows.findIndex((r) => r.id === a.id);
      const j = rows.findIndex((r) => r.id === row.id);
      if (i >= 0 && j >= 0) {
        setMulti(rows.slice(Math.min(i, j), Math.max(i, j) + 1).map((r) => r.id));
        return;
      }
    }
    setMulti([row.id]);
    setAnchor(row.id);
    if (!e.shiftKey) open();
  };

  // ── menus ────────────────────────────────────────────────────────────────

  const newFolderIn = (kind: BlockKind, parent: string | null) => setEditing(`f:${addFolder(kind, parent)}`);

  const folderPaths = (kind: BlockKind): { folder: TreeFolder; depth: number }[] => {
    const out: { folder: TreeFolder; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const f of tree.folders) if (f.kind === kind && f.parent === parent) {
        out.push({ folder: f, depth });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  };

  const menuFor = (t: Target): MenuItem[] => {
    if (t.t === "bulk") {
      const n = selRows.length;
      const kinds = new Set(selRows.map((r) => r.kind));
      const only = kinds.size === 1 ? [...kinds][0] : null;
      const hasItems = selRows.some((r) => !r.folder);
      const combinable = selRows.length > 0 && selRows.every((r) => !r.folder && (r.kind === "dataset" || r.kind === "collection"));
      return [
        { head: `${n} selected` },
        { label: `Rename ${n}…`, hint: "F2", onClick: () => setBulkRename(true) },
        { label: `Duplicate ${selRows.filter((r) => !r.folder).length}`, disabled: !hasItems, onClick: () => duplicateMany(selRows.filter((r) => !r.folder)) },
        ...(only === "plot" && !selRows.some((r) => r.folder) ? [{ label: `Compare ${n} plots`, onClick: () => newCompare(selRows.map((r) => r.id)) }] : []),
        ...(combinable ? [{ label: `Combine ${n} into a processed data set`, onClick: () => combineProcessed(selRows.map((r) => r.id)) }] : []),
        ...(only
          ? ([
              "sep",
              { head: "Move to" },
              { label: "Section root", onClick: () => moveTo(only, [...selSet], null) },
              ...folderPaths(only).map(({ folder, depth }) => ({ label: folder.name, indent: depth + 1, onClick: () => moveTo(only, [...selSet], folder.id) })),
            ] as MenuItem[])
          : []),
        "sep",
        { label: `Delete ${n} items…`, hint: "Del", onClick: () => (setWithContents(false), setConfirm({ t: "bulk" })) },
      ];
    }
    if (t.t === "item") {
      const here = tree.place[t.id] ?? null;
      return [
        { label: "Open", onClick: () => select({ kind: t.kind, id: t.id }) },
        { label: "Rename", hint: "F2", onClick: () => setEditing(`i:${t.id}`) },
        { label: "Duplicate", onClick: () => duplicateItem(t.kind, t.id) },
        ...(t.kind === "plot" ? [{ label: "New comparison with this plot", onClick: () => newCompare([t.id]) }] : []),
        "sep",
        { head: "Move to" },
        { label: "Section root", disabled: here === null, onClick: () => moveTo(t.kind, [t.id], null) },
        ...folderPaths(t.kind).map(({ folder, depth }) => ({ label: folder.name, indent: depth + 1, disabled: here === folder.id, onClick: () => moveTo(t.kind, [t.id], folder.id) })),
        "sep",
        { label: "Delete…", hint: "Del", onClick: () => setConfirm({ t: "item", kind: t.kind, id: t.id }) },
      ];
    }
    if (t.t === "folder") {
      const f = tree.folders.find((x) => x.id === t.id);
      if (!f) return [];
      const { single, entries } = addEntries(f.kind);
      const here: MenuItem[] = entries.map((e): MenuItem =>
        e === "sep" ? "sep" : "head" in e ? e : { label: single ? `New ${KIND_LABEL[f.kind].toLowerCase()} here` : e.label, onClick: () => void createIn(f.kind, f.id, e.run) },
      );
      const target: ImportTarget = { folder: f.id };
      const imports: MenuItem[] =
        f.kind === "dataset" || f.kind === "model"
          ? [
              { label: "Import files here…", onClick: () => void importFilesDialog(IMPORT_ACCEPT, target) },
              { label: "Import folder here…", onClick: () => void importFolderDialog(target) },
              { label: "Import folder from .zip here…", onClick: () => void importZipDialog(target) },
            ]
          : [];
      return [
        { label: "New folder inside", onClick: () => newFolderIn(f.kind, f.id) },
        ...(entries.length && !single ? [{ head: `New ${KIND_LABEL[f.kind].toLowerCase()} here` } as MenuItem] : []),
        ...here,
        ...(imports.length ? (["sep", ...imports] as MenuItem[]) : []),
        "sep",
        { label: "Export folder as .zip…", onClick: () => void exportFolder(f.id) },
        "sep",
        { label: "Rename", hint: "F2", onClick: () => setEditing(`f:${f.id}`) },
        { label: "Delete folder (keep contents)", onClick: () => deleteFolder(f.id, false) },
        { label: "Delete folder and contents…", hint: "Del", onClick: () => setConfirm({ t: "folder", id: f.id }) },
      ];
    }
    if (t.t === "add") {
      const { entries, imports } = addEntries(t.kind);
      const make = (e: AddEntry): MenuItem => (e === "sep" ? "sep" : "head" in e ? e : { label: e.label, onClick: () => void e.run() });
      return [...entries.map(make), ...(entries.length && imports.length ? (["sep"] as MenuItem[]) : []), ...imports.map((e): MenuItem => ({ label: e.label, onClick: () => void e.run(null) }))];
    }
    return [
      { label: "New folder", onClick: () => newFolderIn(t.kind, null) },
      { label: "Rename section", onClick: () => setEditing(`s:${t.kind}`) },
      "sep",
      { label: "Export section as .zip…", onClick: () => void exportSection(t.kind) },
    ];
  };

  /** Rows opened from the multi-selection get the bulk menu; any other row becomes the selection. */
  const resolve = (target: Target): Target => {
    const id = target.t === "item" || target.t === "folder" ? target.id : null;
    if (!id) return target;
    if (inMulti(id)) return { t: "bulk" };
    if (!selSet.has(id)) (setMulti([id]), setAnchor(id));
    return target;
  };
  const openMenu = (e: React.MouseEvent, target: Target) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, target: resolve(target) });
  };
  const openMenuAt = (e: React.MouseEvent<HTMLElement>, target: Target) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 2, target: resolve(target) });
  };

  const sectionAdd = (kind: BlockKind) => {
    const { single, entries, imports } = addEntries(kind);
    if (single && !imports.length) {
      const e = entries[0] as { label: string; run: () => unknown };
      return (
        <button type="button" className="nx-tb" aria-label={`Add ${sectionLabel(p, kind).toLowerCase()}`} title={`New ${KIND_LABEL[kind].toLowerCase()}`} onClick={() => void e.run()}>
          <Icon as={IconPlus} />
        </button>
      );
    }
    return (
      <button type="button" className="nx-tb" aria-label={`Add ${kind}`} title={kind === "dataset" ? "Import test data" : `New ${KIND_LABEL[kind].toLowerCase()}`} onClick={(e) => openMenuAt(e, { t: "add", kind })}>
        <Icon as={IconPlus} />
      </button>
    );
  };

  // ── drag and drop ────────────────────────────────────────────────────────

  const canDrop = (kind: BlockKind, folder: string | null): boolean => {
    const d = drag.current;
    if (!d || d.kind !== kind) return false;
    if (folder && d.ids.some((i) => tree.folders.some((f) => f.id === i) && folderTreeIds(tree, i).includes(folder))) return false;
    return true;
  };
  const dropProps = (key: string, kind: BlockKind, folder: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!canDrop(kind, folder)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropKey !== key) setDropKey(key);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDropKey((k) => (k === key ? null : k));
    },
    onDrop: (e: React.DragEvent) => {
      const d = drag.current;
      setDropKey(null);
      if (!d || !canDrop(kind, folder)) return;
      e.preventDefault();
      moveTo(kind, d.ids, folder);
      drag.current = null;
    },
  });
  const dragProps = (row: Row, key: string) => ({
    draggable: editing !== key,
    onDragStart: (e: React.DragEvent) => {
      const group = inMulti(row.id) && selRows.every((r) => r.kind === row.kind);
      drag.current = { kind: row.kind, ids: group ? selRows.map((r) => r.id) : [row.id] };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", row.id);
    },
    onDragEnd: () => {
      drag.current = null;
      setDropKey(null);
    },
  });

  // ── keyboard ─────────────────────────────────────────────────────────────

  const rowKeys = (e: React.KeyboardEvent, row: Row, rename: () => void, del: () => void, activate: () => void) => {
    if (e.target !== e.currentTarget) return;
    const bulk = inMulti(row.id);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setMulti(order.filter((r) => r.kind === row.kind).map((r) => r.id));
      setAnchor(row.id);
    } else if (e.key === "F2") {
      e.preventDefault();
      if (bulk) setBulkRename(true);
      else rename();
    } else if (e.key === "Delete") {
      e.preventDefault();
      if (bulk) (setWithContents(false), setConfirm({ t: "bulk" }));
      else del();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate();
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      return { x: r.left + 24, y: r.bottom, bulk };
    }
  };

  // ── rows ─────────────────────────────────────────────────────────────────

  const moreBtn = (target: Target, label: string) => (
    <button type="button" className="tl-more" aria-label={label} title={label} aria-expanded={menu && JSON.stringify(menu.target) === JSON.stringify(target) ? true : undefined} onClick={(e) => openMenuAt(e, target)} onDoubleClick={(e) => e.stopPropagation()}>
      <Icon as={IconDots} />
    </button>
  );

  const itemRow = (kind: BlockKind, it: { id: string; name: string; color?: string }, depth: number) => {
    const key = `i:${it.id}`;
    const target: Target = { t: "item", kind, id: it.id };
    const row: Row = { id: it.id, kind, folder: false, name: it.name };
    return (
      <div
        key={it.id}
        className="nx-srow tl-trow"
        role="treeitem"
        tabIndex={0}
        aria-current={isSel({ kind, id: it.id }) || undefined}
        aria-selected={selSet.has(it.id)}
        style={{ paddingLeft: 8 + depth * 14 }}
        title={it.name}
        onClick={(e) => clickRow(e, row, () => select({ kind, id: it.id }))}
        onContextMenu={(e) => openMenu(e, target)}
        onKeyDown={(e) => {
          const at = rowKeys(e, row, () => setEditing(key), () => setConfirm({ t: "item", kind, id: it.id }), () => select({ kind, id: it.id }));
          if (at) setMenu({ x: at.x, y: at.y, target: resolve(target) });
        }}
        {...dragProps(row, key)}
      >
        <span className="tl-chev" />
        {kind === "model" && it.color ? <span className="tl-swatch" style={{ background: `var(${it.color})`, margin: "0 4px" }} /> : <Icon as={KIND_ICON[kind]} />}
        {editing === key ? (
          <RenameInput value={it.name} onCommit={(v) => (setEditing(null), renameItem(kind, it.id, v))} onCancel={() => setEditing(null)} />
        ) : (
          <span className="tl-tname">{it.name}</span>
        )}
        {moreBtn(target, `${it.name}: actions`)}
      </div>
    );
  };

  const folderRow = (f: TreeFolder, depth: number, count: number, open: boolean) => {
    const key = `f:${f.id}`;
    const target: Target = { t: "folder", id: f.id };
    const row: Row = { id: f.id, kind: f.kind, folder: true, name: f.name };
    return (
      <div
        key={f.id}
        className={cx("nx-srow", "tl-trow", dropKey === f.id && "tl-drop")}
        role="treeitem"
        aria-expanded={open}
        aria-selected={selSet.has(f.id)}
        tabIndex={0}
        style={{ paddingLeft: 8 + depth * 14 }}
        title={f.name}
        onClick={(e) => clickRow(e, row, () => toggleCollapsed(f.id))}
        onDoubleClick={() => setEditing(key)}
        onContextMenu={(e) => openMenu(e, target)}
        onKeyDown={(e) => {
          const at = rowKeys(e, row, () => setEditing(key), () => setConfirm({ t: "folder", id: f.id }), () => toggleCollapsed(f.id));
          if (at) setMenu({ x: at.x, y: at.y, target: resolve(target) });
        }}
        {...dragProps(row, key)}
        {...dropProps(f.id, f.kind, f.id)}
      >
        <span className="tl-chev" aria-hidden>
          <Icon as={IconChevronRight} />
        </span>
        <Icon as={open ? IconFolderOpen : IconFolder} />
        {editing === key ? (
          <RenameInput value={f.name} onCommit={(v) => (setEditing(null), renameFolder(f.id, v))} onCancel={() => setEditing(null)} />
        ) : (
          <span className="tl-tname">{f.name}</span>
        )}
        <span className="nx-ct">{count || ""}</span>
        {moreBtn(target, `${f.name}: actions`)}
      </div>
    );
  };

  const branch = (kind: BlockKind, parent: string | null, depth: number, items: { id: string; name: string; color?: string }[]): JSX.Element[] => {
    const known = new Set(tree.folders.map((f) => f.id));
    const out: JSX.Element[] = [];
    for (const f of tree.folders) {
      if (f.kind !== kind || (f.parent ?? null) !== parent) continue;
      const kids = tree.folders.filter((x) => x.parent === f.id).length + items.filter((i) => tree.place[i.id] === f.id).length;
      const open = !tree.collapsed.includes(f.id);
      out.push(folderRow(f, depth, kids, open));
      if (open) out.push(...branch(kind, f.id, depth + 1, items));
    }
    for (const it of items) {
      const where = tree.place[it.id];
      if ((where && known.has(where) ? where : null) === parent) out.push(itemRow(kind, it, depth));
    }
    return out;
  };

  const sectionRow = (kind: BlockKind, count: number, open: boolean) => {
    const key = `s:${kind}`;
    const label = sectionLabel(p, kind);
    const target: Target = { t: "section", kind };
    return (
      <div
        className={cx("tl-secrow", dropKey === `sec:${kind}` && "tl-drop")}
        role="group"
        onContextMenu={(e) => openMenu(e, target)}
        {...dropProps(`sec:${kind}`, kind, null)}
      >
        <button type="button" className="tl-chevbtn" aria-label={open ? `Collapse ${label}` : `Expand ${label}`} aria-expanded={open} onClick={() => toggleCollapsed(kind)}>
          <span className="tl-chev" aria-hidden>
            <Icon as={IconChevronRight} />
          </span>
        </button>
        {editing === key ? (
          <RenameInput value={label} onCommit={(v) => (setEditing(null), renameSection(kind, v))} onCancel={() => setEditing(null)} />
        ) : (
          <span className="tl-secname" title={label} onDoubleClick={() => setEditing(key)}>
            {label}
          </span>
        )}
        <span className="nx-ct">{count || ""}</span>
        <span className="tl-secbtns">
          {sectionAdd(kind)}
          <button type="button" className="nx-tb" aria-label={`${label}: more`} title="Folder, rename and export options" onClick={(e) => openMenuAt(e, target)}>
            <Icon as={IconDots} />
          </button>
        </span>
      </div>
    );
  };

  /** What a bulk delete would remove, and what would lose references. */
  const bulkPlan = () => {
    const items: { kind: BlockKind; id: string; name: string }[] = [];
    const add = (kind: BlockKind, id: string) => {
      const it = findItem(p, kind, id);
      if (it && !items.some((x) => x.id === id)) items.push({ kind, id, name: it.name });
    };
    const folders = selRows.filter((r) => r.folder);
    for (const r of selRows) if (!r.folder) add(r.kind, r.id);
    if (withContents) for (const f of folders) for (const i of folderItemIds(p, f.id)) add(f.kind, i);
    const gone = new Set(items.map((x) => x.id));
    const losers = new Set<string>();
    for (const it of items) for (const r of usedBy(p, it.kind, it.id)) if (!gone.has(r.id)) losers.add(r.name);
    return { items, folders, losers: [...losers] };
  };
  const nameList = (names: string[]) => names.slice(0, 8).join(", ") + (names.length > 8 ? ` and ${names.length - 8} more` : "");

  const delBody = () => {
    if (!confirm) return null;
    if (confirm.t === "bulk") {
      const { items, folders, losers } = bulkPlan();
      const all = [...folders.map((f) => f.name), ...items.map((i) => i.name)];
      return (
        <>
          <p>
            This deletes {nameList(all)}. You can undo this until you close Tire Lab.
          </p>
          {losers.length > 0 && <p>{nameList(losers)} will lose their link to what is deleted.</p>}
          {folders.length > 0 && (
            <Check checked={withContents} onChange={setWithContents}>
              Also delete what is inside the selected {folders.length === 1 ? "folder" : "folders"} (otherwise it moves up a level)
            </Check>
          )}
        </>
      );
    }
    if (confirm.t === "item") {
      const refs = usedBy(p, confirm.kind, confirm.id);
      return refs.length ? (
        <p>It is used by {refs.map((r) => r.name).join(", ")}. They will lose their link to it. The changelog keeps a record.</p>
      ) : (
        <p>You can undo this until you close Tire Lab.</p>
      );
    }
    const f = tree.folders.find((x) => x.id === confirm.id);
    if (!f) return null;
    const n = folderItemIds(p, f.id).length;
    const sub = folderTreeIds(tree, f.id).length - 1;
    return (
      <p>
        This deletes {plural(n, KIND_LABEL[f.kind].toLowerCase())}
        {sub ? ` and ${plural(sub, "subfolder")}` : ""}, and removes {n === 1 ? "it" : "them"} from anything that uses {n === 1 ? "it" : "them"}. You can undo this until you close Tire Lab.
      </p>
    );
  };
  const confirmTitle = () => {
    if (!confirm) return "";
    if (confirm.t === "bulk") return `Delete ${selRows.length} items?`;
    if (confirm.t === "item") return `Delete “${itemsOf(p, confirm.kind).find((x) => (x as { id: string }).id === confirm.id)?.name ?? ""}”?`;
    const f = tree.folders.find((x) => x.id === confirm.id);
    return `Delete folder “${f?.name ?? ""}” and its contents?`;
  };

  return (
    <nav className="nx-side tl-side nx-duo" aria-label="Project">
      <div className="nx-sidehead">
        <button type="button" className="tl-proj" onClick={() => select({ kind: "project" })} title="Project overview">
          <span className="nx-s11 nx-q">Tire Lab</span>
          <span className="nx-b6 nx-cut">{p.meta.name}</span>
        </button>
      </div>
      <div className="nx-sidebody nx-scroll tl-treebody" role="tree" aria-multiselectable style={{ flex: 1, overflow: "auto" }} onClick={(e) => !(e.target as HTMLElement).closest(".tl-trow, .tl-secrow") && setMulti([])} onKeyDown={(e) => e.key === "Escape" && multi.length && setMulti([])}>
        <div className="tl-tree">
          <button type="button" className="nx-srow tl-trow" aria-current={isSel({ kind: "project" }) || undefined} onClick={() => select({ kind: "project" })}>
            <Icon as={IconLayoutDashboard} />
            <span className="tl-tname">Overview</span>
          </button>
          {ORDER.map((kind) => {
            const list = itemsOf(p, kind) as unknown as { id: string; name: string; color?: string }[];
            const open = !tree.collapsed.includes(kind);
            return (
              <div key={kind} className="tl-sec" data-list={LIST_KEY[kind]}>
                {sectionRow(kind, list.length, open)}
                {open && branch(kind, null, 0, list)}
              </div>
            );
          })}
        </div>
      </div>
      <div className="tl-sidefoot">
        <button type="button" className="nx-srow" style={{ margin: "0 -8px", width: "calc(100% + 16px)" }} aria-current={isSel({ kind: "changelog" }) || undefined} onClick={() => select({ kind: "changelog" })}>
          <Icon as={IconHistory} />
          <span className="nx-cut">Changelog</span>
          <span className="nx-ct">{p.changelog.length}</span>
        </button>
        <div className="nx-s12 nx-q" style={{ paddingTop: 4 }}>
          {isInHelios() ? "Tire Lab 0.2" : "Tire Lab 0.2 · standalone"}
        </div>
      </div>
      {bulkRename && selRows.length > 1 && (
        <BulkRename
          rows={selRows}
          onCancel={() => setBulkRename(false)}
          onApply={(names) => {
            setBulkRename(false);
            renameMany(selRows.map((r, i) => ({ kind: r.kind, id: r.id, name: names[i] })));
          }}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.target)} onClose={closeMenu} />}
      {confirm && (
        <Confirm
          title={confirmTitle()}
          body={delBody()}
          confirm="Delete"
          danger
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const c = confirm;
            setConfirm(null);
            if (c.t === "bulk") {
              deleteMany(selRows.map((r) => ({ kind: r.kind, id: r.id })), withContents);
              setMulti([]);
            } else if (c.t === "item") deleteItem(c.kind, c.id);
            else deleteFolder(c.id, true);
          }}
        />
      )}
    </nav>
  );
}
