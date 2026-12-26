import { fetchManyByIdsChunked } from "./vault-bulk";
import type { FileId, FolderId, UserId } from "./types";

/** What a folder holds at this moment, asked of the server and not of the last sync. */
export interface FolderNow {
  files: { id: FileId; name: string }[];
  /** Checked out by somebody else. */
  held: { id: FileId; name: string; user: UserId }[];
}

/** PostgREST's own "no such function": the server is older than this app. Any other error is a real one. */
export const isOldFolderServer = (e: { code?: string } | null | undefined): boolean => e?.code === "PGRST202";

/** The live files of a folder and of every folder below it, and who else has any of them. Throws when it cannot be read. */
export async function readFolderNow(client: any, folderId: FolderId, me: UserId | null): Promise<FolderNow> {
  const folders = new Set<string>([folderId]);
  for (let level: string[] = [folderId]; level.length; ) {
    const below = await fetchManyByIdsChunked<{ id: string }>(live(client), "folders", "id", level, "parent_id", ["id"]);
    level = below.map((f) => f.id).filter((id) => !folders.has(id));
    for (const id of level) folders.add(id);
  }
  const files = await fetchManyByIdsChunked<{ id: FileId; name: string }>(live(client), "files", "id,name", [...folders], "folder_id", ["id"]);
  const locks = await fetchManyByIdsChunked<{ file_id: FileId; user_id: UserId }>(live(client, "released_at"), "locks", "file_id,user_id", files.map((f) => f.id), "file_id", ["file_id", "user_id"]);
  const name = new Map(files.map((f) => [f.id, f.name]));
  return {
    files: files.map(({ id, name }) => ({ id, name })),
    held: locks.filter((l) => l.user_id !== me).map((l) => ({ id: l.file_id, name: name.get(l.file_id) ?? "", user: l.user_id })),
  };
}

/** The same client, for rows that are not over. */
const live = (client: any, col = "deleted_at") => ({ from: (t: string) => ({ select: (s: string) => client.from(t).select(s).is(col, null) }) });
