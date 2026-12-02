import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { Command, DataList, Empty, ErrorBlock, FileName, LoadingRows, NO_SELECTION, Popup, coldSelection, plural, type Column, type DataListHandle, type Selection } from "../kit";
import { bomToCsv, bomTotals, buildBomTree, flattenBom, type BomNode, type FlatBomRow } from "../../modules/vault/lib/bom";
import { formatMass } from "../../modules/vault/lib/massStats";
import { useVaultBom } from "../../modules/vault/data/useVaultBom";
import { useBrowser } from "./ctx";
import { HereCell, WithCell, RowPicture } from "./cells";
import { isAssembly } from "./state";
import { hereMenu, rowMenu } from "./menus";
import { byName, type Row } from "./rows";
import { insideVault } from "./services/verbs";
import { useRowJobs } from "./services/jobs";

interface Item {
  key: string;
  level: number;
  node: BomNode;
  row: Row | null;
}

/** One assembly, opened up. What it contains is what the last check-in recorded. */
export const AssemblyPane = forwardRef(function AssemblyPane({ inPlace, onPeek }: { inPlace: readonly string[]; onPeek: () => void }, handle: Ref<DataListHandle>) {
  const list = useRef<DataListHandle>(null);
  useImperativeHandle(handle, () => ({ reveal: (id, where) => list.current?.reveal(id, where), focus: () => list.current?.focus(), element: () => list.current?.element() ?? null }), []);
  const b = useBrowser();
  const { v } = b;
  const bom = useVaultBom(v.vaultId ?? undefined);
  const jobFiles = useRowJobs(v);

  // A check-in may change what an assembly holds.
  const newest = useMemo(() => (v.files ?? []).reduce((m, f) => (isAssembly(f.name) && f.latest && f.latest.created_at > m ? f.latest.created_at : m), ""), [v.files]);
  const [seen, setSeen] = useState(newest);
  const { refetch } = bom;
  useEffect(() => {
    if (newest !== seen) {
      setSeen(newest);
      refetch();
    }
  }, [newest, seen, refetch]);

  const assemblies = useMemo(() => (v.files ?? []).filter((f) => isAssembly(f.name)).sort(byName), [v.files]);
  const here = useMemo(() => new Set(inPlace), [inPlace]);
  const picked = b.file && isAssembly(b.file.name) ? b.file.id : null;
  const [root, setRoot] = useState<string | null>(picked);
  // The one here that holds the most, or the car.
  const biggest = useMemo(() => {
    let best: string | null = null;
    let most = 0;
    for (const f of assemblies) {
      const n = here.has(f.id) ? (bom.data?.refs.get(f.id)?.length ?? 0) : 0;
      if (n > most) { most = n; best = f.id; }
    }
    return best;
  }, [assemblies, here, bom.data]);
  const fallback = biggest ?? assemblies.find((f) => here.has(f.id))?.id ?? (v.vault?.spotlight_file_id && v.fileById.has(v.vault.spotlight_file_id) ? v.vault.spotlight_file_id : (assemblies[0]?.id ?? null));
  const rootId = root && v.fileById.has(root) ? root : (picked ?? fallback);
  const rootFile = rootId ? v.fileById.get(rootId) : undefined;

  const [flat, setFlat] = useState(false);
  const tree = useMemo(() => (bom.data && rootId ? buildBomTree(rootId, bom.data) : []), [bom.data, rootId]);
  const totals = useMemo(() => bomTotals(tree), [tree]);
  const parts = useMemo(() => flattenBom(tree), [tree]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  useEffect(() => setOpen(new Set()), [rootId]);

  const rowOf = (id: string | null): Row | null => {
    const f = id ? v.fileById.get(id) : undefined;
    const st = f ? v.states.get(f.id) : undefined;
    return f && st ? { kind: "file", id: f.id, name: f.name, file: f, st } : null;
  };

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const walk = (nodes: readonly BomNode[], level: number, prefix: string) => {
      nodes.forEach((n, i) => {
        const key = `${prefix}/${n.fileId ?? n.pathHint ?? i}`;
        out.push({ key, level, node: n, row: rowOf(n.fileId) });
        if (n.children.length && open.has(key)) walk(n.children, level + 1, key);
      });
    };
    if (flat) parts.forEach((p: FlatBomRow, i) => out.push({ key: `p/${p.fileId ?? i}`, level: 0, node: { fileId: p.fileId, name: p.name, quantity: p.totalQty, massGrams: p.massGrams, children: [] }, row: rowOf(p.fileId) }));
    else walk(tree, 0, "");
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, parts, open, flat, v.fileById, v.states]);

  // The row of the file the details show is the selected one, else the first row, cold.
  // Its parents are opened for that once, when the tree or the file is another one.
  const shown = b.file?.id ?? null;
  const placed = useRef("");
  useEffect(() => {
    if (!items.length) return;
    const now = `${rootId}:${flat}:${shown}`;
    if (placed.current === now) return;
    const lead = items.find((i) => i.key === sel.lead);
    if (lead && (lead.row?.id ?? null) === shown && shown !== null) {
      placed.current = now;
      return;
    }
    const hit = items.find((i) => i.row?.id === shown);
    if (hit && shown) {
      placed.current = now;
      setSel({ ids: new Set([hit.key]), anchor: hit.key, lead: hit.key, hand: b.sel.hand });
      requestAnimationFrame(() => list.current?.reveal(hit.key, "nearest"));
      return;
    }
    const path = shown && !flat ? pathTo(tree, shown) : null;
    if (path?.length) {
      setOpen((o) => new Set([...o, ...path]));
      return; // drawn with its parents open, it is found the next time
    }
    placed.current = now;
    if (!lead) setSel(coldSelection(items[0]!.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, shown, rootId, flat]);
  // It may be drawn after the key that asked for it: the keyboard is put in it then, unless it is somewhere already.
  const ready = items.length > 0;
  useEffect(() => {
    if (!ready) return;
    const at = document.activeElement;
    if (!at || at === document.body || at.closest(".nx-seg") || at.classList.contains("nx-scene")) list.current?.focus();
  }, [ready]);

  const columns = useMemo<Column<Item>[]>(() => [
    { id: "name", head: "Name", width: "flex", min: 200, cell: (i, row) => <><span className="nx-vault-mini">{i.row ? <RowPicture row={i.row} mini /> : null}</span>{i.row ? <FileName name={i.node.name} row={row} /> : <span className="nx-q nx-cut" data-tip={i.node.pathHint}>{i.node.name}, not in the vault</span>}</> },
    { id: "qty", head: "Pieces", width: 56, winWidth: 64, align: "end", cell: (i) => <span className="nx-num">{i.node.quantity}</span> },
    { id: "mass", head: flat ? "Mass, all" : "Mass, each", width: 84, winWidth: 94, align: "end", hideBelow: 600, cell: (i) => <span className="nx-q nx-num">{i.node.massGrams !== null && !i.node.children.length ? formatMass(flat ? i.node.massGrams * i.node.quantity : i.node.massGrams) : ""}</span> },
    { id: "here", head: "On this computer", width: 150, winWidth: 168, cell: (i) => (i.row ? <HereCell row={i.row} job={jobFiles.get(i.row.id) ?? null} /> : null) },
    { id: "with", head: "Checked out", width: 120, winWidth: 134, cell: (i) => (i.row ? <WithCell row={i.row} nameOf={v.nameOf} /> : null) },
  ], [flat, jobFiles, v.nameOf]);

  const saveCsv = async () => {
    if (!rootFile) return;
    const name = `${rootFile.name.replace(/\.[^.]+$/, "")} parts.csv`;
    try {
      const path = await saveDialog({ defaultPath: name });
      if (!path) return;
      if (insideVault(path, v.vaultPath)) return b.say({ text: "Choose a place outside the Helios folder, or it would be added to the vault.", tone: "error" });
      await writeTextFile(path, bomToCsv(parts));
      b.say({ text: `Saved ${path.split(/[\\/]/).pop()}.`, action: { label: "Show", run: () => void v.verbs.show(path) } });
    } catch (e) {
      b.say({ text: `It could not be saved. ${e instanceof Error ? e.message : String(e)}`, tone: "error" });
    }
  };

  if (!assemblies.length) return <Empty>No assemblies in {v.vault?.name ?? "this vault"}.</Empty>;
  const opts = [...assemblies.filter((f) => here.has(f.id)), ...assemblies.filter((f) => !here.has(f.id))].slice(0, 400).map((f) => ({ id: f.id, label: f.name }));
  return (
    <div className="nx-vault-pane nx-vault-asm">
      <div className="nx-vault-asmbar">
        <Popup label="Assembly" value={rootId} options={opts} onChange={(id) => { setRoot(id); b.openFile(id); }} width={280} />
        <span className="nx-q nx-cut">
          {bom.data && rootFile ? (tree.length ? [plural(totals.distinctParts, "part"), plural(totals.totalInstances, "piece"), totals.totalMass > 0 ? formatMass(totals.totalMass) : null, totals.missingMassCount ? `${totals.missingMassCount} without a mass` : null].filter(Boolean).join(", ") : "") : ""}
        </span>
        <span className="nx-gcmd">
          {tree.length > 0 && <Command onClick={() => setFlat(!flat)}>{flat ? "As a tree" : "As a parts list"}</Command>}
          {tree.length > 0 && <Command onClick={() => void saveCsv()}>Save parts list...</Command>}
        </span>
      </div>
      {bom.error && !bom.data ? <div className="nx-vault-page"><ErrorBlock detail={bom.error.message} onRetry={bom.refetch}>Could not read what the assemblies contain.</ErrorBlock></div>
        : !bom.data ? <LoadingRows label="Reading what contains what" />
        : (
          <DataList<Item>
            ref={list}
            label={rootFile?.name ?? "Assembly"}
            groups={[{ id: "a", items }]}
            columns={columns}
            getId={(i) => i.key}
            getLabel={(i) => i.node.name}
            describe={(i) => `${plural(i.node.quantity, "piece")}${i.row ? "" : ", not in the vault"}`}
            tree={flat ? undefined : { level: (i) => i.level, expanded: (i) => (i.node.children.length ? open.has(i.key) : undefined), onToggle: (i, on) => { const n = new Set(open); if (on) n.add(i.key); else n.delete(i.key); setOpen(n); } }}
            selection={sel}
            onSelect={(s) => {
              setSel(s);
              const ids = [...s.ids].map((k) => items.find((i) => i.key === k)?.row?.id).filter((x): x is string => !!x);
              const lead = items.find((i) => i.key === s.lead)?.row?.id ?? null;
              b.setSel({ ids: new Set(ids), anchor: lead, lead, hand: s.hand });
            }}
            onOpen={(i) => { if (i.node.children.length && !flat) { const n = new Set(open); if (n.has(i.key)) n.delete(i.key); else n.add(i.key); setOpen(n); } else if (i.row) onPeek(); }}
            onPeek={(i) => i.row && onPeek()}
            menu={(i, keys) => (i.row ? rowMenu(b, i.row, new Set(items.flatMap((x) => (x.row && (x.key === i.key || (keys.has(i.key) && keys.has(x.key))) ? [x.row.id] : [])))) : [])}
            backgroundMenu={() => hereMenu(b)}
            empty={<Empty note="They are recorded when an assembly is checked in from Helios.">References not recorded for {rootFile?.name ?? "this assembly"}.</Empty>}
          />
        )}
    </div>
  );
});

/** Keys of the parents that must be open for this file to be drawn. Null: it is not in there. Pure. */
export function pathTo(nodes: readonly BomNode[], id: string, prefix = ""): string[] | null {
  for (const [i, n] of nodes.entries()) {
    if (n.fileId === id) return [];
    const key = `${prefix}/${n.fileId ?? n.pathHint ?? i}`;
    const below = pathTo(n.children, id, key);
    if (below) return [key, ...below];
  }
  return null;
}
