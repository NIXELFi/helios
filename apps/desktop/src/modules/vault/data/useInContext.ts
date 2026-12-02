import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSupabaseClient } from "@helios/auth";
import type { FileId, VersionId } from "./types";

/**
 * The assemblies a part names because it was modelled inside them. SolidWorks may
 * open them with the part, and marks them changed when it changes one.
 *
 * From the server when it has read the version (nothing needs to be here), else
 * from the copy on this computer. A name can be old: the part may have left that
 * assembly since, which only the assembly itself knows.
 */
export interface ContextRef { name: string; fileId: FileId | null }

type Client = NonNullable<ReturnType<typeof useSupabaseClient>>;
const known = new Map<string, string[]>();
const MAX = 400;
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** From the copy on this computer. */
export async function inContextOf(path: string, sha: string | null): Promise<string[]> {
  const key = sha?.toLowerCase() ?? null;
  const hit = key ? known.get(key) : undefined;
  if (hit) return hit;
  const refs = await invoke<string[]>("parse_sw_refs", { path });
  const out = [...new Map((refs ?? []).map(base).filter((n) => /\.sldasm$/i.test(n)).map((n) => [n.toLowerCase(), n])).values()];
  if (key) {
    if (known.size >= MAX) known.delete(known.keys().next().value!);
    known.set(key, out);
  }
  return out;
}

/** Null: the server has not read this version, or cannot say (an older one has no such table). */
export async function serverContext(client: Client, versionId: VersionId): Promise<ContextRef[] | null> {
  const c = client as any;
  const { data: read, error: e1 } = await c.from("ref_reads").select("status").eq("version_id", versionId).maybeSingle();
  if (e1 || read?.status !== "ok") return null;
  const { data, error } = await c.from("context_refs").select("assembly_name,assembly_file_id").eq("part_version_id", versionId);
  if (error) return null;
  return ((data ?? []) as { assembly_name: string; assembly_file_id: string | null }[]).map((r) => ({ name: r.assembly_name, fileId: r.assembly_file_id }));
}

/** What a part names now: the copy here when it was changed here, else what the vault has. */
export async function contextOf(client: Client | null, o: { versionId: VersionId | null; path: string | null; sha: string | null; changed: boolean }): Promise<ContextRef[]> {
  const local = async () => (o.path ? (await inContextOf(o.path, o.sha)).map((name) => ({ name, fileId: null })) : []);
  if (o.changed) return local();
  return ((client && o.versionId ? await serverContext(client, o.versionId).catch(() => null) : null) ?? (await local()));
}

/** Null while it is read or when it cannot be. Only for parts. */
export function useInContext(name: string, o: { versionId: VersionId | null; path: string | null; sha: string | null; changed: boolean }): ContextRef[] | null {
  const client = useSupabaseClient();
  const on = /\.sldprt$/i.test(name) && !!(o.path || o.versionId);
  const id = on ? `${o.versionId}|${o.path}|${o.sha}|${o.changed}` : "";
  const [got, setGot] = useState<{ id: string; refs: ContextRef[] | null }>({ id: "", refs: null });
  useEffect(() => {
    if (!on) return;
    let live = true;
    contextOf(client, o).then((refs) => live && setGot({ id, refs }), () => live && setGot({ id, refs: null }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, id, client]);
  return got.id === id ? got.refs : null;
}
