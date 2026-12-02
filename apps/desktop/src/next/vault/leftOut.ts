/** What is left out of downloads, in words, and how to get it all the same. */
import { folderLeftOut, leftOutWhy, type LeftOut } from "../../modules/vault/data/leave-out";
import type { FolderId, VaultFile } from "../../modules/vault/data/types";
import type { VaultServices } from "./services/store";

type V = Pick<VaultServices, "leaveOut" | "folderById">;
const why = (v: V, l: LeftOut, self?: FolderId) => leftOutWhy(l, (id) => v.folderById.get(id)?.name, self);

export const leftFolder = (v: V, id: FolderId | null | undefined): LeftOut | null => folderLeftOut(v.leaveOut?.test, id);

/** `Left out of downloads for everyone.` Null: it is not left out. */
export function leftFolderWhy(v: V, id: FolderId | null | undefined): string | null {
  const l = leftFolder(v, id);
  return l && id ? why(v, l, id) : null;
}
export function leftFileWhy(v: V, f: VaultFile): string | null {
  const l = v.leaveOut?.test?.(f) ?? null;
  return l && why(v, l);
}

const how = (t: string | null): string | null => t && `${t} It is in the vault. To get it here, right-click it and choose Get.`;
export const leftFolderTip = (v: V, id: FolderId): string | null => how(leftFolderWhy(v, id));
export const leftFileTip = (v: V, f: VaultFile): string | null => how(leftFileWhy(v, f));
