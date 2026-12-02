/** Why a verb is off, in words. Null when it is on. */
import type { VaultFile } from "../../modules/vault/data/types";
import { MOD } from "../kit";
import { codeOf, hasEdits, type FileState } from "./state";
import { jobWhy } from "./services/jobs";
import type { VaultServices } from "./services/store";

/** Verbs that reach the server. */
export function serverWhy(v: VaultServices): string | null {
  if (v.offlineSince) return "Needs the server";
  // What is on screen may be older than the failure. Nothing acts on it.
  if (v.locksError) return "Could not ask who has it";
  if (v.filesError || v.foldersError) return "The vault did not answer";
  if (v.lockByFile === null) return "Asking the vault";
  return null;
}

export function writeWhy(v: VaultServices): string | null {
  if (!v.perms.ready && !v.perms.canEdit) return "Asking what you may do here";
  if (!v.perms.canEdit) return "Your role can look, not change. A lead or an admin can change that.";
  return serverWhy(v);
}

/** Not an edit and not behind: the server has not said. */
export const UNKNOWN_COPY = "Helios has not been told yet which version this copy is";

/** Verbs on bytes here. */
export function bytesWhy(v: VaultServices): string | null {
  if (!v.vaultPath) return "No Helios folder is chosen on this computer";
  if (v.rootMissing) return "The Helios folder cannot be reached";
  if (v.localFiles === null) return "Still reading the folder on this computer";
  return null;
}

export function checkOutWhy(v: VaultServices, f: VaultFile, s: FileState, armed: boolean): string | null {
  const w = writeWhy(v);
  if (w) return w;
  if (s.who === "me") return "You have it already";
  if (s.who === "other" && s.lock) return `${v.nameOf(s.lock.user_id)} has it`;
  if (v.vaultPath && v.rootMissing) return "The Helios folder cannot be reached";
  if (v.vaultPath && v.localFiles === null) return "Still reading the folder on this computer";
  if (s.unproven) return UNKNOWN_COPY;
  if (s.draft && f.created_by && f.created_by !== v.me) return "It was never checked in";
  if (v.asked.has(f.id)) return "Asking the vault";
  if (!armed) return "Pick the file first";
  return null;
}

export function checkInWhy(v: VaultServices, s: FileState): string | null {
  const w = writeWhy(v);
  if (w) return w;
  if (s.who !== "me") return s.who === "other" ? "Somebody else has it" : "Not checked out";
  if (!v.vaultPath) return "No Helios folder is chosen on this computer";
  if (s.here === "notHere" || s.here === "notStored") return "There is no copy on this computer";
  if (s.unproven) return UNKNOWN_COPY;
  if (s.here === "behind") return "Your copy is an older version nobody edited. Get the new one first.";
  return bytesWhy(v);
}

/** Putting a version back writes over the copy here: never over edits, or what may not be saved. */
export function putBackWhy(v: VaultServices, s: FileState, f: VaultFile): string | null {
  const w = writeWhy(v);
  if (w) return w;
  if (s.who === "other" && s.lock) return `${v.nameOf(s.lock.user_id)} has it checked out`;
  if (hasEdits(s)) return s.who === "me" ? "It was edited here. Check that in, or throw it away first." : `It was edited here. Get v${f.latest?.version_num ?? ""} first.`;
  if (s.saved === "unsaved") return "It is open and may hold changes that are not saved. Save and close it first.";
  if (s.saved === "unknown") return "SolidWorks may hold newer changes. Check it in first, or close SolidWorks.";
  if (v.vaultPath) {
    if (v.rootMissing) return "The Helios folder cannot be reached";
    if (v.localFiles === null) return "Still reading the folder on this computer";
  }
  return null;
}

/** Giving back is safe only when the bytes are the vault's and nothing is open. Where that is not known it is asked first. */
export function giveBackWhy(v: VaultServices, s: FileState): string | null {
  const w = writeWhy(v);
  if (w) return w;
  if (s.who !== "me") return "You do not have it";
  if (s.draft) return "It was never checked in. Check it in, or throw it away.";
  if (hasEdits(s)) return "It was edited here. Check it in, or throw the changes away.";
  if (s.saved === "unsaved") return "It is open and may not be saved";
  if (v.vaultPath && v.rootMissing) return "The Helios folder cannot be reached";
  return null;
}

export function getWhy(v: VaultServices): string | null {
  if (v.offlineSince) return "Needs the server";
  if (v.filesError || v.foldersError) return "The vault did not answer";
  return bytesWhy(v);
}

/** Bytes put under an open document are built over by the next save there. */
export function getFileWhy(v: VaultServices, s: FileState): string | null {
  return getWhy(v) ?? (s.unproven ? UNKNOWN_COPY : null) ?? (s.local && s.saved === "unsaved" ? "It is open here and may hold changes that are not saved. Save and close it first" : null);
}

/** One version over the copy here, edits and all. What SolidWorks may hold is asked in the line. */
export function getVersionWhy(v: VaultServices, s: FileState, older: boolean): string | null {
  if (s.draft) return "It was never checked in";
  if (older && s.who === "me") return "You have it checked out. Put that version back, or save a copy of it";
  return getFileWhy(v, s);
}

/** A file can be deleted by whoever holds it, or an admin of the vault. */
export function deleteWhy(v: VaultServices, states: readonly FileState[]): string | null {
  const w = writeWhy(v);
  if (w) return w;
  if (v.perms.isVaultAdmin || states.every((s) => s.who === "me")) return null;
  return states.length === 1 ? "Check it out first to delete it" : "Only files you have checked out can be deleted";
}

export function moveWhy(v: VaultServices): string | null {
  const w = writeWhy(v);
  if (w) return w;
  return v.perms.isVaultAdmin ? null : "Admins of this vault move files";
}

export const isBehind = (s: FileState): boolean => s.here === "behind";
export const wantsGet = (s: FileState): boolean => s.here === "behind" || s.here === "notHere";
export const isQuiet = (s: FileState): boolean => codeOf(s) === "current";
export const chord = (k: string): string => `${MOD} ${k}`;

export { jobWhy };
