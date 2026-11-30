import { getBreadcrumbs, getLastError } from "../../lib/breadcrumbs";
import type { ReportDiagnostics, ReportKind } from "./types";

/** The rules of the report form, shared by both interfaces. */
export const SEVERITIES: Record<ReportKind, string[]> = {
  bug: ["blocker", "annoying", "minor"],
  feature: ["important", "nice-to-have"],
};
export const DEFAULT_SEVERITY: Record<ReportKind, string> = { bug: "annoying", feature: "important" };

// Screenshot caps - mirrored server-side on the report-attachments bucket
// (20260721000500_report_bucket_limits.sql), so keep the two in sync.
export const MAX_SHOT_BYTES = 10 * 1024 * 1024; // 10 MB
export const SHOT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/** Why this picture cannot be sent, or null. */
export function shotProblem(f: Blob): "type" | "size" | null {
  if (!SHOT_TYPES.includes(f.type)) return "type";
  return f.size > MAX_SHOT_BYTES ? "size" : null;
}

export function currentOs(): string {
  try {
    return (navigator.platform || navigator.userAgent || "unknown").slice(0, 80);
  } catch {
    return "unknown";
  }
}

/** Taken ONCE when the form opens, so what the person reads is exactly what is sent. */
export function snapshotDiagnostics(module: string, appVersion: string): ReportDiagnostics {
  return { module, app_version: appVersion, os: currentOs(), breadcrumbs: getBreadcrumbs(), last_error: getLastError() };
}
