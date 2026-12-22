import { createContext, useContext } from "react";
import type { FileId, Folder, FolderId, Lock, VaultFile, Version } from "../../modules/vault/data/types";
import type { NoteSpec, Selection } from "../kit";
import type { VaultServices } from "./services/store";
import type { Row } from "./rows";
import type { VaultPlace } from "./place";

export type ViewId = "list" | "gallery" | "assembly";

/** One line at a time, under the thing it is about. */
export type Line =
  | { kind: "checkin"; fileId: FileId }
  | { kind: "stale"; fileId: FileId; note: string | null; why: string; asSaved?: boolean }
  | { kind: "takeback"; fileId: FileId; version: Version }
  | { kind: "putback"; fileId: FileId; version: Version }
  | { kind: "keep"; fileId: FileId }
  /** One version as the copy here. Null: the newest. */
  | { kind: "getversion"; fileId: FileId; version: Version | null }
  | { kind: "replace"; fileId: FileId }
  | { kind: "release"; fileId: FileId; lock: Lock }
  | { kind: "message"; fileId: FileId }
  | { kind: "delete"; ids: readonly FileId[] }
  | { kind: "deleteFolder"; folder: Folder }
  | { kind: "deleteFromVault"; fileId: FileId }
  | { kind: "newFolder"; parent: FolderId | null }
  | { kind: "newVault" }
  | { kind: "move"; ids: readonly FileId[] };

export type PlanOp = "checkin" | "checkout" | "get";
export interface Plan {
  op: PlanOp;
  /** What it is called: a folder's name, or nothing for a selection. */
  name: string | null;
  ids: readonly FileId[];
}

/** Dialogs: only for what nothing can undo. */
export type Ask =
  | { kind: "throwaway"; fileId: FileId }
  | { kind: "discard"; fileId: FileId }
  | { kind: "revision"; fileId: FileId }
  /** One number, or each its next, on the newest version of several. */
  | { kind: "revisions"; ids: readonly FileId[] }
  | { kind: "deleteHeld"; ids: readonly FileId[]; folder?: Folder; held: { file: Pick<VaultFile, "id" | "name">; who: string }[]; /** Mine and edited: an undo offers these back. */ kept?: readonly FileId[] };

export interface Browser {
  v: VaultServices;
  place: VaultPlace;
  go: (p: VaultPlace, o?: { replace?: boolean }) => void;
  /** Goes to a file wherever it is. */
  openFile: (id: FileId, o?: { vaultId?: string | null; then?: "checkin" | "checkout" | "versions" }) => void;
  openFolder: (id: FolderId | null) => void;

  sel: Selection;
  setSel: (s: Selection) => void;
  /** The one selected file, however it is listed. */
  file: VaultFile | null;
  /** Nothing that reaches anyone is armed until the person touched the list. */
  armed: boolean;

  line: Line | null;
  openLine: (l: Line | null) => void;
  ask: Ask | null;
  setAsk: (a: Ask | null) => void;
  plan: Plan | null;
  setPlan: (p: Plan | null) => void;

  /** The version on the stage, when it is not what is here. */
  scrub: string | null;
  setScrub: (id: string | null) => void;
  /** Full window viewer, or the compare of two versions. */
  viewer: null | { kind: "part" } | { kind: "compare"; a: string; b: string };
  openViewer: (x: Browser["viewer"], from?: Element | null) => void;

  /** Names its object in full: it stays while something else is picked. `server`: goes when the server answers again. */
  say: (n: (NoteSpec & { server?: boolean }) | string) => void;
  /** Gets them and says how it went, also what was left alone. `edited`: in the same place, and not asked for because they are edited here. */
  get: (ids: readonly FileId[], edited?: readonly FileId[]) => void;
  checkOut: (id: FileId) => void;
  /** Selects and shows rows of this place as soon as the list has them: what was just made or put back. */
  pickRows: (ids: readonly string[]) => void;
  /** Files a set of rows stands for, folders opened up. */
  filesOf: (ids: Iterable<string>) => VaultFile[];
  rowById: (id: string) => Row | undefined;
  /** Versions strip raised to show every note. */
  notes: boolean;
  setNotes: (on: boolean) => void;
  pins: readonly FolderId[];
  setPin: (id: FolderId, on: boolean) => void;
  /** What is selected at this moment, for whoever waited since. Absent in tests. */
  selNow?: () => ReadonlySet<string>;
  /** The assemblies that use a file now (a server read). Absent in tests: a delete then always asks. */
  whereUsed?: (id: FileId) => Promise<readonly { parentFileId: FileId }[]>;
  /** Open the Assembly view on this assembly. Absent in tests. */
  showAssembly?: (id: FileId) => void;
}

export const BrowserContext = createContext<Browser | null>(null);
export function useBrowser(): Browser {
  const b = useContext(BrowserContext);
  if (!b) throw new Error("useBrowser outside the vault view");
  return b;
}
