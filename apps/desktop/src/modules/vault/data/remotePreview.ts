import { useEffect } from "react";
import type { useSupabaseClient } from "@helios/auth";
import { setRemotePreview, type RemotePreview } from "./usePartPreview";

type SupabaseClient = NonNullable<ReturnType<typeof useSupabaseClient>>;
interface Answer { status?: string; png?: string; drawing?: boolean; why?: string }

/** The edge function vault-preview, or null once it is known not to be there. */
export function remotePreviewOf(client: SupabaseClient): RemotePreview {
  let gone = false;
  return async (sha) => {
    if (gone) return null;
    const { data, error } = await client.functions.invoke<Answer>("vault-preview", { body: { sha256: sha } });
    if (error) {
      const r = (error as { context?: Response }).context;
      // Our own 404 is JSON about one version; the platform's is about the function.
      if (r?.status === 404 && !(await r.clone().text().catch(() => "")).includes("no such version")) gone = true;
      return null;
    }
    if (data?.status === "ready" && typeof data.png === "string") return { png: data.png, drawing: !!data.drawing };
    // Too large for one call today is not "there is none".
    if (data?.status === "none" && data.why !== "too large") return { png: null, drawing: false };
    return null;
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
