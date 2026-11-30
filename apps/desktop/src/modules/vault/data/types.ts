export type VaultId = string;
export type FolderId = string;
export type FileId = string;
export type VersionId = string;
export type LockId = string;
export type UserId = string;

export interface Vault {
  id: VaultId;
  name: string;
  created_at: string;
  created_by: UserId;
  /** Optional flagship file for the vault (the project's master assembly),
   *  surfaced in the Insights view. DB-stored on pdm.vaults, admin-changeable.
   *  Null when no spotlight has been chosen. */
  spotlight_file_id?: FileId | null;
  /** A previous year's car: Helios doesn't auto-sync it (download on demand).
   *  Admin-changeable; missing on servers without the 20261109 migration. */
  archived?: boolean;
  /** Folders and formats nobody's Helios downloads by itself (leave-out.ts).
   *  Admin-changeable; missing on servers without the 20261201 migration. */
  leave_out?: unknown;
}

export interface Folder {
  id: FolderId;
  vault_id: VaultId;
  parent_id: FolderId | null;
  name: string;
  created_at: string;
  /** Soft-delete metadata (pdm.folders.deleted_at / deleted_by / delete_batch).
   *  Non-null deleted_at = in the recycle bin: excluded from the browse tree,
   *  listed by useDeletedFolders, recoverable via pdm_restore_folder. */
  deleted_at?: string | null;
  deleted_by?: UserId | null;
  delete_batch?: string | null;
}

export interface VaultFile {
  id: FileId;
  vault_id: VaultId;
  folder_id: FolderId | null;
  name: string;
  latest_version_id: VersionId | null;
  created_at: string;
  /** Null until the first check-in: a private draft only its creator can see.
   *  Missing on rows from a server without the column. */
  published_at?: string | null;
  created_by?: UserId | null;
  /** Latest version embedded directly on the file row (PostgREST
   *  `versions!files_latest_version_fk(...)`) so the file list carries the sha
   *  needed to download/check out WITHOUT a separate per-vault version fetch.
   *  Omitted by code paths / tests that don't request the embed; null when the
   *  file has no version. `properties` is excluded from the embed (the data
   *  card fetches that on demand) — see EmbeddedLatest. */
  latest?: EmbeddedLatest | null;
  /** Soft-delete metadata (pdm.files.deleted_at / deleted_by). Non-null
   *  deleted_at = the file is in the recycle bin: excluded from the normal
   *  browse list, listed by useDeletedFiles, recoverable via pdm_restore_file. */
  deleted_at?: string | null;
  deleted_by?: UserId | null;
  /** delete_batch uuid stamped when a folder delete soft-deletes this file as
   *  part of a subtree, so a folder restore brings back exactly that batch. */
  delete_batch?: string | null;
}

/** The latest-version fields embedded on a file row — everything on Version
 *  except the (potentially large) `properties` jsonb. */
export type EmbeddedLatest = Omit<Version, "properties">;

/** PostgREST select that pulls each file plus its latest version embedded as
 *  `latest` (one to-one join over files_latest_version_fk). Used by useFiles /
 *  useAllFiles so the file list carries the download sha with no second pass.
 *  `properties` is intentionally omitted to keep the payload small at
 *  thousands-of-files scale. */
export const FILE_WITH_LATEST_SELECT =
  "*, latest:versions!files_latest_version_fk(id,file_id,version_num,sha256,size_bytes,author_id,comment,parent_version_id,revision,created_at)";

export interface Version {
  id: VersionId;
  file_id: FileId;
  version_num: number;
  sha256: string;
  size_bytes: number;
  author_id: UserId | null;
  comment: string | null;
  parent_version_id: VersionId | null;
  /** Manually-stamped numeric revision (SW-PDM "Set Revision"), or null if this
   *  version has never been given a revision. Distinct from `version_num`. */
  revision: number | null;
  /** SolidWorks custom properties parsed from the file (data card), or null if
   *  not parsed yet. */
  properties: SwProperty[] | null;
  created_at: string;
}

/** A SolidWorks custom property name/value pair (data-card field). */
export interface SwProperty {
  name: string;
  value: string;
}

export interface Lock {
  id: LockId;
  file_id: FileId;
  user_id: UserId;
  acquired_at: string;
  released_at: string | null;
  force_released_by: UserId | null;
}

/** Role tiers in pdm.user_roles. `owner` is the super-user (set only via the
 *  bootstrap script); the others are managed from the in-app Admin panel. */
export type VaultRole = "owner" | "admin" | "editor" | "viewer";

/** A selectable SDM subteam. The list is managed in pdm.subteams (not
 *  hard-coded) and every account picks one at sign-up. */
export interface Subteam {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

/** One row from the admin_list_users RPC — every auth user plus their role
 *  (null when they've signed up but not been granted access yet), display
 *  name, and chosen subteam. */
export interface VaultUser {
  user_id: UserId;
  email: string | null;
  display_name: string | null;
  subteam: string | null;
  role: VaultRole | null;
  granted_at: string | null;
  created_at: string;
  /** Where the effective role comes from, populated only by the vault-scoped
   *  list (pdm_list_vault_roles): "vault" = a per-vault override row, "global" =
   *  inherited from the user's global role (no per-vault row). Absent on the
   *  global list (pdm_admin_list_users), where every role IS the global one.
   *  An inherited row can't be revoked in this vault — there's no per-vault row
   *  to remove — so Revoke must distinguish the two. */
  scope?: "vault" | "global";
}

/** Common shape returned by every data hook. */
export interface QueryResult<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}
