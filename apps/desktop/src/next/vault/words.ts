/** The sentences of the Vault. Names, then facts. */
import { ageText, dateText, firstName, isUnreached, plainError, plural, sizeText, timeText } from "../kit";
import type { VaultFile } from "../../modules/vault/data/types";
import type { BatchResult } from "../../modules/vault/data/useVaultBatchOps";
import { codeOf, isCad, type FileState } from "./state";

/** How long somebody has had it. Seconds are noise in a list. */
export const heldText = (iso: string): string => (Date.now() - Date.parse(iso) < 60_000 ? "now" : ageText(iso));

/** `11 / 13`, `Edited`, `Not checked out`. Empty when normal. */
export function hereText(f: VaultFile, s: FileState): string {
  switch (codeOf(s)) {
    case "fork":
      return "Two versions";
    case "loose":
      return "Edited, not checked out";
    case "draft":
      return "Only here";
    case "notStored":
      return "Not stored";
    default:
  }
  if (s.saved === "unsaved" && (s.who === "me" || s.here === "edited")) return isCad(f.name) ? "Unsaved" : "Open elsewhere";
  if (s.here === "edited") return s.saved === "unknown" ? "May be unsaved" : "Edited";
  if (s.here === "behind") return s.localNum !== null && f.latest ? `Update to v${f.latest.version_num}` : "Update";
  return "";
}

/** The same in a list column, where nothing is left blank: an empty cell reads as not known. */
export function hereFull(f: VaultFile, s: FileState): string {
  return hereText(f, s) || (s.here === "notHere" ? "Not downloaded" : s.here === "current" ? "Up to date" : "");
}

export function withText(s: FileState, nameOf: (id: string) => string): string {
  if (s.who === "me") return s.draft ? "" : "You";
  if (s.who === "other" && s.lock) return `${firstName(nameOf(s.lock.user_id))} ${heldText(s.lock.acquired_at)}`;
  // Said, not left blank: an empty cell reads as not known.
  return s.who === "nobody" && !s.draft ? "Available" : "";
}

/** The line under the name in the inspector. */
export function factLine(f: VaultFile, s: FileState, nameOf: (id: string) => string): string {
  const v = f.latest ? `v${f.latest.version_num}` : null;
  const size = f.latest?.size_bytes != null ? sizeText(f.latest.size_bytes) : s.local ? sizeText(s.local.sizeBytes) : "";
  const since = s.lock ? dateText(s.lock.acquired_at, { time: true }) : "";
  switch (codeOf(s)) {
    case "fork": {
      const open = s.saved === "unsaved" ? (isCad(f.name) ? " Unsaved in SolidWorks." : " Open in another program.") : s.saved === "unknown" ? " SolidWorks may hold newer changes." : "";
      return `${s.baseNum !== null && v ? `Two versions. Yours is on v${s.baseNum}, edited. The vault has ${v}.` : "Two versions."}${open}`;
    }
    case "loose":
      return "Edited on this computer, not checked out.";
    case "draft":
      // Its bytes are in the vault, where nobody else sees them. A draft prints no version.
      return `Private to you until you check it in.${s.who === "nobody" ? " Not checked out." : ""}${s.saved === "unsaved" ? (isCad(f.name) ? " Unsaved in SolidWorks." : " Open in another program.") : ""}`;
    case "notStored":
      return v ? `Solver output, ${v} in the vault. Helios does not get it by itself.` : "Solver output. The vault does not store it.";
    default:
  }
  if (s.unproven) return `${s.who === "me" && since ? `Yours since ${since}. ` : ""}Not known yet which version is here.${v ? ` The vault has ${v}.` : ""}`;
  if (s.who === "me") {
    if (s.here === "notHere") return `${v ?? "Yours"}, yours since ${since}. Not on this computer.`;
    if (s.here === "behind") return s.localNum !== null && v ? `You have v${s.localNum}. The vault has ${v}. Yours since ${since}.` : `An older version is here. The vault has ${v}.`;
    const what = s.saved === "unsaved" ? (isCad(f.name) ? "unsaved in SolidWorks" : "open in another program") : s.here === "edited" ? (s.saved === "unknown" ? "may be unsaved in SolidWorks" : "edited") : null;
    if (what) return `${v ? `${v}, ` : ""}${what}. Yours since ${since}.`;
    return `${v ? `${v}, ` : ""}yours since ${since}.${size ? ` ${size}.` : ""}`;
  }
  if (s.here === "behind") return s.localNum !== null && v ? `You have v${s.localNum}. The vault has ${v}.` : `An older version is here. The vault has ${v}.`;
  if (s.who === "other" && s.lock) return `${nameOf(s.lock.user_id)}, ${heldText(s.lock.acquired_at)}.${v ? ` ${v}.` : ""}${size ? ` ${size}.` : ""}`;
  if (!v) return size ? `${size}.` : "";
  const tail = size ? ` ${size}.` : "";
  if (s.here === "current") return `${v}, current.${tail}`;
  if (s.here === "notHere") return `${v}, not on this computer.${tail}`;
  return `${v}.${tail}`;
}

/** What a screen reader says after the name. */
export function describe(f: VaultFile, s: FileState, nameOf: (id: string) => string, changed: string): string {
  const bits: string[] = [];
  if (f.latest && !s.draft) bits.push(`version ${f.latest.version_num}`);
  const h = hereFull(f, s);
  if (h) bits.push(h);
  if (s.who === "me") bits.push("you have it checked out");
  else if (s.who === "other" && s.lock) bits.push(`${nameOf(s.lock.user_id)} has it, ${heldText(s.lock.acquired_at)}`);
  else if (s.who === "asking") bits.push("asking who has it");
  if (changed) bits.push(`changed ${changed}`);
  return bits.join(", ");
}

/** `Friday 4:48 PM`, `Dec 8`: for a list column. */
export const changedText = (iso: string | null | undefined): string => (iso ? dateText(iso, { column: true }) : "");
export const whenText = (iso: string | null | undefined): string => (iso ? dateText(iso, { time: true }) : "");
export const clock = (iso: string): string => timeText(iso);

export const filesText = (n: number): string => plural(n, "file");

/** A note outlives the selection, so it starts with what it is about. */
export function named(name: string, text: string): string {
  const t = text.trim();
  const v = /^Checked in (v\d+)\.(.*)$/.exec(t);
  if (v) return `${name} is ${v[1]}.${v[2]}`;
  return t.startsWith(name) ? t : `${name}: ${/^[A-Z][a-z]/.test(t) && !/^Helios|^SolidWorks/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t}`;
}

/** Nothing answered: it may have gone through. Never say that it did not. */
export const unclear = (message: string | null | undefined): boolean => isUnreached(message);

/** Windows would not let the copy here be replaced: somebody holds it open. Not the server's doing. */
export const heldOpen = (error: string | null | undefined): boolean => /access is denied|os error (5|32)|being used by another process|sharing violation/i.test(error ?? "");
export const openElsewhere = (name: string, then: string): string => `${name} is open in SolidWorks or another program, or an open assembly uses it. Close it there, then ${then}.`;

/** Refusals the server writes for machines. Everything else passes through. */
export function refusal(message: string | null | undefined, nameOf?: string): string {
  const m = (message ?? "").replace(/\s*[\u2013\u2014]\s*/g, ", ").trim();
  if (!m) return "The vault did not say why.";
  if (/no active lock held by caller/i.test(m)) return "You no longer have it checked out.";
  const plain = plainError(m);
  if (plain) return plain;
  return nameOf ? m.replace(/\bfile [0-9a-f]{8}-[0-9a-f-]{27}\b/i, nameOf) : m;
}

/** `a, why`, `a and b, why` when they share it, and how many more. */
function those(xs: BatchResult["outcomes"]): string {
  const why = (o: BatchResult["outcomes"][number]) => lower(refusal(o.reason, o.name)).replace(/\.$/, "");
  if (xs.every((o) => why(o) === why(xs[0]!))) {
    const names = xs.slice(0, 3).map((o) => o.name);
    const rest = xs.length - names.length;
    return `${rest || names.length < 2 ? names.join(", ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}${rest ? ` and ${rest} more` : ""}, ${why(xs[0]!)}`;
  }
  const rest = xs.length - 2;
  return `${xs.slice(0, 2).map((o) => `${o.name}, ${why(o)}`).join("; ")}${rest > 0 ? `; and ${rest} more` : ""}`;
}

/** How a Get went, also what was left alone and why. `edited`: more in that place, not asked for because they are edited. */
export function getResult(r: BatchResult, edited = 0): { text: string; tone?: "error" } {
  const also = edited ? ` ${plural(edited, "edited file")} ${edited === 1 ? "was" : "were"} not touched.` : "";
  const n = r.done?.length ?? r.ok;
  const one = r.total === 1 ? r.outcomes[0] : undefined;
  if (one) return { text: `${one.name}: ${lower(refusal(one.reason, one.name))}${also ? `${/\.$/.test(refusal(one.reason, one.name)) ? "" : "."}${also}` : ""}`, tone: one.kind === "failed" ? "error" : undefined };
  const head = r.stopped ? `Stopped. Got ${n} of ${r.total}.` : n === r.total ? `Got ${plural(n, "file")}.` : `Got ${n} of ${r.total}.`;
  const bad = r.outcomes.filter((o) => o.kind === "failed");
  const kept = r.outcomes.filter((o) => o.kind === "skipped");
  const say = (what: string, xs: typeof bad) => (xs.length ? ` ${plural(xs.length, "file")} ${what}: ${those(xs)}.` : "");
  return { text: `${head}${say("did not arrive", bad)}${say(kept.length === 1 ? "was left as it is" : "were left as they are", kept)}${also}`, tone: bad.length ? "error" : undefined };
}
const lower = (t: string): string => (/^[A-Z][a-z]/.test(t) && !/^(Helios|SolidWorks)\b/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t);
