import type { PreflightReport } from "../publish/preflight";

/** Manifest drift: the bundle is not what was submitted, and installs would fail for everyone. Never overridable. */
export const isDrifted = (report: PreflightReport | null | undefined): boolean => report?.errors.some((e) => e.code === "manifest-drift") ?? false;

/**
 * Why this version cannot be approved now, or null. Approval ships code to
 * members, so it waits for the reviewer's own scan of the uploaded bytes; over
 * blocking findings it needs a written reason (scanners are wrong sometimes).
 */
export function approveBlocked(report: PreflightReport | null | undefined, notes: string): string | null {
  if (!report) return "Scan the uploaded bundle first";
  if (isDrifted(report)) return "The uploaded bundle does not match what was submitted, so it cannot be approved: reject it";
  if (!report.ok && notes.trim().length === 0) return "The scan has blocking findings: write a note saying why you are approving anyway";
  return null;
}
