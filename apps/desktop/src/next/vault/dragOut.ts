import type { DragEvent } from "react";
import { beginDrag, type DragFile } from "../../modules/vault/data/drag-out";
import { IS_WINDOWS } from "../../lib/platform";
import type { VaultFile } from "../../modules/vault/data/types";
import type { LocalFile } from "../../modules/vault/data/useLocalFolderScan";
import type { Browser } from "./ctx";
import type { Row } from "./rows";
import type { FileState } from "./state";

export function dragFile(f: VaultFile, s: FileState): DragFile {
  return {
    id: f.id, name: f.name, path: s.local?.absolutePath ?? null, sha: s.local?.sha256 ?? null,
    here: s.here === "reading" || s.here === "noFolder" || s.here === "unreachable" ? null : s.local !== null,
    older: s.here === "behind" ? { have: s.localNum, newest: f.latest?.version_num ?? null } : null,
  };
}
export const dragLocal = (l: LocalFile): DragFile => ({ id: null, name: l.basename, path: l.absolutePath, sha: l.sha256, here: true, older: null });

const of = (r: Row): DragFile[] => (r.kind === "file" ? [dragFile(r.file, r.st)] : r.kind === "local" ? [dragLocal(r.local)] : []);

/** All that is picked when it is one of them, else itself. */
export function draggedRows(r: Row, picked: ReadonlySet<string>, byId: ReadonlyMap<string, Row>): DragFile[] {
  return picked.has(r.id) && picked.size > 1 ? [...picked].flatMap((id) => { const x = byId.get(id); return x ? of(x) : []; }) : of(r);
}

/** The folders picked along with it. */
export const draggedFolders = (r: Row, picked: ReadonlySet<string>, byId: ReadonlyMap<string, Row>): number =>
  picked.has(r.id) && picked.size > 1 ? [...picked].filter((id) => byId.get(id)?.kind === "folder").length : 0;

type Where = Pick<Browser, "v" | "say" | "get">;
export const canMove = (v: Where["v"]): boolean => v.perms.isVaultAdmin && !v.offlineSince;

interface DragPropsOpts {
  /** From here who may moves files to another folder, on every system. */
  moves?: boolean;
  folders?: () => number;
}

/** What makes something draggable, or nothing. */
export function dragProps(b: Where, files: () => DragFile[], o: DragPropsOpts = {}): { draggable?: true; onDragStart?: (e: DragEvent) => void } {
  if (!IS_WINDOWS && !(o.moves && canMove(b.v))) return {};
  return {
    draggable: true,
    onDragStart: (e) => {
      e.stopPropagation();
      void beginDrag(e, {
        files: files(), folders: o.folders?.() ?? 0, root: b.v.root, mayMove: canMove(b.v),
        say: (s) => b.say({ text: s.text, ...(s.error ? { tone: "error" as const } : {}), ...(s.action ? { action: s.action } : {}) }),
        get: (ids) => b.get(ids),
      });
    },
  };
}
