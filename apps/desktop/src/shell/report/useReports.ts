import { useCallback, useEffect, useState } from "react";
import { useHeliosAuth } from "../../auth/AuthShell";
import { REPORT_BUCKET } from "./useSubmitReport";
import type { ReportRow } from "./types";

/** Admin/owner list of submitted reports + status triage. Reads from the
 *  `support` schema via the per-call override (the client defaults to `pdm`).
 *  RLS is the real gate; non-admins simply get no rows. */
export function useReports(opts: { mine?: boolean } = {}) {
  const { client, user } = useHeliosAuth();
  /** Only the reports this person sent. RLS lets a reporter read their own rows. */
  const mineId = opts.mine ? (user?.id ?? null) : null;
  const mine = opts.mine === true;
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Null until one read succeeded: an empty list before that is unknown. */
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);

  const refetch = useCallback(async () => {
    if (!client || (mine && !mineId)) return;
    setLoading(true);
    setError(null);
    let q = (client as any).schema("support").from("reports").select("*");
    if (mineId) q = q.eq("reporter_id", mineId);
    const { data, error: err } = await q.order("created_at", { ascending: false });
    if (err) setError(err.message);
    else {
      setReports((data ?? []) as ReportRow[]);
      setLoadedAt(new Date());
    }
    setLoading(false);
  }, [client, mine, mineId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  const setStatus = useCallback(
    async (id: string, status: ReportRow["status"]): Promise<boolean> => {
      if (!client) return false;
      const { error: err } = await (client as any)
        .schema("support")
        .from("reports")
        .update({ status })
        .eq("id", id);
      if (err) {
        setError(err.message);
        return false;
      }
      setReports((rs) => rs.map((r) => (r.id === id ? { ...r, status } : r)));
      return true;
    },
    [client],
  );

  /** Status or note, proven by the row coming back. Null when saved, else the sentence. The reporter can read both. */
  const update = useCallback(
    async (id: string, patch: { status?: ReportRow["status"]; admin_note?: string | null }): Promise<string | null> => {
      if (!client) return "Not signed in.";
      const { data, error: err } = await (client as any).schema("support").from("reports").update(patch).eq("id", id).select("id");
      if (err) return String(err.message);
      // RLS refuses by touching nothing.
      if (!data || data.length === 0) return "The server did not accept it. Your role may not change reports.";
      setReports((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
      return null;
    },
    [client],
  );

  const remove = useCallback(
    async (id: string, screenshotPath: string | null): Promise<boolean> => {
      if (!client) return false;
      // Remove the screenshot object first so a deleted row never orphans its
      // attachment. Best-effort: a failed object delete must not block the row
      // delete (a stray object is harmless and purgeable later).
      if (screenshotPath) {
        try {
          await (client as any).storage.from(REPORT_BUCKET).remove([screenshotPath]);
        } catch {
          /* non-fatal */
        }
      }
      const { error: err } = await (client as any)
        .schema("support")
        .from("reports")
        .delete()
        .eq("id", id);
      if (err) {
        setError(err.message);
        return false;
      }
      setReports((rs) => rs.filter((r) => r.id !== id));
      return true;
    },
    [client],
  );

  return { reports, loading, error, loadedAt, refetch, setStatus, update, remove };
}
