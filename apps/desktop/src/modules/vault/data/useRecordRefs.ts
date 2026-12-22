import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSupabaseClient } from "@helios/auth";
import { carAtCheckIn } from "../../../lib/car-pictures";
import { notifyRefsWritten } from "./refs-events";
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

/** Best effort: a server without the function has nothing to say. True: it answered. */
let noReader = false;
async function askServerToRead(client: any, versionId: VersionId): Promise<boolean> {
  if (noReader || typeof client?.functions?.invoke !== "function") return false;
  try {
    const { error } = await client.functions.invoke("vault-refs", { body: { version_id: versionId } });
    const r = (error as { context?: Response } | null)?.context;
    if (r?.status === 404 && !(await r.clone().text().catch(() => "")).includes("no such version")) noReader = true;
    return !error;
  } catch { return false; /* next check-in asks again */ }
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

/** `parse_sw_ref_counts`. Null: not known. */
interface RefCounts { refs: { path: string; quantity: number | null }[]; virtualParts: number | null }

/** The same names with how many of each, and that the counts were looked for (pdm_record_refs_v2). */
export function recordableCounts(fileName: string, c: RefCounts): object[] {
  const n = new Map<string, number | null>();
  for (const r of c.refs) {
    const k = baseOf(r.path).trim().toLowerCase();
    if (!n.has(k)) n.set(k, r.quantity);
  }
  return [
    ...recordable(fileName, c.refs.map((r) => r.path)).map((name) => ({ name, quantity: n.get(name.toLowerCase()) ?? null })),
    { counted: true, virtual_parts: c.virtualParts },
  ];
}

/**
 * After a successful check-in, parse the file's child references (via the
 * `parse_sw_ref_counts` Tauri command) and persist them with `pdm_record_refs_v2`,
 * or, on a server without it, by name only with `pdm_record_refs`.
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
      _vaultId?: VaultId | null,
    ): Promise<void> => {
      if (!isSwFile(fileName)) return;
      const holdsParts = /\.sldasm$/i.test(fileName);
      try {
        const read = await invoke<RefCounts>("parse_sw_ref_counts", { path: localPath });
        let { error } = await client.rpc("pdm_record_refs_v2", {
          p_parent_version_id: parentVersionId,
          p_children: recordableCounts(fileName, read),
        });
        if (error?.code === "PGRST202") {
          ({ error } = await client.rpc("pdm_record_refs", {
            p_parent_version_id: parentVersionId,
            p_child_hints: recordable(fileName, read.refs.map((r) => r.path)),
          }));
        }
        if (!error && holdsParts) notifyRefsWritten();
        // What stays unresolved is not announced: nearly every assembly has hardware
        // from outside the vault, and the server sorts same-named files by folder right
        // after this. It stands in the file's references.
      } catch (e) {
        console.warn(`[vault] recording refs for ${fileName} failed (non-fatal):`, e);
      } finally {
        // The server reads the stored file as well, and last: it can tell files of one name apart. Nothing waits for it.
        later(async () => { if (await askServerToRead(client, parentVersionId) && holdsParts) notifyRefsWritten(); await warmPicture(client, parentVersionId); await carAtCheckIn(client, parentVersionId, localPath, fileName); });
      }
    },
    [client],
  );
  return { run };
}
