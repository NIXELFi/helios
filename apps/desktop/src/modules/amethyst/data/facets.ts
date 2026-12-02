import type { KbNote } from "../types";

export type FacetKey = "car" | "subteam" | "type";
export const FACETS: { key: FacetKey; label: string }[] = [
  { key: "car", label: "Car" },
  { key: "subteam", label: "Subteam" },
  { key: "type", label: "Type" },
];

export function facetValue(n: KbNote, key: FacetKey): string | null {
  const v = n.frontmatter[key];
  return typeof v === "string" ? v : null;
}

export const CAT_ORDER = ["Design notes", "Reference", "Meetings", "Overview", "Other"];
export function categoryOf(n: KbNote): string {
  const t = typeof n.frontmatter.type === "string" ? n.frontmatter.type : "";
  if (t === "meeting" || n.dir.startsWith("Meetings")) return "Meetings";
  if (t === "register" || t === "reference") return "Reference";
  if (t === "moc" || t === "index" || t === "home") return "Overview";
  if (typeof n.frontmatter.subteam === "string") return "Design notes";
  return "Other";
}

export function facetOptions(notes: readonly KbNote[]): Record<FacetKey, string[]> {
  const opt: Record<FacetKey, string[]> = { car: [], subteam: [], type: [] };
  for (const { key } of FACETS) {
    const s = new Set<string>();
    for (const n of notes) {
      const v = facetValue(n, key);
      if (v) s.add(v);
    }
    opt[key] = [...s].sort();
  }
  return opt;
}

/** Notes worth a door of their own, when the folder has them. */
export function quickNotes(notes: readonly KbNote[]): { label: string; note: KbNote }[] {
  const pick = (frag: string) =>
    notes.find((n) => n.id.toLowerCase() === frag.toLowerCase()) ??
    notes.find((n) => n.basename.toLowerCase() === frag.split("/").pop()!.toLowerCase());
  return [
    { label: "Home", note: pick("Home") },
    { label: "Competition Results", note: pick("Reference/Competition Results") },
    { label: "Decisions Log", note: pick("Reference/Decisions Log") },
    { label: "Lessons Learned", note: pick("Reference/Lessons Learned") },
    { label: "Glossary", note: pick("Reference/Glossary") },
  ].filter((q): q is { label: string; note: KbNote } => !!q.note);
}

export const figureCount = (n: KbNote): number => n.body.match(/!\[\[/g)?.length ?? 0;
