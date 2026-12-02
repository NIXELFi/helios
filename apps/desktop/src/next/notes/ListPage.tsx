import { useMemo, useState } from "react";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { DataList, Empty, NO_SELECTION, SubteamGlyph, dateText, plural, useStored, type Column, type MenuItem, type Selection } from "../kit";
import { teamCode } from "../system/teams";
import { carOf, pathOf, teamOf, typeOf } from "./words";

type SortId = "title" | "dir" | "car" | "team" | "type" | "at";
const key = (n: KbNote, id: SortId): string | number => (id === "at" ? n.mtimeMs : id === "title" ? n.title : id === "dir" ? n.dir : ((id === "car" ? carOf(n) : id === "team" ? teamOf(n) : typeOf(n)) ?? ""));

export const NOTE_COLUMNS: readonly Column<KbNote>[] = [
  { id: "title", head: "Note", width: "flex", grow: 2, min: 180, sortable: true, cell: (n) => <span className="nx-cut">{n.title}</span> },
  { id: "dir", head: "Folder", width: "flex", grow: 1.2, min: 100, sortable: true, hideBelow: 640, cell: (n) => <span className="nx-q nx-cut">{pathOf(n.dir)}</span> },
  { id: "car", head: "Car", width: 76, winWidth: 84, sortable: true, hideBelow: 520, cell: (n) => carOf(n) },
  { id: "team", head: "Subteam", width: 150, winWidth: 168, sortable: true, hideBelow: 420, cell: (n) => { const t = teamOf(n); return t ? <>{teamCode(t) && <SubteamGlyph code={teamCode(t)} />}<span className="nx-cut">{t}</span></> : null; } },
  { id: "type", head: "Kind", width: 90, winWidth: 100, sortable: true, hideBelow: 760, cell: (n) => <span className="nx-q nx-cut">{typeOf(n)}</span> },
  { id: "at", head: "Changed", width: 84, winWidth: 96, align: "end", sortable: true, cell: (n) => (n.mtimeMs ? <span className="nx-q">{dateText(n.mtimeMs, { column: true })}</span> : null) },
];

/** Every note under a folder, as a table. */
export function ListPage({ vault, dir, filter, onOpen, onSelect, menu }: { vault: KbVault; dir: string; filter?: string; onOpen: (id: string) => void; onSelect: (id: string | null) => void; menu: (n: KbNote) => MenuItem[] }) {
  const [sort, setSort] = useStored<{ id: SortId; dir: "asc" | "desc" }>("helios.next.notes.sort", { id: "title", dir: "asc" });
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  const rows = useMemo(() => {
    const under = vault.notes.filter((n) => !dir || n.dir === dir || n.dir.startsWith(`${dir}/`));
    const f = filter?.trim().toLowerCase();
    const list = f ? under.filter((n) => `${n.title} ${n.dir} ${n.tags.join(" ")}`.toLowerCase().includes(f)) : under;
    const d = sort.dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = key(a, sort.id);
      const y = key(b, sort.id);
      // Notes that do not say go last, whichever way the column runs.
      if (x === "" || y === "") return x === y ? a.title.localeCompare(b.title) : x === "" ? 1 : -1;
      return d * (typeof x === "number" ? x - (y as number) : x.localeCompare(y as string, undefined, { numeric: true })) || a.title.localeCompare(b.title);
    });
  }, [vault.notes, dir, filter, sort]);
  const groups = useMemo(() => [{ id: "all", items: rows }], [rows]);
  return (
    <div className="nx-nt-list" data-pane tabIndex={-1}>
      <DataList<KbNote>
        label={dir ? pathOf(dir) : "All notes"}
        groups={groups} columns={NOTE_COLUMNS} persist="notes.list" getId={(n) => n.id} getLabel={(n) => n.title}
        describe={(n) => [carOf(n), teamOf(n), typeOf(n), n.mtimeMs ? `changed ${dateText(n.mtimeMs)}` : null].filter(Boolean).join(", ")}
        selection={sel} multi={false}
        onSelect={(s) => { setSel(s); onSelect(s.lead); }}
        onOpen={(n) => onOpen(n.id)} menu={menu}
        sort={sort}
        onSort={(id) => setSort({ id: id as SortId, dir: sort.id === id && sort.dir === "asc" ? "desc" : "asc" })}
        empty={<Empty>{filter ? "No note like that." : "No notes in this folder."}</Empty>}
      />
      <div className="nx-nt-foot nx-q nx-s12">{plural(rows.length, "note")}</div>
    </div>
  );
}
