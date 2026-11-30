import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { SupabaseClient } from "@helios/auth";
import { validateConnectionFields, type SupabaseConnection } from "./connection";
import { EMAIL_RE, signupErrorMessage, validateSignupEmail } from "./signupEmail";

/**
 * What the sign-in forms do, without how they look. Both interfaces use these:
 * the rules, the order of the checks and the server calls live here once.
 */

/** The Supabase project's `minimum_password_length`. The server enforces it too. */
export const MIN_PASSWORD_LEN = 12;

/** Which field a message belongs to; `form` is the whole form. */
export type AuthField = "url" | "key" | "email" | "password" | "name" | "subteam" | "code" | "confirm" | "form";
export interface AuthError {
  field: AuthField;
  text: string;
}
const fail = (field: AuthField, text: string): AuthError => ({ field, text });
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The host of the saved server. A malformed stored URL must not crash the form. */
export function connectionHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/* ---------- connect ---------- */

export function useConnectionForm(initial: SupabaseConnection | null, onConnect: (c: SupabaseConnection) => void) {
  const [url, setUrl] = useState(initial?.url ?? "");
  const [anonKey, setAnonKey] = useState(initial?.anonKey ?? "");
  const [error, setError] = useState<AuthError | null>(null);
  function submit(e?: FormEvent) {
    e?.preventDefault();
    const check = validateConnectionFields(url, anonKey);
    if (!check.ok) {
      setError(fail(/key/i.test(check.reason) ? "key" : "url", check.reason));
      return;
    }
    setError(null);
    onConnect({ url: url.trim(), anonKey: anonKey.trim() });
  }
  return { url, setUrl, anonKey, setAnonKey, error, submit };
}

/* ---------- what sign-up can choose from ---------- */

/** Subteams and allowed email domains, read before anyone is signed in. */
export function useSignupOptions(client: SupabaseClient, on: boolean) {
  const [subteams, setSubteams] = useState<{ name: string }[]>([]);
  // Track the subteam-picker load separately from the form-level error so a
  // failed fetch surfaces a distinct inline message instead of silently
  // leaving an empty picker that dead-ends sign-up.
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // True once a load finished without error, so an empty list gets its own
  // message instead of a picker with nothing but the placeholder.
  const [loaded, setLoaded] = useState(false);
  // Sign-up domain allowlist (null = not loaded to the server gate alone decides).
  const [domains, setDomains] = useState<string[] | null>(null);
  const [tries, setTries] = useState(0);

  // Load the managed subteam list for the sign-up picker. Sign-up happens before
  // auth, so we read through the anon-callable list_signup_subteams() RPC, which
  // returns the de-duplicated UNION of both subteam sources (pdm.subteams for
  // identity/officer roles + pm.subteams for PM engineering subsystems). This
  // way a subteam added in EITHER admin surface shows up here.
  useEffect(() => {
    if (!on) return;
    let live = true;
    setLoading(true);
    setError(null);
    setLoaded(false);
    (async () => {
      try {
        // The client defaults to the `pdm` schema, but list_signup_subteams()
        // lives in `public` (anon-callable), so target it explicitly - otherwise
        // PostgREST looks for pdm.list_signup_subteams() and 404s the picker.
        const { data, error: err } = await (client.schema("public").rpc("list_signup_subteams") as any);
        if (!live) return;
        if (err) {
          // Don't swallow: an empty picker silently dead-ends sign-up. Surface
          // it so the user knows the list failed to load (and can retry).
          setError(err.message ?? "Couldn't load subteams.");
          return;
        }
        setSubteams(Array.isArray(data) ? (data as { name: string }[]) : []);
        setLoaded(true);
      } catch (e) {
        if (live) setError(words(e));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [on, client, tries]);

  // Load the sign-up domain allowlist so a non-allowed address is rejected
  // inline. Best-effort: on failure we skip the client check and fall back to
  // mapping the server's rejection in signupErrorMessage().
  useEffect(() => {
    if (!on) return;
    let live = true;
    (async () => {
      try {
        const { data, error: err } = await (client.schema("public").rpc("list_signup_domains") as any);
        if (!live || err) return;
        const rows = Array.isArray(data) ? (data as { domain?: unknown }[]) : [];
        setDomains(rows.flatMap((r) => (typeof r?.domain === "string" ? [r.domain] : [])));
      } catch {
        // Older backend without the RPC - leave the check to the server.
      }
    })();
    return () => { live = false; };
  }, [on, client]);

  return { subteams, loading, error, loaded, domains, retry: () => setTries((n) => n + 1) };
}

/* ---------- sign in, sign up ---------- */

/** One form for both, so flipping between them keeps what was typed. */
export function useCredentialsForm(p: { mode: "signin" | "signup"; client: SupabaseClient; onDone: () => void; initialEmail?: string }) {
  const { mode, client, onDone } = p;
  const [email, setEmail] = useState(p.initialEmail ?? "");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [subteam, setSubteam] = useState("");
  const options = useSignupOptions(client, mode === "signup");
  const [error, setError] = useState<AuthError | null>(null);
  /** The account exists, and the server wants the email confirmed first. */
  const [created, setCreated] = useState(false);
  const [busy, setBusy] = useState(false);

  // Reset error/info chrome when the user flips between sign-in / sign-up.
  useEffect(() => {
    setError(null);
    setCreated(false);
  }, [mode]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    // Guard against re-entry (Enter pressed again while in flight) - the
    // disabled button doesn't block a second keyboard submit.
    if (busy) return;
    setError(null);
    setCreated(false);
    if (mode === "signin") {
      // Catch an obviously-malformed email inline rather than round-tripping a
      // generic "invalid credentials" from the server.
      if (!EMAIL_RE.test(email.trim())) {
        setError(fail("email", "Enter a valid email address."));
        return;
      }
      setBusy(true);
      try {
        const { error: err } = await client.auth.signInWithPassword({ email, password });
        if (err) {
          setError(fail("form", err.message));
          return;
        }
        // On success the AuthShell picks up SIGNED_IN via onAuthStateChange.
        onDone();
      } catch (x) {
        setError(fail("form", words(x)));
      } finally {
        setBusy(false);
      }
      return;
    }
    // Sign-up. Validate the email format / domain first (H-1 hardening) so a
    // malformed or disallowed address is rejected inline before any round-trip.
    const emailErr = validateSignupEmail(email, options.domains);
    if (emailErr) {
      setError(fail("email", emailErr));
      return;
    }
    // Display name + subteam are mandatory and land in user_metadata
    // (display_name drives the sidebar pill; subteam shows in the admin panel).
    if (!displayName.trim()) {
      setError(fail("name", "Display name is required."));
      return;
    }
    if (!subteam) {
      setError(fail("subteam", "Select your subteam."));
      return;
    }
    // Client-side length pre-check so the user gets the same friendly
    // inline message as the reset form instead of a server round-trip error.
    if (password.length < MIN_PASSWORD_LEN) {
      setError(fail("password", `Password must be at least ${MIN_PASSWORD_LEN} characters.`));
      return;
    }
    setBusy(true);
    try {
      const { error: err, data } = await client.auth.signUp({
        email,
        password,
        options: { data: { display_name: displayName.trim(), subteam } },
      });
      if (err) {
        setError(fail("form", signupErrorMessage(err, options.domains)));
        return;
      }
      // If the project requires email confirmation, Supabase returns a
      // user but no session. Surface that so the user knows to check
      // their inbox before they can sign in.
      if (data.session) onDone();
      else setCreated(true);
    } catch (x) {
      setError(fail("form", words(x)));
    } finally {
      setBusy(false);
    }
  }

  return { email, setEmail, password, setPassword, displayName, setDisplayName, subteam, setSubteam, options, error, setError, created, busy, submit };
}

/* ---------- forgotten password ---------- */

export function useForgotForm(client: SupabaseClient, initialEmail: string, onSent: (email: string) => void) {
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<AuthError | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    // Guard against re-entry (Enter pressed again while in flight).
    if (busy) return;
    setError(null);
    if (!email.trim()) {
      setError(fail("email", "Enter your email."));
      return;
    }
    setBusy(true);
    try {
      // Sends the recovery email. With the recovery template configured to
      // include {{ .Token }}, the email carries a code the user types on the
      // next step - no web redirect, which is what makes this work in a
      // desktop app. We deliberately DON'T branch on the result error to
      // avoid leaking whether an address is registered: we always advance to
      // the code step. (verifyOtp on the next step rejects bogus codes.)
      await client.auth.resetPasswordForEmail(email.trim());
    } catch (x) {
      // Even a transport-level throw shouldn't reveal account existence; log
      // for diagnosis but still advance so the UX is identical either way.
      console.error("resetPasswordForEmail failed", x);
    } finally {
      setBusy(false);
    }
    onSent(email.trim());
  }
  return { email, setEmail, error, busy, submit };
}

export function useResetForm(p: { client: SupabaseClient; email: string; onResend: () => Promise<unknown>; onDone: () => void }) {
  const { client, email, onResend, onDone } = p;
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<AuthError | null>(null);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    // Guard against re-entry (Enter pressed again while in flight).
    if (busy) return;
    setError(null);
    setResent(false);
    // Accept 4-10 digits rather than hard-coding 6, so the flow survives a
    // project whose mailer_otp_length differs from ours. verifyOtp rejects
    // wrong codes anyway; this guard just catches obvious fat-fingers.
    if (!/^\d{4,10}$/.test(code.trim())) {
      setError(fail("code", "Enter the numeric code from your email."));
      return;
    }
    if (password.length < MIN_PASSWORD_LEN) {
      setError(fail("password", `Password must be at least ${MIN_PASSWORD_LEN} characters.`));
      return;
    }
    if (password !== confirm) {
      setError(fail("confirm", "Passwords don't match."));
      return;
    }
    setBusy(true);
    try {
      // Verify the recovery OTP to this returns a session (signs the user in).
      const { error: vErr } = await client.auth.verifyOtp({ email, token: code.trim(), type: "recovery" });
      if (vErr) {
        setError(fail("code", vErr.message));
        return;
      }
      // Now authorized - set the new password on the freshly-recovered session.
      const { error: uErr } = await client.auth.updateUser({ password });
      if (uErr) {
        setError(fail("password", uErr.message));
        return;
      }
      // User is now signed in with the new password.
      onDone();
    } catch (x) {
      setError(fail("form", words(x)));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (busy) return;
    setError(null);
    setResent(false);
    setBusy(true);
    try {
      await onResend();
      setResent(true);
    } catch (x) {
      setError(fail("form", words(x)));
    } finally {
      setBusy(false);
    }
  }

  return { code, setCode, password, setPassword, confirm, setConfirm, error, resent, busy, submit, resend };
}

/* ---------- a new password while signed in ---------- */

/** Supabase authorizes off the current session; it does not ask for the old password. */
export function useChangePasswordForm(client: SupabaseClient | null) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<AuthError | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  function reset() {
    setPassword("");
    setConfirm("");
    setError(null);
    setDone(false);
    setBusy(false);
  }
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    // Guard against re-entry (e.g. Enter pressed again while the request is
    // in flight) - the disabled button alone doesn't block keyboard submits.
    if (busy) return;
    setError(null);
    if (password.length < MIN_PASSWORD_LEN) {
      setError(fail("password", `Password must be at least ${MIN_PASSWORD_LEN} characters.`));
      return;
    }
    if (password !== confirm) {
      setError(fail("confirm", "Passwords don't match."));
      return;
    }
    if (!client) {
      setError(fail("form", "Not connected."));
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await client.auth.updateUser({ password });
      if (err) {
        setError(fail("form", err.message));
        return;
      }
      setDone(true);
    } catch (x) {
      setError(fail("form", words(x)));
    } finally {
      setBusy(false);
    }
  }
  return { password, setPassword, confirm, setConfirm, error, done, busy, submit, reset };
}
