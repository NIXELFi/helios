import { count, plural } from "../kit";

/** What opening a saved file did. Of a record in both, the one changed last stayed. */
export function openedText({ added, updated, kept }: { added: number; updated: number; kept: number }): string {
  if (!added && !updated && !kept) return "Nothing new in that file.";
  const did = [added > 0 && `${plural(added, "record")} added`, updated > 0 && `${added ? count(updated) : plural(updated, "record")} updated`].filter(Boolean).join(", ") || "Nothing was added";
  return `${did}.${!kept ? "" : kept === 1 ? " 1 was left as it is here, because the file's is not newer." : ` ${count(kept)} were left as they are here, because the file's are not newer.`}`;
}
