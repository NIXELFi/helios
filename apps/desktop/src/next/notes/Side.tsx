import { useEffect, useMemo, useRef, useState } from "react";
import { IconFileText, IconFolder } from "@tabler/icons-react";
import { CAT_ORDER, FACETS, categoryOf, facetOptions, facetValue, type FacetKey } from "../../modules/amethyst/data/facets";
import { makeSnippet, searchIndex, type SearchIndex } from "../../modules/amethyst/data/searchIndex";
import { buildTree, type TreeNode } from "../../modules/amethyst/data/tree";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { Checkbox, Command, DataList, Empty, Icon, Popup, SubteamGlyph, coldSelection, count, type Column, type DataListHandle, type MenuItem, type Selection } from "../kit";
import { teamCode } from "../system/teams";
import { NoteGlyph } from "./Figure";
import { carOf, factOf, plainBody } from "./words";
import { readOpen, writeOpen } from "./kept";

export interface NoteSearch {
  text: string;
  facets: Record<FacetKey, string>;
  phrase: boolean;
}
export const NO_SEARCH: NoteSearch = { text: "", facets: { car: "", subteam: "", type: "" }, phrase: false };
export const searching = (s: NoteSearch): boolean => !!(s.text.trim() || s.facets.car || s.facets.subteam || s.facets.type);

/** What a search finds, in the groups people think in. */
export function findNotes(vault: KbVault, index: SearchIndex, s: NoteSearch): KbNote[] {
  const base = s.text.trim() ? searchIndex(index, vault.resolve, s.text, 300, { phraseOnly: s.phrase }).map((h) => h.note) : vault.notes;
  const on = FACETS.map((f) => f.key).filter((k) => s.facets[k]);
  return on.length ? base.filter((n) => on.every((k) => facetValue(n, k) === s.facets[k])) : base;
}

interface Line {
  id: string;
  node: TreeNode;
  level: number;
}

/** The folder as a tree; while searching, what was found. */
export function Side({ vault, index, search, onSearch, active, onOpen, onPick, onList, menu, listRef }: {
  vault: KbVault;
  index: SearchIndex;
  search: NoteSearch;
  onSearch: (s: NoteSearch) => void;
  active: string | null;
  /** Enter or a double click. */
  onOpen: (id: string, find?: string) => void;
  /** Selected with the hand or the arrows. */
  onPick: (id: string, find?: string) => void;
  onList: (dir: string) => void;
  menu: (n: KbNote) => MenuItem[];
  listRef: React.RefObject<DataListHandle>;
}) {
  const tree = useMemo(() => buildTree(vault.notes), [vault.notes]);
  // The folders left open are open again next time, for this notes folder.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => readOpen(vault.root));
  const rootWas = useRef(vault.root);
  useEffect(() => {
    if (rootWas.current === vault.root) return writeOpen(vault.root, open);
    rootWas.current = vault.root;
    setOpen(readOpen(vault.root));
  }, [vault.root, open]);
  const [sel, setSel] = useState<Selection>(() => coldSelection(active));

  // The note being read is always in sight in the tree.
  useEffect(() => {
    if (!active) return;
    const parts = active.split("/");
    setOpen((was) => {
      const next = new Set(was);
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next.size === was.size ? was : next;
    });
    setSel((s) => (s.lead === active ? s : { ...coldSelection(active), hand: true }));
    const t = setTimeout(() => listRef.current?.reveal(active, "nearest"), 30);
    return () => clearTimeout(t);
  }, [active, listRef]);

  const lines = useMemo(() => {
    const out: Line[] = [];
    const walk = (n: TreeNode, level: number) => {
      for (const c of n.children) {
        out.push({ id: c.isDir ? `dir:${c.path}` : c.path, node: c, level });
        if (c.isDir && open.has(c.path)) walk(c, level + 1);
      }
    };
    walk(tree, 0);
    return out;
  }, [tree, open]);
  const sizes = useMemo(() => {
    const m = new Map<string, number>();
    const walk = (n: TreeNode): number => {
      const c = n.isDir ? n.children.reduce((a, x) => a + walk(x), 0) : 1;
      if (n.isDir) m.set(n.path, c);
      return c;
    };
    walk(tree);
    return m;
  }, [tree]);

  const on = searching(search);
  const found = useMemo(() => (on ? findNotes(vault, index, search) : []), [on, vault, index, search]);
  const groups = useMemo(() => {
    const by = new Map<string, KbNote[]>();
    for (const n of found) (by.get(categoryOf(n)) ?? by.set(categoryOf(n), []).get(categoryOf(n))!).push(n);
    return CAT_ORDER.filter((c) => by.has(c)).map((c) => ({ id: c, title: c, count: by.get(c)!.length, items: by.get(c)! }));
  }, [found]);
  const options = useMemo(() => facetOptions(vault.notes), [vault.notes]);
  const find = search.text.trim() || undefined;

  const treeCols = useMemo<Column<Line>[]>(() => [
    {
      id: "name", head: "Name", width: "flex",
      cell: (l) => (
        <>
          {l.node.isDir ? (teamCode(l.node.name) ? <SubteamGlyph code={teamCode(l.node.name)} /> : <Icon as={IconFolder} />) : <Icon as={IconFileText} />}
          <span className="nx-cut">{l.node.name}</span>
          {l.node.isDir && <span className="nx-q nx-nt-cnt">{count(sizes.get(l.node.path) ?? 0)}</span>}
        </>
      ),
    },
  ], [sizes]);
  const foundCols = useMemo<Column<KbNote>[]>(() => [
    {
      id: "t", head: "Note", width: "flex",
      cell: (n) => (
        <span className="nx-nt-found">
          <NoteGlyph note={n} />
          <span>
            <span className="nx-nt-foundname"><span className="nx-cut">{n.title}</span>{carOf(n) && <span className="nx-q nx-s12">{carOf(n)}</span>}</span>
            <span className="nx-q nx-s12 nx-cut nx-block">{find ? makeSnippet(plainBody(n.body), find, 60).map((s, i) => (s.hit ? <b key={i} className="nx-b6">{s.text}</b> : s.text)) : factOf(n)}</span>
          </span>
        </span>
      ),
    },
  ], [find]);
  const treeShape = useMemo(() => ({
    level: (l: Line) => l.level,
    expanded: (l: Line) => (l.node.isDir ? open.has(l.node.path) : undefined),
    onToggle: (l: Line, v: boolean) => setOpen((was) => {
      const next = new Set(was);
      if (v) next.add(l.node.path);
      else next.delete(l.node.path);
      return next;
    }),
  }), [open]);
  const treeGroups = useMemo(() => [{ id: "t", items: lines }], [lines]);

  // Arrows through found notes read them one after the other.
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const select = (s: Selection) => {
    setSel(s);
    const id = s.lead;
    if (!id || id.startsWith("dir:") || s.ids.size > 1) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onPick(id, on ? find : undefined), 60);
  };

  return (
    <div className="nx-nt-side" data-pane tabIndex={-1}>
      {on && (
        <div className="nx-nt-facets">
          {FACETS.filter((f) => options[f.key].length > 1).map((f) => (
            <Popup key={f.key} small label={f.label} placeholder={f.label} value={search.facets[f.key] || null} options={[{ id: "", label: `Any ${f.label.toLowerCase()}` }, "-", ...options[f.key].map((o) => ({ id: o, label: o }))]} onChange={(v) => onSearch({ ...search, facets: { ...search.facets, [f.key]: v } })} />
          ))}
          <div className="nx-nt-facetrow">
            <Checkbox checked={search.phrase} why={find ? null : "Type words first"} onChange={(v) => onSearch({ ...search, phrase: v })}>Exact phrase</Checkbox>
            <span className="nx-q">{count(found.length)}{find && found.length >= 300 ? " or more" : ""}</span>
            <Command onClick={() => onSearch(NO_SEARCH)}>Show all</Command>
          </div>
        </div>
      )}
      {on ? (
        <DataList<KbNote>
          key="found" ref={listRef} label="Found notes" head={false} rowHeight={44} multi={false}
          groups={groups} columns={foundCols} getId={(n) => n.id} getLabel={(n) => n.title} describe={(n) => factOf(n)}
          selection={sel} onSelect={select} onOpen={(n) => onOpen(n.id, find)} menu={menu}
          empty={<Empty action={<Command onClick={() => onSearch(NO_SEARCH)}>Show all</Command>}>{find ? `No note says ${search.phrase ? `"${find}"` : find}.` : "No note like that."}</Empty>}
        />
      ) : (
        <DataList<Line>
          key="tree" ref={listRef} label="Notes" head={false} multi={false} pad={6}
          groups={treeGroups} columns={treeCols} tree={treeShape} getId={(l) => l.id} getLabel={(l) => l.node.name}
          selection={sel} onSelect={select}
          onOpen={(l) => (l.node.isDir ? treeShape.onToggle(l, !open.has(l.node.path)) : onOpen(l.node.path))}
          menu={(l) => (l.node.isDir ? [{ label: "List what is in it", run: () => onList(l.node.path) }] : l.node.note ? menu(l.node.note) : [])}
        />
      )}
    </div>
  );
}
