import type { WhereUsedRow } from "./useReferences";

export interface WhereUsedWarning {
  shouldWarn: true;
  /** Human-readable impact message listing the dependent assemblies. */
  message: string;
}

/** A fastener is used everywhere. */
const MAX_NAMES = 5;

/**
 * Pure decision helper: given the list of parent assemblies that reference a
 * file, returns a warning descriptor (shouldWarn + message) when the list is
 * non-empty, or null when there are no dependents (no warning needed).
 *
 * Keeps this logic unit-testable without a Supabase client or React renderer.
 */
export function whereUsedWarning(parents: WhereUsedRow[]): WhereUsedWarning | null {
  // A drawing shows the part: nothing is built from it.
  const used = parents.filter((p) => !/\.slddrw$/i.test(p.parentName));
  if (used.length === 0) return null;
  const n = used.length;
  const noun = n === 1 ? "assembly" : "assemblies";
  const names = used.slice(0, MAX_NAMES).map((p) => p.parentName).join(", ") + (n > MAX_NAMES ? ` and ${n - MAX_NAMES} more` : "");
  return {
    shouldWarn: true,
    message: `This file is used by ${n} ${noun}: ${names}. Changing or removing it may affect them.`,
  };
}
