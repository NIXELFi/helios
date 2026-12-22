import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { Command, DataList, Empty, ErrorBlock, FileName, LoadingRows, NO_SELECTION, Popup, coldSelection, plural, type Column, type DataListHandle, type Selection } from "../kit";
import { assemblyMasses, bomRoot, bomToCsv, bomTotals, buildBomTree, flattenBom, type AssemblyMass, type BomNode, type FlatBomRow } from "../../modules/vault/lib/bom";
import { formatMass } from "../../modules/vault/lib/massStats";
import { useVaultBom } from "../../modules/vault/data/useVaultBom";
import { useBrowser } from "./ctx";
import { HereCell, WithCell, RowPicture } from "./cells";
import { isAssembly } from "./state";
import { getsOf, hereMenu, rowMenu } from "./menus";
import { byName, type Row } from "./rows";
import { insideVault } from "./services/verbs";
import { useRowJobs } from "./services/jobs";
import { useReading } from "./useReading";

interface Item {
  key: string;
  level: number;
  node: BomNode;
  row: Row | null;
}

/** One assembly, opened up. What it contains is what the last check-in recorded. */
export const AssemblyPane = forwardRef(function AssemblyPane({ inPlace, onPeek, ask, onAsked }: { inPlace: readonly string[]; onPeek: () => void; /** "Show what's in it": open on this one, once. */ ask?: { id: string } | null; /** The ask was taken: clear it, or the next visit opens on it again. */ onAsked?: () => void }, handle: Ref<DataListHandle>) {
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
  useEffect(() => {
    if (!ask) return;
    setRoot(ask.id);
    onAsked?.();
  }, [ask, onAsked]);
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
  // The one shown and those inside it: a version of a moment ago may have no references yet.
  const unread = useMemo(() => {
    if (!bom.data || !rootId) return [];
    const inside = parts.flatMap((p) => (p.fileId ? [p.fileId] : []));
    return [...new Set([rootId, ...inside])].flatMap((id) => {
      const f = v.fileById.get(id);
      return f?.latest && isAssembly(f.name) && !bom.data!.refs.get(id)?.length ? [f.latest] : [];
    });
  }, [bom.data, rootId, parts, v.fileById]);
  const reading = useReading(unread, refetch);
  // Every assembly's mass, the open one's too (its own Mass property is the fallback, as for the rest).
  const asmMass = useMemo(() => (rootId && bom.data && tree.length ? assemblyMasses([bomRoot(rootId, bom.data, tree)]) : new Map<string, AssemblyMass>()), [tree, rootId, bom.data]);
  const rootMass = rootId ? asmMass.get(rootId) : undefined;
  // Everything in it (and itself) that is older here or not here, through the Get every multi-select Get uses:
  // the sync panel with Stop, a plan above twenty, and nothing edited, checked out or open is written over.
  const inIt = useMemo(() => {
    const ids = new Set([...(rootId ? [rootId] : []), ...parts.flatMap((p) => (p.fileId ? [p.fileId] : []))]);
    return [...ids].map((id) => v.fileById.get(id)).filter((f): f is NonNullable<typeof f> => !!f);
  }, [parts, rootId, v.fileById]);
  const gets = tree.length ? getsOf(b, inIt, rootFile?.name ?? null) : null;
  const getAll = gets?.now.length ?? 0;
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
    if (flat) parts.forEach((p: FlatBomRow, i) => out.push({ key: `p/${p.fileId ?? i}`, level: 0, node: { fileId: p.fileId, name: p.name, quantity: p.totalQty, atLeast: p.atLeast, massGrams: p.massGrams, children: [] }, row: rowOf(p.fileId) }));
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

  // Short of room, "Checked out" goes first, then "On this computer": what it holds, its version and weight stay.
  const columns = useMemo<Column<Item>[]>(() => [
    { id: "name", head: "Name", width: "flex", min: 200, cell: (i, row) => <><span className="nx-vault-mini">{i.row ? <RowPicture row={i.row} mini /> : null}</span>{i.row ? <FileName name={i.node.name} row={row} /> : <span className="nx-q nx-cut" data-tip={i.node.pathHint}>{i.node.name}, not in the vault</span>}</> },
    { id: "qty", head: "Pieces", width: 56, winWidth: 64, align: "end", cell: (i) => (i.node.atLeast ? <span className="nx-num" data-tip={UNCOUNTED}>≥ {i.node.quantity}</span> : <span className="nx-num">{i.node.quantity}</span>) },
    { id: "version", head: "Version", width: 92, winWidth: 104, hideBelow: 560, cell: (i) => <VersionCell row={i.row} /> },
    { id: "mass", head: flat ? "Mass, all" : "Mass, each", width: 92, winWidth: 102, align: "end", hideBelow: 520, cell: (i) => <MassCell node={i.node} asm={i.node.fileId ? asmMass.get(i.node.fileId) : undefined} times={flat ? i.node.quantity : 1} all={flat} /> },
    { id: "here", head: "On this computer", width: 150, winWidth: 168, hideBelow: 700, cell: (i) => (i.row ? <HereCell row={i.row} job={jobFiles.get(i.row.id) ?? null} /> : null) },
    { id: "with", head: "Checked out", width: 120, winWidth: 134, hideBelow: 880, cell: (i) => (i.row ? <WithCell row={i.row} nameOf={v.nameOf} /> : null) },
  ], [flat, jobFiles, v.nameOf, asmMass]);

  const saveCsv = async () => {
    if (!rootFile) return;
    const name = `${rootFile.name.replace(/\.[^.]+$/, "")} parts.csv`;
    try {
      const path = await saveDialog({ defaultPath: name });
      if (!path) return;
      if (insideVault(path, v.vaultPath)) return b.say({ text: "Choose a place outside the Helios folder, or it would be added to the vault.", tone: "error" });
      await writeTextFile(path, bomToCsv(parts, {
        assemblyMass: asmMass,
        versionOf: (id) => {
          const f = v.fileById.get(id);
          return f?.latest ? { version: f.latest.version_num, revision: f.latest.revision != null ? String(f.latest.revision) : null } : null;
        },
      }));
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
          {bom.data && rootFile ? (tree.length ? [plural(totals.distinctParts, "part"), `${totals.piecesAtLeast ? "at least " : ""}${plural(totals.totalInstances, "piece")}`, rootMass && rootMass.grams > 0 ? `${rootMass.missing || rootMass.atLeast ? "at least " : ""}${formatMass(rootMass.grams)}${rootMass.own ? " (its Mass property)" : ""}` : null, rootMass?.missing ? `${rootMass.missing} without a mass` : null].filter(Boolean).join(", ") : "") : ""}
        </span>
        <span className="nx-gcmd">
          {tree.length > 0 && <Command onClick={() => setFlat(!flat)}>{flat ? "As a tree" : "As a parts list"}</Command>}
          {tree.length > 0 && (
            <Command testId="asm-get-all" why={getAll ? gets!.act!.why : gets?.left.length ? "What is older or not here is left out on this computer" : "Everything in it is here and newest"} onClick={() => gets?.act?.run()}>
              {getAll ? `Get ${getAll.toLocaleString("en-US")} older or missing${getAll > 20 ? "..." : ""}` : "Get older or missing"}
            </Command>
          )}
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
            describe={(i) => `${i.node.atLeast ? "at least " : ""}${plural(i.node.quantity, "piece")}${i.row ? "" : ", not in the vault"}`}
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
            empty={rootId && bom.data.refs.get(rootId)?.length ? <Empty note="Parts that are suppressed, or only in another configuration, are left out.">Nothing stands in it as it was saved.</Empty> : rootFile?.latest && reading.has(rootFile.latest.id) ? <Empty note="It was checked in a moment ago.">Reading what is in it.</Empty> : <Empty note="They are recorded when an assembly is checked in from Helios.">References not recorded for {rootFile?.name ?? "this assembly"}.</Empty>}
          />
        )}
    </div>
  );
});

/** Newest version in the vault, its revision, and whether this computer has an older one. */
function VersionCell({ row }: { row: Row | null }) {
  if (!row || row.kind !== "file") return null;
  const latest = row.file.latest;
  if (!latest) return <span className="nx-q">Not checked in</span>;
  const local = row.st.localNum;
  const older = local !== null && local < latest.version_num;
  const tip = older ? `You have v${local}. The vault has v${latest.version_num}.` : `v${latest.version_num} is the newest in the vault`;
  return (
    <span className="nx-num nx-cut" data-tip={tip}>
      v{latest.version_num}
      {latest.revision != null ? <span className="nx-q">, Rev {latest.revision}</span> : null}
      {older ? <span className="nx-q"> (v{local} here)</span> : null}
    </span>
  );
}

/** Why a number is a lower bound. */
const UNCOUNTED = "At least. How many there are was not counted when this was checked in.";

/** A part's mass; a sub-assembly's from its parts, marked when that is a lower bound. */
function MassCell({ node, asm, times, all }: { node: BomNode; asm: AssemblyMass | undefined; times: number; /** The mass of all of them, not of one. */ all: boolean }) {
  if (asm) {
    if (asm.grams <= 0 && asm.missing) return <span className="nx-q" data-tip={`${plural(asm.missing, "part")} inside without a mass`}>No mass</span>;
    const tip = asm.own ? "From the assembly's own Mass property: some parts inside have none" : asm.missing ? `At least: ${plural(asm.missing, "part")} inside without a mass` : asm.atLeast ? "At least: not everything inside could be counted" : "The total of the parts inside";
    const low = asm.missing || asm.atLeast || (all && node.atLeast);
    return <span className="nx-num" data-tip={tip}>{low ? "≥ " : ""}{formatMass(asm.grams * times)}</span>;
  }
  if (node.massGrams === null || node.children.length) return <span className="nx-q nx-num" />;
  return <span className="nx-q nx-num" data-tip={all && node.atLeast ? UNCOUNTED : undefined}>{all && node.atLeast ? "≥ " : ""}{formatMass(node.massGrams * times)}</span>;
}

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
