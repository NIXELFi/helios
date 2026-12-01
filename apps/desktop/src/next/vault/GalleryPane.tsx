import { Fragment, forwardRef, type ReactNode, type Ref } from "react";
import { IconFolder } from "@tabler/icons-react";
import { FaceStack, FolderTile, Icon, Mark, OS, PartPicture, PictureGrid, firstName, fileKind, nameLines, nameWidth, useSize, type DataListHandle, type ListGroup, type MenuItem, type Selection } from "../kit";
import { RowPicture } from "./cells";
import { SHELF_MAX, useShelves } from "./ListPane";
import type { Rows } from "./useRows";
import { leftFolderTip } from "./leftOut";
import { changedAt, type Row, type Rollup } from "./rows";
import { codeOf } from "./state";
import { changedText, describe, filesText, heldText, hereText } from "./words";
import { useBrowser } from "./ctx";
import { dragProps, draggedFolders, draggedRows } from "./dragOut";
import { useRowJobs } from "./services/jobs";

export const SIZES = [60, 82, 112, 150] as const;

interface Props {
  rows: Rows;
  groups: readonly ListGroup<Row>[];
  folders: readonly Extract<Row, { kind: "folder" }>[];
  size: number;
  onSize: (px: number) => void;
  onToggleGroup: (id: string, c: boolean) => void;
  onOpen: (r: Row, from: Element | null) => void;
  onPeek: (r: Row, from: Element | null) => void;
  menu: (r: Row, ids: ReadonlySet<string>) => MenuItem[];
  backgroundMenu: () => MenuItem[];
  empty: ReactNode;
  sel: Selection;
  onSelect: (s: Selection) => void;
  onPrune: (all: readonly string[], before: readonly string[]) => void;
  arranged: ReactNode;
}

const cellEl = (id: string) => document.querySelector(`[data-scene="vault"] .nx-gcell[data-id="${CSS.escape(id)}"] .nx-pic`);

/** Under the name: the state when it is not normal, else the kind. */
function second(r: Row, nameOf: (id: string) => string): { text: string; danger?: boolean } {
  if (r.kind === "folder") return { text: r.count ? filesText(r.count) : "Empty" };
  if (r.kind === "local") return { text: r.why === "notStored" || r.why === "huge" ? "Not stored" : r.why === "adding" ? "Adding" : r.why === "deleted" ? "In Deleted" : "Only here" };
  const c = codeOf(r.st);
  const t = hereText(r.file, r.st);
  const v = r.file.latest ? `v${r.file.latest.version_num}` : "";
  if (c === "fork" || c === "loose") return { text: t, danger: true };
  if (r.st.draft) return { text: t };
  if (t) return { text: r.st.who === "me" && v ? `${t}, ${v}` : t };
  if (r.st.who === "me") return { text: v ? `No change, ${v}` : "Yours" };
  if (r.st.who === "other" && r.st.lock) return { text: `${firstName(nameOf(r.st.lock.user_id))}, ${heldText(r.st.lock.acquired_at)}` };
  return { text: v ? `${fileKind(r.name).word}, ${v}` : fileKind(r.name).word };
}

function Caption({ name, room }: { name: string; room: number }) {
  const { lines, bare, cut } = nameLines(name, room, nameWidth);
  return <span className="nx-gname nx-vault-cap3" data-tip={cut || bare ? name : undefined}><span>{lines.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{l}</Fragment>)}</span></span>;
}

/** A folder as its newest four parts, with who has something in it. */
function FolderTiles({ row, parts }: { row: Extract<Row, { kind: "folder" }>; parts: readonly import("../../modules/vault/data/types").VaultFile[] }) {
  const { v } = useBrowser();
  const four = parts.slice(0, 4);
  return (
    <span className="nx-vault-tiles" data-n={four.length}>
      {four.length === 0 ? <FolderTile /> : four.map((f) => {
        const l = v.states.get(f.id)?.local;
        return <PartPicture key={f.id} path={l?.absolutePath ?? null} sha={l?.sha256 ?? f.latest?.sha256 ?? null} name={f.name} />;
      })}
      <span className="nx-sr">{row.name}</span>
    </span>
  );
}

/** Under the name: how many, what needs somebody, and who has something in it. Never over the pictures. */
function FolderLine({ row, roll }: { row: Extract<Row, { kind: "folder" }>; roll: Rollup | undefined }) {
  const { v } = useBrowser();
  const others = [...(roll?.others ?? [])].map((id) => v.nameOf(id));
  const left = leftFolderTip(v, row.folder.id);
  return (
    <span className="nx-vault-tileline nx-s12 nx-q" data-tip={left ?? undefined}>
      {left && <Mark name="leftout" title="" />}
      {roll && (roll.danger > 0 || roll.newer > 0) && <Mark name={roll.danger ? "loose" : "newer"} title={roll.danger ? (roll.danger === 1 ? "1 needs you" : `${roll.danger} need you`) : `${roll.newer} newer`} />}
      <span className="nx-cut">{left ? "Not synced, " : ""}{row.count ? filesText(row.count) : left ? "empty" : "Empty"}</span>
      {roll && roll.mine > 0 && <Mark name="gold" title="You have something in here" />}
      {others.length > 0 && <FaceStack names={others} size={18} max={2} />}
    </span>
  );
}

/** The largest that shows every folder without scrolling, up to about 200 px. */
export function tileSize(n: number, w: number, h: number, lineH: number): number {
  if (!n || !w || !h) return 112;
  for (let s = 208; s > 112; s -= 4) {
    const cols = Math.max(1, Math.floor((w - 32 + 12) / (Math.round((s * 4) / 3) + 12)));
    // Two across leaves more air than pictures.
    if (cols < Math.min(n, 3)) continue;
    if (Math.ceil(n / cols) * (s + 6 + lineH * 2 + 16 + 14) <= h - 16) return s;
  }
  return 112;
}

export const GalleryPane = forwardRef(function GalleryPane(p: Props, ref: Ref<DataListHandle>) {
  const b = useBrowser();
  const { nameOf } = b.v;
  const files = useRowJobs(b.v);
  // Folders and no files: the folders are the pictures.
  const tiles = p.folders.length > 0 && !p.groups.some((g) => g.items.length > 0);
  const shelf = useShelves(p.rows, tiles && p.folders.length <= SHELF_MAX);
  const groups = tiles ? [{ id: "folders", items: p.folders as readonly Row[] as Row[] }] : p.groups;
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const size = tiles ? Math.max(tileSize(p.folders.length, w, h - 44, OS === "win" ? 20 : 16), p.size) : p.size;
  return (
    <div ref={box} className="nx-vault-pane nx-vault-gallery">
      <div className="nx-vault-gbar">
        <div className="nx-vault-chips">
          {!tiles && p.folders.map((f) => (
            <button key={f.id} type="button" className="nx-vault-chip" data-folder-id={f.folder.id} data-tip={leftFolderTip(b.v, f.folder.id) ?? undefined} onClick={() => b.openFolder(f.folder.id)}>
              {leftFolderTip(b.v, f.folder.id) ? <Mark name="leftout" title="Not synced" /> : <Icon as={IconFolder} />} <span className="nx-cut">{f.name}</span> <span className="nx-q nx-num">{f.count}</span>
            </button>
          ))}
        </div>
        {p.arranged}
        <label className="nx-vault-size">
          <span className="nx-q nx-s12">Size</span>
          <input type="range" min={0} max={SIZES.length - 1} step={1} value={Math.max(0, SIZES.indexOf(p.size as (typeof SIZES)[number]))} aria-label="Picture size" onChange={(e) => p.onSize(SIZES[Number(e.target.value)]!)} />
        </label>
      </div>
      <PictureGrid<Row>
        ref={ref}
        label={b.v.vault?.name ?? "Vault"}
        groups={groups}
        getId={(r) => r.id}
        getLabel={(r) => r.name}
        describe={(r) => (r.kind === "file" ? describe(r.file, r.st, nameOf, changedText(changedAt(r))) : r.kind === "folder" ? `Folder, ${filesText(r.count)}` : "Only on this computer")}
        size={size}
        moreLines={(r, width) => Math.max(0, nameLines(r.name, width - 8, nameWidth).lines.length - 2)}
        picture={(r) => (r.kind === "folder" ? <FolderTiles row={r} parts={shelf?.get(r.folder.id)?.parts ?? []} /> : <RowPicture row={r} marks nameOf={nameOf} />)}
        caption={(r, _row, width) => {
          const room = width - 8;
          const j = files.get(r.id);
          const s = j && j.phase !== "failed" ? { text: j.phase === "asking" ? "Asking" : "Moving", danger: false } : second(r, nameOf);
          // The extension is not on the name: the kind is said here, where there is room for it.
          const kind = r.kind !== "folder" && nameLines(r.name, room, nameWidth).bare ? fileKind(r.name).word : "";
          const withKind = kind && !s.text.startsWith(kind) ? `${s.text}, ${kind.toLowerCase()}` : s.text;
          const said = nameWidth(withKind) <= room + 8 ? withKind : s.text;
          return (
            <>
              <Caption name={r.name} room={room} />
              {r.kind === "folder" ? <FolderLine row={r} roll={p.rows.rolls.get(r.folder.id)} /> : <span className={s.danger ? "nx-s12 nx-danger nx-vault-cap2" : "nx-s12 nx-q nx-vault-cap2"}>{said}</span>}
            </>
          );
        }}
        selection={p.sel}
        onSelect={p.onSelect}
        onPrune={p.onPrune}
        onOpen={(r) => p.onOpen(r, cellEl(r.id))}
        onPeek={(r) => p.onPeek(r, cellEl(r.id))}
        menu={p.menu}
        backgroundMenu={p.backgroundMenu}
        onToggleGroup={p.onToggleGroup}
        empty={p.empty}
        cellProps={(r) => (r.kind === "folder" ? {} : dragProps(b, () => draggedRows(r, p.sel.ids, p.rows.byId), { folders: () => draggedFolders(r, p.sel.ids, p.rows.byId) }))}
        cellTestId="file-cell"
      />
    </div>
  );
});
