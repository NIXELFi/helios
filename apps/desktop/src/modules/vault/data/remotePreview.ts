import { useEffect } from "react";
import type { useSupabaseClient } from "@helios/auth";
import { setRemotePreview, type RemotePicture, type RemotePreview } from "./usePartPreview";

type SupabaseClient = NonNullable<ReturnType<typeof useSupabaseClient>>;
interface Answer { sha256?: string; status?: string; png?: string; drawing?: boolean; why?: string; pictures?: Answer[] }

function pictureOf(a: Answer | null | undefined): RemotePicture | null {
  if (a?.status === "ready" && typeof a.png === "string") return { png: a.png, drawing: !!a.drawing };
  // Too large for one call today, or an archived vault, is not "there is none": that one is kept for good.
  if (a?.status === "none" && a.why !== "too large" && a.why !== "its vault is archived") return { png: null, drawing: false };
  return null;
}

/** The edge function vault-preview, or null once it is known not to be there. */
export function remotePreviewOf(client: SupabaseClient): RemotePreview {
  let gone = false;
  /** The first version of the function knows one at a time. */
  let single = false;
  const call = async (body: unknown): Promise<{ data: Answer | null; status: number }> => {
    const { data, error } = await client.functions.invoke<Answer>("vault-preview", { body: body as Record<string, unknown> });
    if (!error) return { data: data ?? null, status: 200 };
    const r = (error as { context?: Response }).context;
    // Our own 404 is JSON about one version; the platform's is about the function.
    if (r?.status === 404 && !(await r.clone().text().catch(() => "")).includes("no such version")) gone = true;
    return { data: null, status: r?.status ?? 0 };
  };
  return {
    async kept(shas) {
      if (gone || single) return null;
      const { data, status } = await call({ sha256: shas });
      if (status === 400) single = true;
      if (!data?.pictures) return null;
      const out = new Map<string, RemotePicture>();
      for (const a of data.pictures) {
        const p = pictureOf(a);
        if (p && a.sha256) out.set(a.sha256, p);
      }
      return out;
    },
    async cut(sha) {
      return gone ? null : pictureOf((await call({ sha256: sha })).data);
    },
  };
}

/** Versions that were never on this computer get their picture from the server. */
export function useRemotePreviews(client: SupabaseClient | null, signedIn: boolean): void {
  useEffect(() => {
    if (!client || !signedIn) return;
    setRemotePreview(remotePreviewOf(client));
    return () => setRemotePreview(null);
  }, [client, signedIn]);
}
