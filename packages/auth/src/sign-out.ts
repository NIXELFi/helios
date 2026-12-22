import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Sign out on this computer, whether or not the server can be told.
 *
 * auth-js (2.105) asks the server first and, when it cannot be reached, answers
 * with an error and keeps the session, whatever the scope: offline, "Sign out"
 * left the person signed in. Its own way to forget a session is then called; it
 * also tells everybody who listens (SIGNED_OUT), so the screens clear.
 */
export async function signOutHere(client: Pick<SupabaseClient, "auth">): Promise<void> {
  try {
    const { error } = await client.auth.signOut();
    if (!error) return;
  } catch {
    // The same as an answer with an error.
  }
  const auth = client.auth as unknown as { _removeSession?: () => Promise<void>; storageKey?: string };
  try {
    if (typeof auth._removeSession === "function") return void (await auth._removeSession());
  } catch {
    // Its storage at least, below.
  }
  if (typeof auth.storageKey !== "string" || typeof localStorage === "undefined") return;
  for (const end of ["", "-code-verifier", "-user"]) localStorage.removeItem(auth.storageKey + end);
}
