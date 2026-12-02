/** Where you can be in the Vault. Plain JSON: Back, Forward and other modules use it. */
export type VaultPlace =
  | { kind: "folder"; folderId: string | null; file?: string | null }
  | { kind: "yours" | "newer" | "differs" | "recent" | "deleted" | "everyone" | "about" | "settings"; file?: string | null; /** Checked out, of one person. */ who?: string }
  /** From elsewhere: goes to the file wherever it is. `then` opens a line, it never commits. */
  | { kind: "file"; fileId: string; vaultId?: string | null; then?: "checkin" | "checkout" | "versions" };

export type PlaceKind = VaultPlace["kind"];

const KINDS: ReadonlySet<string> = new Set(["folder", "yours", "newer", "differs", "recent", "deleted", "everyone", "about", "settings", "file"]);

/** A place from storage or from an older build may be anything. */
export function readPlace(p: unknown): VaultPlace {
  if (p && typeof p === "object" && "kind" in p && KINDS.has(String((p as { kind: unknown }).kind))) {
    const q = p as VaultPlace;
    if (q.kind === "file" && typeof q.fileId !== "string") return ROOT;
    if (q.kind === "folder" && q.folderId !== null && typeof q.folderId !== "string") return ROOT;
    return q;
  }
  return ROOT;
}

export const ROOT: VaultPlace = { kind: "folder", folderId: null };

/** Where each vault was left, on this computer: opening it again goes back there. */
export const placeKey = (vaultId: string): string => `helios.next.vault.${vaultId}`;

/** Places that list files, and so have a selection, a filter and a gallery. */
export const LISTS: ReadonlySet<PlaceKind> = new Set<PlaceKind>(["folder", "yours", "newer", "differs", "recent"]);

export const fileOfPlace = (p: VaultPlace): string | null => (p.kind === "file" ? p.fileId : (p.file ?? null));

export const samePlace = (a: VaultPlace, b: VaultPlace): boolean =>
  a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.folderId === b.folderId)) && (a.kind !== "file" || (b.kind === "file" && a.fileId === b.fileId));
