// Vault file search over the already loaded catalog: names, property values and
// `prop:key=value` tokens. Shared by the classic search box and the new look.

import { matchesProperties, parseSearchQuery, propertyTextMatch } from "./propertySearch";
import type { VaultFile } from "../data/types";
import type { VaultPropertiesMap } from "../data/useVaultProperties";

/** Case-insensitive subsequence match ("frm" hits "frame.sldprt"); contiguous
 *  substring matches rank first, then shorter names. Cheap enough to run on
 *  every keystroke over the in-memory vault list. Lower is better. */
export function nameScore(name: string, q: string): number | null {
  const n = name.toLowerCase();
  const idx = n.indexOf(q);
  if (idx >= 0) return idx * 1000 + n.length; // substring: earlier + shorter wins
  // Subsequence fallback.
  let i = 0;
  for (const ch of n) {
    if (ch === q[i]) i++;
    if (i === q.length) return 1_000_000 + n.length;
  }
  return null;
}

export interface FileHit {
  file: VaultFile;
  /** Lower is better. */
  score: number;
}

/**
 * `propertiesMap` null (still loading) means filename matching only: no errors.
 * `alsoText` adds more words to match when the name does not (the next look
 * passes the last note and the folder path).
 */
export function searchFiles(
  raw: string,
  files: readonly VaultFile[],
  propertiesMap: VaultPropertiesMap | null,
  alsoText?: (f: VaultFile) => string,
): FileHit[] {
  const rawQ = raw.trim();
  if (rawQ.length === 0) return [];
  const parsed = parseSearchQuery(rawQ);
  const hasPropFilters = parsed.propFilters.length > 0;

  // The "filename text" part — use the free-text portion for scoring if
  // there are prop tokens; use the whole raw query otherwise (preserves
  // existing behaviour when no prop: tokens are present). Lowercase either way:
  // the score lowercases the filename but NOT the needle, so without this the
  // free text left after stripping prop: tokens (parseSearchQuery keeps plain
  // words verbatim) would make filename matching case-SENSITIVE — typing
  // "Frame prop:Material=7075" wouldn't match "frame.sldprt".
  const scoreText = (hasPropFilters ? parsed.text : rawQ).toLowerCase();

  const out: FileHit[] = [];
  for (const f of files) {
    const fileProps = propertiesMap?.get(f.id) ?? null;

    // 1. Filename score, or a fixed score when free text is empty because the
    //    whole query was prop: tokens.
    const filenameScore = scoreText.length > 0 ? nameScore(f.name, scoreText) : null;

    // 2. Property text match — does any property value contain the free text?
    const propValueHit =
      propertiesMap !== null && parsed.text.length > 0
        ? propertyTextMatch(fileProps, parsed.text)
        : false;

    // 3. Prop filter check — ALL prop: tokens must match (AND). Vacuously true
    //    when there are none.
    if (hasPropFilters && !matchesProperties(fileProps, parsed.propFilters)) continue;

    const textHit = !propValueHit && filenameScore === null && alsoText && scoreText.length > 0
      ? alsoText(f).toLowerCase().includes(scoreText)
      : false;

    const anyTextMatch = filenameScore !== null || propValueHit || textHit;
    // When there are ONLY prop: tokens and no free text, every file that
    // passes the prop filters is a hit.
    if (!anyTextMatch && (!hasPropFilters || parsed.text.length > 0)) continue;

    // Prefer filename hits, then property-value hits, then other words, then
    // prop-filter only (no free text).
    const score =
      filenameScore !== null ? filenameScore
        : propValueHit ? 2_000_000 + f.name.length
        : textHit ? 2_500_000 + f.name.length
        : 3_000_000 + f.name.length;
    out.push({ file: f, score });
  }
  out.sort((a, b) => a.score - b.score || a.file.name.localeCompare(b.file.name));
  return out;
}
