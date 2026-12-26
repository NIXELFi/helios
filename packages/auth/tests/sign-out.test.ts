import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSupabaseClient, signOutHere } from "../src";

// The real auth client: what matters is what it does when the server is not there.
const KEY = "sb-example-auth-token";
const token = (exp: number) => ["h", btoa(JSON.stringify({ sub: "u1", exp })).replace(/=+$/, ""), "s"].join(".");
const asked: string[] = [];
let answer: () => Promise<Response>;
beforeEach(() => {
  asked.length = 0;
  answer = () => Promise.reject(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", (url: unknown) => { asked.push(String(url)); return answer(); });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  localStorage.setItem(KEY, JSON.stringify({ access_token: token(exp), refresh_token: "r", expires_at: exp, expires_in: 3600, token_type: "bearer", user: { id: "u1" } }));
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

const signedIn = async () => {
  const c = createSupabaseClient({ url: "https://example.supabase.co", anonKey: "k" });
  const events: string[] = [];
  c.auth.onAuthStateChange((e) => { events.push(e); });
  expect((await c.auth.getSession()).data.session?.user.id).toBe("u1");
  return { c, events };
};

it("signs out on this computer when the server cannot be reached", async () => {
  const { c, events } = await signedIn();
  // What it is for: the library's own way keeps the session. When this fails, the helper may go.
  expect((await c.auth.signOut({ scope: "local" })).error).toBeTruthy();
  expect(localStorage.getItem(KEY)).not.toBeNull();
  await signOutHere(c);
  expect(asked.some((u) => u.includes("/logout"))).toBe(true);
  expect(localStorage.getItem(KEY)).toBeNull();
  expect((await c.auth.getSession()).data.session).toBeNull();
  expect(events).toContain("SIGNED_OUT");
});
it("is the ordinary sign out when it can, and says it once", async () => {
  answer = async () => new Response(null, { status: 204 });
  const { c, events } = await signedIn();
  await signOutHere(c);
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(events.filter((e) => e === "SIGNED_OUT")).toHaveLength(1);
});
it("a client that has no way to forget it loses what it stored", async () => {
  const { c } = await signedIn();
  (c.auth as unknown as { _removeSession: unknown })._removeSession = undefined;
  c.auth.signOut = () => Promise.reject(new Error("locked"));
  await signOutHere(c);
  expect(localStorage.getItem(KEY)).toBeNull();
});
