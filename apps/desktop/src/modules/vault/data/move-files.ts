import type { FolderId, Lock, UserId, VaultFile } from "./types";

/** Moving files to another folder of the vault, for everyone: one after the other, each looked
 *  at again right before. (The new look: services/verbs `move`.) */
export interface MoveDeps {
  file: (id: string) => VaultFile | undefined;
  lockOf: (id: string) => Lock | null;
  /** The server said who has what. */
  locksKnown: () => boolean;
  me: UserId | null;
  nameOf: (id: UserId) => string;
  run: (f: VaultFile) => Promise<boolean>;
  /** Why the last one was not moved. */
  error: () => string | null;
  /** What became of its copy here, when that did not go along. */
  left: () => string | null;
  /** The same vault is still open. */
  same: () => boolean;
}

export interface Moved {
  moved: VaultFile[];
  failed: { name: string; why: string }[];
  /** Moved, but the copy on this computer stayed where it was. */
  left: VaultFile[];
}

/** What would really move, and what to ask first. One file is moved unasked. */
export function moveAsk(ids: readonly string[], to: FolderId | null, file: (id: string) => VaultFile | undefined, where: string): { ids: string[]; ask: string | null } {
  const go = [...new Set(ids)].filter((id) => file(id)?.folder_id !== to);
  return { ids: go, ask: go.length > 1 ? `Move ${go.length} files to ${where}, for everyone?` : null };
}

export async function moveInTurn(ids: readonly string[], to: FolderId | null, d: MoveDeps): Promise<Moved> {
  const out: Moved = { moved: [], failed: [], left: [] };
  for (const id of ids) {
    const f = d.file(id);
    const no = (why: string) => void out.failed.push({ name: f?.name ?? "One file", why });
    if (!d.same()) { no("another vault is open"); continue; }
    if (!f) { no("it is not in the vault anymore"); continue; }
    if (f.folder_id === to) continue;
    // Under somebody's hands the path of what they have open would change.
    if (!d.locksKnown()) { no("the vault has not said who has it"); continue; }
    const lock = d.lockOf(id);
    if (lock && lock.user_id !== d.me) { no(`${d.nameOf(lock.user_id)} has it checked out`); continue; }
    try {
      if (!(await d.run(f))) { no(d.error() ?? "it was not moved"); continue; }
    } catch (e) {
      no(e instanceof Error ? e.message : String(e));
      continue;
    }
    out.moved.push(f);
    if (d.left()) out.left.push(f);
  }
  return out;
}

const files = (n: number) => `${n} files`;
const end = (s: string) => s.replace(/\.?$/, ".");

/** Null: there was nothing to move. */
export function movedText(r: Moved, where: string): { text: string; error: boolean } | null {
  if (r.moved.length === 0 && r.failed.length === 0) return null;
  const went = r.moved.length === 0 ? "Nothing was moved." : `Moved ${r.moved.length === 1 ? r.moved[0]!.name : files(r.moved.length)} to ${where}.`;
  const stayed = r.failed.length === 0 ? "" : ` ${r.failed.length === 1 ? r.failed[0]!.name : files(r.failed.length)} stayed: ${end(r.failed[0]!.why)}`;
  const left = r.left.length === 0 ? "" : ` The ${r.left.length === 1 ? "copy" : "copies"} on this computer of ${r.left.length === 1 ? r.left[0]!.name : files(r.left.length)} stayed in the old folder.`;
  return { text: went + stayed + left, error: r.failed.length > 0 || r.left.length > 0 };
}
