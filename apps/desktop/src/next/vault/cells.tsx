import { memo } from "react";
import { Face, FaceStack, FolderTile, Mark, MarkText, PartPicture, KindTile, firstName, plural, type MarkName } from "../kit";
import type { VaultFile } from "../../modules/vault/data/types";
import { codeOf, isCad, type FileState } from "./state";
import { heldText, hereFull, hereText } from "./words";
import type { Row, Rollup } from "./rows";
import type { FileJob } from "./services/jobs";

const MARK: Partial<Record<ReturnType<typeof codeOf>, MarkName>> = { fork: "fork", loose: "loose", newer: "newer", draft: "draft", notStored: "nostore", notHere: "cloud", yoursEdited: "pencil", yoursUnsaved: "unsaved" };

/** The mark for what is here, or null when there is nothing to say. */
export function hereMark(f: VaultFile, s: FileState): { mark: MarkName; text: string; tip?: string } | null {
  const c = codeOf(s);
  const text = hereText(f, s);
  if (c === "notHere") return { mark: "cloud", text: "", tip: "Not on this computer" };
  if (s.saved === "unsaved" && (s.who === "me" || s.here === "edited") && c !== "fork" && c !== "loose") return { mark: "unsaved", text, tip: isCad(f.name) ? "Unsaved in SolidWorks" : "Open in another program" };
  if (s.here === "edited" && c !== "loose") return { mark: s.saved === "saved" ? "pencil" : "unsaved", text, tip: s.saved === "unknown" ? "SolidWorks may hold newer changes" : undefined };
  // Yours and older here: both facts are printed, in their own columns.
  if (s.here === "behind" && c !== "fork") return { mark: "newer", text, tip: s.localNum !== null && f.latest ? `You have v${s.localNum}. The vault has v${f.latest.version_num}.` : "An older version is here" };
  const mark = MARK[c];
  return mark ? { mark, text } : null;
}

/** Left out of downloads: said where somebody would otherwise wonder why it is not here. */
export const NotSynced = ({ tip }: { tip: string }) => <span className="nx-vault-quiet" data-tip={tip}><MarkText name="leftout" title="">Not synced</MarkText></span>;

export const HereCell = memo(function HereCell({ row, job, left }: { row: Row; job: FileJob | null; /** It is left out, and what to say about that. */ left?: string | null }) {
  if (job && job.phase !== "failed") {
    return <MarkText name="ask" title={job.phase === "asking" ? "Asking the vault" : "Moving"}>{job.phase === "asking" ? "Asking" : job.verb === "get" ? "Getting" : job.verb === "checkin" ? "Sending" : "Working"}</MarkText>;
  }
  if (row.kind === "local") {
    if (row.why === "huge") return <MarkText name="nostore" title="Too big to be added by itself">Not stored</MarkText>;
    if (row.why === "notStored") return <MarkText name="nostore" title="Solver output. The vault does not store it.">Not stored</MarkText>;
    if (row.why === "deleted") return <MarkText name="draft" title="Deleted from the vault. It stands in Deleted, with its history.">In Deleted</MarkText>;
    return <MarkText name={row.why === "adding" ? "ask" : "draft"} title={row.error ?? "Only on this computer"}>{row.why === "adding" ? "Adding" : row.why === "failed" ? "Not added" : "Only here"}</MarkText>;
  }
  if (row.kind !== "file") return null;
  const h = hereMark(row.file, row.st);
  const full = hereFull(row.file, row.st);
  if (full === "Up to date") return <span className="nx-vault-quiet"><MarkText name="check" title="This computer has the newest version">{full}</MarkText></span>;
  if (full === "Not downloaded" && left) return <NotSynced tip={left} />;
  if (full === "Not downloaded") return <span className="nx-vault-quiet"><MarkText name="cloud" title="In the vault, not on this computer">{full}</MarkText></span>;
  if (!h) return null;
  return h.text ? <MarkText name={h.mark} title={h.tip}>{h.text}</MarkText> : <Mark name={h.mark} title={h.tip} />;
});

export const WithCell = memo(function WithCell({ row, nameOf }: { row: Row; nameOf: (id: string) => string }) {
  if (row.kind !== "file") return null;
  const { who, lock } = row.st;
  // A draft is nobody's to take yet: gold is for what others are kept from.
  if (who === "me") return row.st.draft ? null : <span className="nx-mkt"><Mark name="gold" /><span>You</span></span>;
  if (who === "nobody" && !row.st.draft) return <span className="nx-q">Available</span>;
  if (who !== "other" || !lock) return null;
  const n = nameOf(lock.user_id);
  return (
    <span className="nx-mkt" data-tip={`${n}, ${heldText(lock.acquired_at)}`}>
      <Face name={n} size={18} />
      <span className="nx-cut">{firstName(n)} <span className="nx-q">{heldText(lock.acquired_at)}</span></span>
    </span>
  );
});

/** A folder says what inside it needs somebody. Nothing when nothing does. */
export function FolderHere({ r, left }: { r: Rollup | undefined; left?: string | null }) {
  if (left && !r?.danger && !r?.newer) return <NotSynced tip={left} />;
  if (!r) return null;
  if (left) return <span className="nx-mkt"><span data-tip={left}><Mark name="leftout" title="" /></span><FolderHere r={r} /></span>;
  if (r.danger) return <MarkText name="loose" title={`${plural(r.danger, "file")} inside edited without a check out, or on two versions`}>{r.danger === 1 ? "1 needs you" : `${r.danger} need you`}</MarkText>;
  if (r.newer) return <MarkText name="newer" title={`${plural(r.newer, "file")} inside newer in the vault`}>{r.newer} newer</MarkText>;
  return null;
}
export function FolderWith({ r, nameOf }: { r: Rollup | undefined; nameOf: (id: string) => string }) {
  if (!r || (!r.mine && r.others.size === 0)) return null;
  const names = [...r.others].map(nameOf);
  return (
    <span className="nx-mkt" data-tip={[r.mine ? "You" : null, ...names].filter(Boolean).join(", ")}>
      {r.mine > 0 && <Mark name="gold" title="You have something in here" />}
      {names.length > 0 && <FaceStack names={names} size={18} max={3} />}
      {names.length > 3 && <span className="nx-q">{names.length}</span>}
    </span>
  );
}

/** The picture of a row, at any size. Local bytes first; a sha this computer has seen otherwise. */
export const RowPicture = memo(function RowPicture({ row, mini, marks, nameOf }: { row: Row; mini?: boolean; marks?: boolean; nameOf?: (id: string) => string }) {
  if (row.kind === "folder") return <FolderTile mini={mini} />;
  if (row.kind === "local") {
    return row.why === "notStored" || row.why === "huge" ? <span className={mini ? "nx-pic nx-mini" : "nx-pic"}><KindTile name={row.name} mini={mini} /></span>
      : <PartPicture path={row.local.absolutePath} sha={row.local.sha256} name={row.name} mini={mini} dashed here={marks ? <Mark name="draft" /> : undefined} />;
  }
  const { file, st } = row;
  const h = marks ? hereMark(file, st) : null;
  const here = h ? <Mark name={h.mark} title={h.tip} /> : undefined;
  const withWho = !marks ? undefined
    : st.who === "me" ? (st.draft ? undefined : <Mark name="gold" />)
    : st.who === "other" && st.lock && nameOf ? <Face name={nameOf(st.lock.user_id)} size={20} alone /> : undefined;
  return <PartPicture path={st.local?.absolutePath ?? null} sha={st.local?.sha256 ?? file.latest?.sha256 ?? null} name={file.name} mini={mini} dashed={st.draft} here={here} withWho={withWho} />;
});
