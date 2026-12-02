/** What a run over many files would do, said before it does it. Pure. */
import type { VaultFile } from "../../modules/vault/data/types";
import { firstName, sizeText } from "../kit";
import { heldText } from "./words";
import { hasEdits, type FileState } from "./state";

export interface PlanRow {
  file: VaultFile;
  st: FileState;
  why: string;
}

export interface CheckInPlanView {
  /** Will become a version. */
  will: PlanRow[];
  /** Yours, unchanged: the lock goes, no version is made. */
  back: PlanRow[];
  /** Needs a tick each. `saved`: may hold unsaved changes. `lock`: edited without a check out. `back`: not edited, and only given back. */
  needs: (PlanRow & { tick: "saved" | "lock" | "back" })[];
  stays: PlanRow[];
}

const NO_BASE = "not known which version it was made from, check it in on its own";
const UNPROVEN = "not known which version this is, kept";
const num = (f: VaultFile) => f.latest?.version_num ?? 0;
const NO_IDS: ReadonlySet<string> = new Set();

/**
 * The number a check in makes. A draft has its bytes in the vault already, as a
 * version nobody else sees: the same bytes keep that number and become everyone's.
 */
export const nextNum = (file: VaultFile, st: FileState): number => (st.draft && file.latest && !hasEdits(st) ? file.latest.version_num : num(file) + 1);

export function planCheckIn(rows: readonly { file: VaultFile; st: FileState }[], nameOf: (id: string) => string): CheckInPlanView {
  const out: CheckInPlanView = { will: [], back: [], needs: [], stays: [] };
  for (const { file, st } of rows) {
    const add = (list: PlanRow[], why: string) => list.push({ file, st, why });
    const held = st.lock && st.who === "other" ? firstName(nameOf(st.lock.user_id)) : "";
    if (st.who === "asking") add(out.stays, "the vault has not said who has it");
    else if (st.here === "noFolder" || st.here === "reading" || st.here === "unreachable") add(out.stays, st.here === "reading" ? "still being read" : "no Helios folder here");
    else if (st.here === "twoVersions") add(out.stays, "two versions");
    else if (st.who === "other") add(out.stays, st.here === "edited" ? `${held} has it, your edit stays here` : `${held} has it`);
    else if (st.who === "me") {
      if (st.here === "notHere") add(out.stays, "no copy on this computer");
      else if (st.here === "behind") add(out.stays, "an older version, not edited");
      else if (st.here === "notStored") add(out.stays, "solver output");
      else if (hasEdits(st) || st.draft) {
        if (st.noBase) add(out.stays, NO_BASE);
        else if (st.saved !== "saved") out.needs.push({ file, st, why: st.saved === "unsaved" ? "unsaved in SolidWorks" : "SolidWorks may hold newer changes", tick: "saved" });
        else add(out.will, st.draft ? `as v${nextNum(file, st)}, everyone will see it` : `v${num(file)} to v${num(file) + 1}`);
      } else if (st.saved === "unsaved") add(out.stays, "open, may not be saved");
      // Nothing to send, and whether it may go back nobody can know: a tick says so.
      else if (st.saved === "unknown") out.needs.push({ file, st, why: "not edited, may be open in SolidWorks", tick: "back" });
      else add(out.back, "no new version");
    } else if (st.here === "edited") {
      if (st.noBase) add(out.stays, NO_BASE);
      else if (st.saved !== "saved") add(out.stays, "open, may not be saved");
      else out.needs.push({ file, st, why: "not checked out", tick: "lock" });
    } else if (st.here === "behind") add(out.stays, "newer in the vault");
    else add(out.stays, "nothing to check in");
  }
  return out;
}

export interface CheckOutPlanView {
  will: PlanRow[];
  stays: PlanRow[];
  others: PlanRow[];
}

export function planCheckOut(rows: readonly { file: VaultFile; st: FileState }[], nameOf: (id: string) => string, asked: ReadonlySet<string> = NO_IDS): CheckOutPlanView {
  const out: CheckOutPlanView = { will: [], stays: [], others: [] };
  for (const { file, st } of rows) {
    const row = (why: string): PlanRow => ({ file, st, why });
    if (st.who === "asking") out.stays.push(row("the vault has not said who has it"));
    else if (st.who === "me") out.stays.push(row("yours already"));
    else if (asked.has(file.id)) out.stays.push(row("still asking the vault"));
    else if (st.who === "other" && st.lock) out.others.push(row(`${firstName(nameOf(st.lock.user_id))}, ${heldText(st.lock.acquired_at)}`));
    else if (hasEdits(st)) out.stays.push(row(st.here === "twoVersions" ? "two versions" : "edited here, check it out on its own"));
    else if (st.here === "reading" || st.here === "unreachable") out.stays.push(row(st.here === "reading" ? "still being read" : "the Helios folder cannot be reached"));
    else if (st.unproven) out.stays.push(row(UNPROVEN));
    else if (st.here === "behind" && st.saved !== "saved") out.stays.push(row("open here, may hold unsaved changes"));
    else out.will.push(row(st.here === "behind" ? `gets v${num(file)} first` : st.here === "notHere" && file.latest ? `gets ${sizeText(file.latest.size_bytes)}` : file.latest ? `v${num(file)}` : ""));
  }
  return out;
}

/** More than this is not decided in passing. */
export const HUGE = 20;

/**
 * Several files that all simply go: their ids, checked out at once with no plan.
 * Null when any stays, somebody has one, a file is not known, or there are more than `most`. Pure.
 */
export function quickCheckOut(rows: readonly { file: VaultFile; st: FileState }[], count: number, nameOf: (id: string) => string, asked: ReadonlySet<string> = NO_IDS, most = HUGE): string[] | null {
  if (count < 1 || count > most || rows.length !== count) return null;
  const p = planCheckOut(rows, nameOf, asked);
  return p.stays.length || p.others.length || p.will.length !== count ? null : p.will.map((x) => x.file.id);
}

export function planGet(rows: readonly { file: VaultFile; st: FileState }[]): { will: PlanRow[]; stays: PlanRow[] } {
  const out: { will: PlanRow[]; stays: PlanRow[] } = { will: [], stays: [] };
  for (const { file, st } of rows) {
    if (st.unproven) out.stays.push({ file, st, why: UNPROVEN });
    else if (st.here === "behind" && st.saved === "unsaved") out.stays.push({ file, st, why: "open here, may hold unsaved changes" });
    else if (st.here === "behind" || (st.here === "notHere" && file.latest)) out.will.push({ file, st, why: `${st.here === "behind" && st.localNum ? `v${st.localNum} to ` : ""}v${num(file)}, ${sizeText(file.latest?.size_bytes ?? 0)}` });
    else out.stays.push({ file, st, why: hasEdits(st) ? "edited here, kept" : st.here === "notStored" ? "not stored" : "here already" });
  }
  return out;
}
