import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSupabaseClient } from "@helios/auth";
import { notifyVaultWarning } from "./vault-warning-events";
import type { VaultId, VersionId } from "./types";

// File types that carry SolidWorks references worth parsing.
const SW_REF_EXTS = [".sldasm", ".slddrw", ".sldprt"];

function isSwFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SW_REF_EXTS.some((e) => lower.endsWith(e));
}

const baseOf = (p: string): string => p.split(/[\\/]/).pop() ?? p;

/**
 * One after another, so checking in 500 files is not 500 calls at once. Past the
 * cap nothing is lost: the server reads what is left when it is asked to catch up,
 * and a picture is cut when somebody looks.
 */
const LATER_MAX = 60;
const laterQueue: (() => Promise<void>)[] = [];
let laterBusy = false;
function later(job: () => Promise<void>): void {
  if (laterQueue.length >= LATER_MAX) return;
  laterQueue.push(job);
  if (laterBusy) return;
  laterBusy = true;
  void (async () => {
    for (let j = laterQueue.shift(); j; j = laterQueue.shift()) await j().catch(() => {});
    laterBusy = false;
  })();
}

/** The picture of a new version is cut now, so the first person to look does not wait for it. */
async function warmPicture(client: any, versionId: VersionId): Promise<void> {
  if (typeof client?.functions?.invoke !== "function" || typeof client?.from !== "function") return;
  try {
    const { data } = await client.from("versions").select("sha256").eq("id", versionId).maybeSingle();
    if (data?.sha256) await client.functions.invoke("vault-preview", { body: { sha256: data.sha256 } });
  } catch { /* it is cut when somebody looks */ }
}

/** Best effort: a server without the function has nothing to say. */
let noReader = false;
async function askServerToRead(client: any, versionId: VersionId): Promise<void> {
  if (noReader || typeof client?.functions?.invoke !== "function") return;
  try {
    const { error } = await client.functions.invoke("vault-refs", { body: { version_id: versionId } });
    const r = (error as { context?: Response } | null)?.context;
    if (r?.status === 404 && !(await r.clone().text().catch(() => "")).includes("no such version")) noReader = true;
  } catch { /* next check-in asks again */ }
}

/**
 * What is kept of a file's references. Names only: the stored paths are
 * somebody's own folders (with their user name), and the server matches by name.
 * An assembly a PART was made in the context of is not something the part
 * contains, so it is left out of what it uses (see useInContext).
 */
export function recordable(fileName: string, hints: readonly string[]): string[] {
  const part = /\.sldprt$/i.test(fileName);
  const out = new Map<string, string>();
  for (const h of hints) {
    const n = baseOf(h).trim();
    if (!n || (part && /\.sldasm$/i.test(n)) || n.toLowerCase() === fileName.toLowerCase()) continue;
    if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);
  }
  return [...out.values()];
}

/**
 * After a successful check-in, parse the file's child references (via the
 * `parse_sw_refs` Tauri command) and persist them with `pdm_record_refs`.
 * Best-effort: references are auxiliary metadata, so any failure (parse miss,
 * RPC error, non-Tauri runtime) is swallowed — it must never fail the check-in
 * the user just did. Non-SolidWorks files are skipped without a round-trip.
 */
export function useRecordRefs() {
  const client = useSupabaseClient();
  const run = useCallback(
    async (
      parentVersionId: VersionId,
      localPath: string,
      fileName: string,
      vaultId?: VaultId | null,
    ): Promise<void> => {
      if (!isSwFile(fileName)) return;
      try {
        const hints = recordable(fileName, (await invoke<string[]>("parse_sw_refs", { path: localPath })) ?? []);
        await client.rpc("pdm_record_refs", {
          p_parent_version_id: parentVersionId,
          p_child_hints: hints,
        });
        // SW PDM halts on references it can't resolve; we record them as
        // unresolved — but silently was a bug (audit 2026-06-09): the user
        // discovered broken cross-references much later. Read back what the
        // RPC left unresolved and say so, distinguishing "no such file" from
        // "two files share that name" (which a re-check-in can never fix).
        if (hints.length > 0) {
          const { data: refs } = await (client.from("refs") as any)
            .select("child_path_hint, child_file_id")
            .eq("parent_version_id", parentVersionId);
          const unresolved: { hint: string; reason: "missing" | "ambiguous" }[] = [];
          for (const r of (refs ?? []) as { child_path_hint: string; child_file_id: string | null }[]) {
            if (r.child_file_id != null) continue;
            const base = r.child_path_hint.split(/[\\/]/).pop() ?? r.child_path_hint;
            // `base` is a raw filename — escape the LIKE metacharacters `_` and
            // `%` (and the escape char `\` itself) before feeding it to ilike,
            // or a name like "frame_v2.sldprt" would treat `_` as "any single
            // char" and a name containing `%` as "any run", producing false
            // ambiguous/missing classifications. With them escaped, ilike is a
            // true case-insensitive equality match as intended.
            const baseEsc = base.replace(/([\\%_])/g, "\\$1");
            let reason: "missing" | "ambiguous" = "missing";
            if (vaultId) {
              const { count } = await (client.from("files") as any)
                .select("id", { count: "exact", head: true })
                .eq("vault_id", vaultId)
                .is("deleted_at", null)
                .ilike("name", baseEsc); // escaped → case-insensitive equality
              if ((count ?? 0) > 1) reason = "ambiguous";
            }
            unresolved.push({ hint: base, reason });
          }
          if (unresolved.length > 0) {
            const ambiguous = unresolved.filter((u) => u.reason === "ambiguous");
            notifyVaultWarning({
              title: `${fileName}: ${unresolved.length} reference${unresolved.length === 1 ? "" : "s"} unresolved`,
              detail:
                unresolved.slice(0, 5).map((u) => u.hint).join(", ") + (unresolved.length > 5 ? ` and ${unresolved.length - 5} more` : "") +
                (ambiguous.length > 0
                  ? ` — ${ambiguous.slice(0, 3).map((u) => `"${u.hint}" matches multiple vault files (rename one to disambiguate)`).join("; ")}`
                  : " — not found in this vault"),
            });
          }
        }
      } catch (e) {
        console.warn(`[vault] recording refs for ${fileName} failed (non-fatal):`, e);
      } finally {
        // The server reads the stored file as well, and last: it can tell files of one name apart. Nothing waits for it.
        later(async () => { await askServerToRead(client, parentVersionId); await warmPicture(client, parentVersionId); });
      }
    },
    [client],
  );
  return { run };
}
