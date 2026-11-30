import { useEffect, useState } from "react";
import { useSupabaseClient } from "@helios/auth";

/** One file somebody has checked out, in any vault the caller can read. */
export interface HeldFile {
  fileId: string;
  name: string;
  since: string;
}

/** Their newest check-in. */
export interface LastCheckIn {
  fileId: string;
  name: string;
  version: number;
  sha256: string;
  comment: string | null;
  at: string;
}

export interface PersonWork {
  /** Null: the server has not said. Not "nothing". */
  held: HeldFile[] | null;
  heldError: string | null;
  last: LastCheckIn | null;
  loading: boolean;
  refetch: () => void;
}

/**
 * What a person has out and what they last checked in. Used before an account
 * is deleted (its check outs are dropped at once) and beside their roles.
 */
export function usePersonWork(userId: string | null): PersonWork {
  const client = useSupabaseClient();
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ id: string | null; held: HeldFile[] | null; heldError: string | null; last: LastCheckIn | null; loading: boolean }>({ id: null, held: null, heldError: null, last: null, loading: false });

  useEffect(() => {
    if (!userId) return;
    let on = true;
    setState((s) => (s.id === userId ? { ...s, loading: true } : { id: userId, held: null, heldError: null, last: null, loading: true }));
    // Arrowing through a list asks only for where it stops.
    const t = setTimeout(() => void (async () => {
      try {
        const [locks, versions] = await Promise.all([
          client.from("locks").select("file_id,acquired_at").eq("user_id", userId).is("released_at", null).order("acquired_at", { ascending: true }),
          client.from("versions").select("file_id,version_num,sha256,comment,created_at").eq("author_id", userId).order("created_at", { ascending: false }).limit(1),
        ]);
        const lockRows = (locks.data ?? []) as { file_id: string; acquired_at: string }[];
        const v = ((versions.data ?? []) as { file_id: string; version_num: number; sha256: string; comment: string | null; created_at: string }[])[0];
        const ids = [...new Set([...lockRows.map((l) => l.file_id), ...(v ? [v.file_id] : [])])];
        const names = new Map<string, string>();
        let nameError: string | null = null;
        // In pieces: a long list of ids does not fit one address.
        for (let i = 0; i < ids.length; i += 100) {
          const r = await client.from("files").select("id,name,deleted_at").in("id", ids.slice(i, i + 100));
          if (r.error) nameError = r.error.message;
          for (const f of (r.data ?? []) as { id: string; name: string; deleted_at: string | null }[]) names.set(f.id, f.name);
        }
        if (!on) return;
        const err = locks.error?.message ?? nameError;
        setState({
          id: userId,
          held: locks.error ? null : lockRows.map((l) => ({ fileId: l.file_id, name: names.get(l.file_id) ?? "A file you cannot see", since: l.acquired_at })),
          heldError: err,
          last: v && names.has(v.file_id) ? { fileId: v.file_id, name: names.get(v.file_id)!, version: v.version_num, sha256: v.sha256, comment: v.comment, at: v.created_at } : null,
          loading: false,
        });
      } catch (e) {
        if (on) setState((s) => ({ ...s, heldError: e instanceof Error ? e.message : String(e), loading: false }));
      }
    })(), 120);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [client, userId, tick]);

  const mine = state.id === userId;
  return {
    held: mine ? state.held : null,
    heldError: mine ? state.heldError : null,
    last: mine ? state.last : null,
    loading: mine ? state.loading : userId !== null,
    refetch: () => setTick((t) => t + 1),
  };
}
