import { forwardRef, useMemo, type DragEvent, type ReactNode, type Ref } from "react";
import { DataList, Face, FileName, FolderTile, OS, cx, PartPicture, firstName, nameWidth, plural, sizeText, useSize, type Column, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../kit";
import { HereCell, RowPicture, hereMark, WithCell, FolderHere, FolderWith } from "./cells";
import { changedAt, shelves, type Row, type Shelf, type Sort } from "./rows";
import { leftFileTip, leftFolderTip } from "./leftOut";
import { noteText } from "./state";
import { changedText, describe, filesText, hereFull, withText } from "./words";
import type { Rows } from "./useRows";
import { useAnyPicture } from "./usePictured";
import { useBrowser } from "./ctx";
import { useRowJobs } from "./services/jobs";

const NAME_GROW = 1.6;
/** What the marks and the longest words of these columns need, and no more: the rest is the note's. */
const HERE_W = 178;
const HERE_WIN = 196;
const WITH_W = 112;
const WITH_WIN = 124;
export const DRAG_TYPE = "application/x-helios-vault-files";

interface Props {
  rows: Rows;
  groups: readonly ListGroup<Row>[];
  sort: Sort;
  onSort: (id: string) => void;
  onToggleGroup: (id: string, c: boolean) => void;
  onOpen: (r: Row, from: Element | null) => void;
  onPeek: (r: Row, from: Element | null) => void;
  menu: (r: Row, ids: ReadonlySet<string>) => MenuItem[];
  backgroundMenu: () => MenuItem[];
  empty: ReactNode;
  sel: Selection;
  onSelect: (s: Selection) => void;
  onPrune: (all: readonly string[], before: readonly string[]) => void;
  onMoveDrop: (ids: string[], to: string | null) => void;
  /** Show each file's folder as the note's neighbour: lists that cross folders. */
  folders: boolean;
  onKey: (e: React.KeyboardEvent, lead: Row | null) => boolean | void;
}

export const rowEl = (id: string) => document.querySelector(`[data-scene="vault"] [data-id="${CSS.escape(id)}"] .nx-pic, [data-scene="vault"] [data-id="${CSS.escape(id)}"] .nx-kt`);

export const SHELF_MAX = 40;
const SHELF_PICS = 9;

/** The parts checked in last, or in words what was, when there is no picture of any here. */
function FolderNewest({ shelf, pics }: { shelf: Shelf | undefined; pics: number }) {
  const { v } = useBrowser();
  const parts = (shelf?.parts ?? []).slice(0, pics);
  const any = useAnyPicture(v, parts);
  const last = shelf?.newest;
  if (any === false || !parts.length) {
    if (!last?.latest) return null;
    const note = noteText(last.latest.comment).text;
    const who = last.latest.author_id ? v.nameOf(last.latest.author_id) : null;
    return (
      <span className="nx-vault-foldlast">
        {who && <Face name={who} size={24} />}
        <span className="nx-vault-foldwords"><span className="nx-cut">{note ?? last.name}</span><span className="nx-q nx-s12 nx-cut">{note ? last.name : `v${last.latest.version_num}`}</span></span>
      </span>
    );
  }
  return (
    <span className="nx-vault-foldpics">
      {parts.map((f) => {
        const l = v.states.get(f.id)?.local;
        return <span key={f.id} data-tip={f.name}><PartPicture path={l?.absolutePath ?? null} sha={l?.sha256 ?? null} name={f.name} /></span>;
      })}
    </span>
  );
}

/** Null when the rows are ordinary: files among them, too many, or nothing here to picture. */
export function useShelves(rows: Rows, on: boolean): ReadonlyMap<string, Shelf> | null {
  const { v } = useBrowser();
  const key = on ? rows.all.map((r) => r.id).join("|") : "";
  const made = useMemo(() => {
    if (!on) return null;
    const ids = rows.all.flatMap((r) => (r.kind === "folder" ? [r.folder.id] : []));
    const map = shelves(ids, v.files ?? [], v.folders ?? [], (f) => !!v.states.get(f.id)?.local, SHELF_PICS);
    return [...map.values()].some((s) => s.parts.length) ? map : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, v.files, v.folders, v.states]);
  return made;
}

export const ListPane = forwardRef(function ListPane(p: Props, ref: Ref<DataListHandle>) {
  const b = useBrowser();
  const { v } = b;
  const jobFiles = useRowJobs(v);
  const [box, { w }] = useSize<HTMLDivElement>();
  const { rows } = p;
  const nameOf = v.nameOf;
  const showNote = w === 0 || w >= 800;
  const showChanged = w === 0 || w >= 620;

  // Here and With are as wide as what stands in them; the rest is the name's and the note's.
  const [hereW, withW] = useMemo(() => {
    const here = new Set<string>();
    const who = new Set<string>();
    let folders = false;
    for (const r of rows.shown) {
      if (r.kind === "folder") { folders = true; if (leftFolderTip(v, r.folder.id)) here.add("Not synced"); }
      else if (r.kind === "local") here.add("Only here");
      else {
        const t = hereFull(r.file, r.st);
        if (t) here.add(t);
        const y = withText(r.st, nameOf);
        if (y) who.add(y);
      }
    }
    const widest = (s: ReadonlySet<string>) => Math.ceil(Math.max(0, ...[...s].map((t) => nameWidth(t))) * 1.03);
    const win = OS === "win";
    return [
      Math.max(win ? 128 : 116, Math.min(win ? HERE_WIN : HERE_W, widest(here) + 26)),
      Math.max(win ? 100 : 92, Math.min(win ? WITH_WIN : WITH_W, widest(who) + 28)),
    ] as const;
  }, [rows.shown, nameOf, v.leaveOut?.test]);
  // A long name may take the note's room on its own row, so it stays whole where it can.
  const [nameRoom, longRoom] = useMemo(() => {
    if (w === 0) return [Infinity, Infinity];
    const fixed = 28 + hereW + withW + (showChanged ? (OS === "win" ? 80 : 70) : 0) + 12 * (3 + (showNote ? 1 : 0) + (showChanged ? 1 : 0)) + 20 + (OS === "win" ? 12 : 0);
    const flex = Math.max(showNote ? 280 : 160, w - fixed);
    return showNote ? [Math.max(160, Math.min(flex - 120, (flex * NAME_GROW) / (NAME_GROW + 1))), flex + 12] : [flex, flex];
  }, [w, showNote, showChanged, hereW, withW]);
  // Nothing to say about the bytes here: the note goes on into that column.
  const isOpen = (r: Row) => !p.folders && r.kind === "file" && !r.st.draft && !jobFiles.get(r.id) && !hereFull(r.file, r.st) && hereMark(r.file, r.st) === null;
  // The note goes before a letter of the name does. What has no room even then is cut once, in its middle.
  const isLong = (r: Row) => r.kind !== "folder" && nameWidth(r.name) > nameRoom - 4;

  // Nothing but folders: each shows what is in it, instead of five empty columns.
  const onlyFolders = rows.all.length > 0 && rows.fileCount === 0;
  const shelf = useShelves(rows, onlyFolders && rows.all.length <= SHELF_MAX && w >= 560);
  // A few folders have the room to show their parts larger.
  const few = !!shelf && rows.all.length <= 4 && w >= 760;
  const picW = few ? 130 : 72;
  const pics = Math.max(few ? 2 : 3, Math.min(SHELF_PICS, Math.floor((w - (few ? 440 : 500)) / picW)));
  const shelfColumns = useMemo<Column<Row>[]>(() => (!shelf ? [] : [
    {
      id: "name", head: "Name", width: "flex", grow: 1, min: 180, sortable: true, resizable: false,
      cell: (r) => {
        if (r.kind !== "folder") return null;
        const last = shelf.get(r.folder.id)?.newest;
        return (
          <span className="nx-vault-fold">
            <FolderTile />
            <span className="nx-vault-foldwords">
              <span className="nx-b6 nx-cut">{r.name}</span>
              <span className="nx-q nx-s12 nx-cut">{r.count ? filesText(r.count) : "Empty"}{last?.latest?.author_id ? `. ${firstName(nameOf(last.latest.author_id))}, ${changedText(last.latest.created_at)}` : ""}</span>
            </span>
          </span>
        );
      },
    },
    {
      id: "parts", head: "Newest", headTip: "The parts checked in last", width: pics * picW - (few ? 10 : 8), resizable: false,
      cell: (r) => (r.kind === "folder" ? <FolderNewest shelf={shelf.get(r.folder.id)} pics={pics} /> : null),
    },
    { id: "here", head: "On this computer", headTip: "What is on this computer", width: 116, winWidth: 128, cell: (r) => (r.kind === "folder" ? <FolderHere r={rows.rolls.get(r.folder.id)} left={leftFolderTip(v, r.folder.id)} /> : null) },
    { id: "with", head: "Checked out", headTip: "Who has something checked out", width: 96, winWidth: 104, cell: (r) => (r.kind === "folder" ? <FolderWith r={rows.rolls.get(r.folder.id)} nameOf={nameOf} /> : null) },
  ]), [shelf, pics, picW, few, rows.rolls, nameOf, v.states, v.leaveOut?.test]);

  const columns = useMemo<Column<Row>[]>(() => [
    { id: "pic", head: "", width: 28, cell: (r) => <span className="nx-vault-mini"><RowPicture row={r} mini /></span> },
    {
      id: "name", head: "Name", width: "flex", grow: NAME_GROW, min: 160, sortable: true, resizable: false,
      cell: (r, row) => (r.kind === "folder" ? <span className="nx-cut">{r.name}</span> : <FileName name={r.name} row={row} room={longRoom - 4} />),
    },
    ...(showNote ? [{
      id: "note", head: onlyFolders ? "Inside" : p.folders ? "Folder" : "Last note", width: "flex" as const, grow: 1, min: 120,
      cell: (r: Row) => {
        if (r.kind === "folder") return <span className="nx-q nx-cut">{r.count ? filesText(r.count) : "Empty"}</span>;
        if (p.folders) return <span className="nx-q nx-cut">{r.kind === "file" ? (r.file.folder_id ? v.folderById.get(r.file.folder_id)?.name : v.vault?.name) : ""}</span>;
        if (r.kind === "local") return <span className="nx-q nx-cut">{r.error ?? ""}</span>;
        if (r.st.draft) return null;
        const n = noteText(r.file.latest?.comment);
        const t = n.restored !== null ? `v${n.restored} put back${n.text ? `, ${n.text}` : ""}` : n.text;
        return t ? <span className="nx-q nx-cut">{t}</span> : null;
      },
    }] : []),
    { id: "here", head: "On this computer", headTip: "What is on this computer", width: hereW, sortable: true, cell: (r) => (r.kind === "folder" ? <FolderHere r={rows.rolls.get(r.folder.id)} left={leftFolderTip(v, r.folder.id)} /> : <HereCell row={r} job={jobFiles.get(r.id) ?? null} left={r.kind === "file" ? leftFileTip(v, r.file) : null} />) },
    { id: "with", head: "Checked out", headTip: "Who has it checked out. Available: anyone can.", width: withW, sortable: true, cell: (r) => (r.kind === "folder" ? <FolderWith r={rows.rolls.get(r.folder.id)} nameOf={nameOf} /> : <WithCell row={r} nameOf={nameOf} />) },
    ...(showChanged ? [{
      id: "changed", head: "Changed", width: 70, winWidth: 80, align: "end" as const, sortable: true,
      cell: (r: Row) => <span className="nx-q nx-num">{r.kind === "local" ? sizeText(r.local.sizeBytes) : r.kind === "file" && !r.st.draft ? changedText(changedAt(r)) : ""}</span>,
    }] : []),
  ], [showNote, showChanged, rows.rolls, jobFiles, nameOf, p.folders, v.folderById, v.vault, v.leaveOut?.test, onlyFolders, hereW, withW, longRoom]);

  const canMove = v.perms.isVaultAdmin && !v.offlineSince;
  return (
    <div ref={box} className="nx-vault-pane">
      <DataList<Row>
        ref={ref}
        label={v.vault?.name ?? "Vault"}
        groups={p.groups}
        columns={shelf ? shelfColumns : columns}
        rowHeight={few ? 110 : shelf ? 60 : 28}
        className={shelf ? cx("nx-vault-shelf", few && "nx-vault-fewshelf") : undefined}
        getId={(r) => r.id}
        getLabel={(r) => r.name}
        describe={(r) => (r.kind === "file" ? describe(r.file, r.st, nameOf, changedText(changedAt(r))) : r.kind === "folder" ? `Folder, ${plural(r.count, "file")}${leftFolderTip(v, r.folder.id) ? ", not synced" : ""}` : "Only on this computer")}
        selection={p.sel}
        onSelect={p.onSelect}
        onPrune={p.onPrune}
        onOpen={(r) => p.onOpen(r, rowEl(r.id))}
        onPeek={(r) => p.onPeek(r, rowEl(r.id))}
        menu={p.menu}
        backgroundMenu={p.backgroundMenu}
        onToggleGroup={p.onToggleGroup}
        sort={p.sort}
        onSort={p.onSort}
        onKey={p.onKey}
        empty={p.empty}
        testId="file-list"
        rowTestId="file-row"
        rowProps={(r) => ({
          className: !showNote ? undefined : isLong(r) ? "nx-vault-long" : isOpen(r) ? "nx-vault-run" : undefined,
          ...(r.kind === "folder" ? { "data-folder-id": r.folder.id } : {}),
          ...(canMove && r.kind === "file"
            ? {
                draggable: true,
                onDragStart: (e: DragEvent) => {
                  const ids = p.sel.ids.has(r.id) ? [...p.sel.ids].filter((id) => rows.byId.get(id)?.kind === "file") : [r.id];
                  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
                  e.dataTransfer.effectAllowed = "move";
                },
              }
            : {}),
        })}
        canDropAt={(r, e) => {
          const types = [...e.dataTransfer.types];
          // Files from Explorer or Finder are taken by the import, which also reads the folder under the pointer.
          if (types.includes("Files")) return r?.kind === "folder";
          return types.includes(DRAG_TYPE) && r?.kind === "folder";
        }}
        onDropAt={(r, e) => {
          const raw = e.dataTransfer.getData(DRAG_TYPE);
          if (!raw || r?.kind !== "folder") return;
          try {
            p.onMoveDrop(JSON.parse(raw) as string[], r.folder.id);
          } catch { /* not ours */ }
        }}
      />
    </div>
  );
});
