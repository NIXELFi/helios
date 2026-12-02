import { useEffect, useRef, useState } from "react";

import { useConnection, useHeliosAuth } from "./AuthShell";
import type { SupabaseConnection } from "./connection";
import { MIN_PASSWORD_LEN, connectionHost, useConnectionForm, useCredentialsForm, useForgotForm, useResetForm } from "./useAuthForms";

interface Props {
  open: boolean;
  onClose: () => void;
}

type ModalStep = "connect" | "signin" | "signup" | "forgot" | "reset";

/** Shared modal a11y: Escape-to-close, focus-trap, and focus-restore.
 *  Mirrors the recipe in components/ConfirmDialog.tsx. Returns a ref to
 *  attach to the dialog container so the trap knows its bounds. */
function useModalA11y(open: boolean, onClose: () => void) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    // Focus-restore: remember whatever was focused when the modal opened.
    const previouslyFocused = document.activeElement as HTMLElement | null;

    function focusable(): HTMLElement[] {
      const root = containerRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        // stopImmediatePropagation (not just stopPropagation): both are
        // attached to `window`, so plain stopPropagation does NOT stop a
        // SIBLING window keydown listener (e.g. BrowseScreen's selection-clear
        // or a stacked dialog). Immediate stop prevents one Escape cascading
        // into background handlers.
        e.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab") {
        const els = focusable();
        const first = els[0];
        const last = els[els.length - 1];
        if (!first || !last) return;
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey && (active === first || !containerRef.current?.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  return containerRef;
}

/** Top-level auth dialog for Helios. Two layers:
 *  1. "Connect" — collect Supabase URL + anon key (only needed once per
 *     install). Skipped if a connection is already saved.
 *  2. "Sign in" / "Sign up" — email + password against the connected
 *     project. Self-signup is enabled per the v1 product call; sign-up
 *     additionally collects an optional display name stored in
 *     user_metadata.display_name and rendered in the sidebar pill.
 *
 *  Both steps stay in this single component so the user can flip between
 *  Sign-in and Sign-up without losing what they typed, and so the
 *  "change connection" affordance is always one click away from the
 *  credentials step.
 */
export function AuthModal({ open, onClose }: Props) {
  const { connection, setConnection } = useConnection();
  const { client } = useHeliosAuth();

  // Modal step is derived from connection state on first open, but the
  // user can also flip between signin / signup manually after that.
  const [step, setStep] = useState<ModalStep>(connection ? "signin" : "connect");
  // Carries the email from the "forgot" step into the "reset" step so the
  // user doesn't retype it alongside the code.
  const [forgotEmail, setForgotEmail] = useState("");
  // Bumped on each closed→open transition. Used as part of the step children's
  // React key so they remount (and clear any typed fields, incl. password)
  // every time the modal is reopened — credentials must not survive a close.
  const [openGen, setOpenGen] = useState(0);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setStep(connection ? "signin" : "connect");
      setForgotEmail("");
      setOpenGen((g) => g + 1);
    }
    wasOpen.current = open;
  }, [open, connection]);

  const dialogRef = useModalA11y(open, onClose);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 helios-overlay-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} className="w-[min(92vw,440px)] rounded-md border border-helios-line bg-helios-panel text-helios-text helios-elevate helios-modal-in">
        <header className="flex items-center justify-between border-b border-helios-line bg-helios-base px-4 py-2">
          <div className="min-w-0">
            <div id="auth-modal-title" className="text-[11px] uppercase tracking-wider text-asu-gold">
              {step === "connect" && "Connect to Supabase"}
              {step === "signin" && "Sign in"}
              {step === "signup" && "Create account"}
              {step === "forgot" && "Reset password"}
              {step === "reset" && "Enter reset code"}
            </div>
            <div className="mt-0.5 text-[10px] text-helios-muted">
              {step === "connect" && "Paste the URL + anon key from your Supabase project."}
              {step === "forgot" && "We'll email you a 6-digit code."}
              {step === "reset" && "Check your email for the code."}
              {(step === "signin" || step === "signup") && connection && connectionHost(connection.url)}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="rounded-sm border border-helios-line bg-helios-panel px-2 py-0.5 text-[11px] text-helios-text hover:border-asu-gold"
            onClick={onClose}
          >Close ✕</button>
        </header>

        <div className="p-4">
          {step === "connect" && (
            <ConnectStep
              key={`connect-${openGen}`}
              initial={connection}
              onConnect={(c) => {
                setConnection(c);
                setStep("signin");
              }}
            />
          )}
          {/* The Connect step succeeded but the client couldn't be built
              (malformed URL / bad key). Surface it inline instead of an
              empty body so the user knows to fix the connection. */}
          {(step === "signin" || step === "signup" || step === "forgot" || step === "reset") &&
            !client && (
              <div className="space-y-3">
                <p className="text-xs text-red-300" role="alert">
                  Connection failed — check the Supabase URL and anon key.
                </p>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep("connect")}
                    className="rounded-sm bg-asu-gold px-3 py-1.5 text-xs font-semibold text-helios-on-gold hover:bg-asu-gold/90"
                  >
                    Change connection…
                  </button>
                </div>
              </div>
            )}
          {/* Single instance for both modes so flipping Sign-in ↔ Sign-up
              preserves what the user typed; the openGen key remounts it (and
              clears the fields) only when the modal is reopened. */}
          {(step === "signin" || step === "signup") && client && (
            <CredentialsStep
              key={`creds-${openGen}`}
              mode={step}
              client={client}
              onSwitchMode={() => setStep(step === "signin" ? "signup" : "signin")}
              onChangeConnection={() => setStep("connect")}
              onForgot={step === "signin" ? () => setStep("forgot") : undefined}
              onDone={onClose}
            />
          )}
          {step === "forgot" && client && (
            <ForgotStep
              key={`forgot-${openGen}`}
              client={client}
              initialEmail={forgotEmail}
              onBack={() => setStep("signin")}
              onCodeSent={(email) => { setForgotEmail(email); setStep("reset"); }}
            />
          )}
          {step === "reset" && client && (
            <ResetStep
              key={`reset-${openGen}`}
              client={client}
              email={forgotEmail}
              onBack={() => setStep("signin")}
              onResend={() => client.auth.resetPasswordForEmail(forgotEmail)}
              onDone={onClose}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────
// Step: Connect (collect Supabase URL + anon key)
// ──────────────────────────────────────────────────────────────────────

function ConnectStep(props: {
  initial: SupabaseConnection | null;
  onConnect: (c: SupabaseConnection) => void;
}) {
  const { url, setUrl, anonKey, setAnonKey, error, submit: onSubmit } = useConnectionForm(props.initial, props.onConnect);

  return (
    <form className="space-y-3" onSubmit={onSubmit}>
      <p className="text-xs text-helios-dim">
        Helios connects to a Supabase project of your choosing. The URL + anon key
        come from your project admin (the ASU SDM team for the production vault,
        or your own Supabase dashboard if you're running your own).
      </p>
      <Field label="Supabase URL" value={url} onChange={setUrl} placeholder="https://abc123.supabase.co" autoFocus />
      <Field label="Anon key" value={anonKey} onChange={setAnonKey} placeholder="eyJhbGc…" />
      {error && <p className="text-xs text-red-300" role="alert">{error.text}</p>}
      <p className="text-[10px] text-helios-muted">
        The anon key is safe to store on this machine — Supabase enforces
        permissions on the server side via Row-Level Security.
      </p>
      <div className="flex justify-end">
        <button
          type="submit"
          className="rounded-sm bg-asu-gold px-3 py-1.5 text-xs font-semibold text-helios-on-gold hover:bg-asu-gold/90"
        >
          Connect
        </button>
      </div>
    </form>
  );
}

// ──────────────────────────────────────────────────────────────────────
// Step: Sign in / Sign up
// ──────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from "@helios/auth";

function CredentialsStep(props: {
  mode: "signin" | "signup";
  client: SupabaseClient;
  onSwitchMode: () => void;
  onChangeConnection: () => void;
  onForgot?: () => void;
  onDone: () => void;
}) {
  const { mode, client, onSwitchMode, onChangeConnection, onForgot, onDone } = props;
  const f = useCredentialsForm({ mode, client, onDone });
  const { email, setEmail, password, setPassword, displayName, setDisplayName, subteam, setSubteam, error, busy, submit: onSubmit } = f;
  const { subteams, loading: subteamsLoading, error: subteamsError, loaded: subteamsLoaded } = f.options;
  const info = f.created ? "Account created. Check your email for a confirmation link, then sign in." : null;

  return (
    <form className="space-y-3" onSubmit={onSubmit}>
      <Field
        label="Email"
        value={email}
        onChange={setEmail}
        type="email"
        autoComplete="username"
        required
        autoFocus
      />
      <Field
        label="Password"
        value={password}
        onChange={setPassword}
        type="password"
        autoComplete={mode === "signup" ? "new-password" : "current-password"}
        required
      />
      {mode === "signup" && (
        // Live length feedback: the old soft hint ("most vaults require...")
        // read as optional, and the hard check only fired on submit after the
        // email/name/subteam checks, so short passwords looked like a dead form.
        <p
          className={`-mt-1 text-[10px] ${
            password.length > 0 && password.length < MIN_PASSWORD_LEN ? "text-red-300" : "text-helios-muted"
          }`}
          data-testid="signup-password-hint"
        >
          {password.length > 0 && password.length < MIN_PASSWORD_LEN
            ? `Password must be at least ${MIN_PASSWORD_LEN} characters (${password.length}/${MIN_PASSWORD_LEN}).`
            : `Password must be at least ${MIN_PASSWORD_LEN} characters.`}
        </p>
      )}
      {mode === "signup" && (
        <Field
          label="Display name"
          value={displayName}
          onChange={setDisplayName}
          placeholder="e.g. Nick Murray"
        />
      )}
      {mode === "signup" && (
        <label className="block space-y-1">
          <span className="block text-[10px] uppercase tracking-wider text-helios-dim">Subteam</span>
          <select
            value={subteam}
            onChange={(e) => setSubteam(e.target.value)}
            aria-label="Subteam"
            // No custom <option> background: a themed option bg with the
            // native popup's default text color can render the list unreadable
            // (reported as a "blank" picker). Let the OS draw the options.
            className="w-full rounded-sm border border-helios-line bg-helios-base px-2 py-1 text-[12px] text-helios-text outline-none focus:border-asu-gold"
          >
            <option value="">
              {subteamsLoading ? "Loading subteams…" : "Select your subteam…"}
            </option>
            {subteams.map((s) => (
              <option key={s.name} value={s.name}>{s.name}</option>
            ))}
          </select>
          {subteamsError && (
            <span className="block text-[10px] text-red-300" role="alert">
              Couldn't load subteams: {subteamsError}
            </span>
          )}
          {!subteamsLoading && !subteamsError && subteamsLoaded && subteams.length === 0 && (
            <span className="block text-[10px] text-red-300" role="alert">
              No subteams available. Ask a Helios admin to add your subteam.
            </span>
          )}
        </label>
      )}
      {error && <p className="text-xs text-red-300" role="alert">{error.text}</p>}
      {info && <p className="text-xs text-asu-gold">{info}</p>}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={onSwitchMode}
            className="text-[11px] text-helios-dim hover:text-asu-gold"
          >
            {mode === "signin" ? "Need an account? Sign up" : "Have an account? Sign in"}
          </button>
          {mode === "signin" && onForgot && (
            <button
              type="button"
              onClick={onForgot}
              className="text-[11px] text-helios-dim hover:text-asu-gold"
            >
              Forgot password?
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-sm bg-asu-gold px-3 py-1.5 text-xs font-semibold text-helios-on-gold hover:bg-asu-gold/90 disabled:opacity-50"
        >
          {busy ? "…" : mode === "signin" ? "Sign in" : "Create account"}
        </button>
      </div>
      <div className="pt-2 text-right">
        <button
          type="button"
          onClick={onChangeConnection}
          className="text-[10px] text-helios-muted hover:text-asu-gold"
        >
          Change Supabase connection…
        </button>
      </div>
    </form>
  );
}

// ──────────────────────────────────────────────────────────────────────
// Step: Forgot password — request an OTP code by email
// ──────────────────────────────────────────────────────────────────────

function ForgotStep(props: {
  client: SupabaseClient;
  initialEmail: string;
  onBack: () => void;
  onCodeSent: (email: string) => void;
}) {
  const { client, initialEmail, onBack, onCodeSent } = props;
  const { email, setEmail, error, busy, submit: onSubmit } = useForgotForm(client, initialEmail, onCodeSent);

  return (
    <form className="space-y-3" onSubmit={onSubmit}>
      <p className="text-xs text-helios-dim">
        Enter the email on your account. We'll send a 6-digit code to reset your
        password — you'll type it on the next screen.
      </p>
      <Field label="Email" value={email} onChange={setEmail} type="email" autoComplete="username" autoFocus />
      {error && <p className="text-xs text-red-300" role="alert">{error.text}</p>}
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="text-[11px] text-helios-dim hover:text-asu-gold">
          Back to sign in
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-sm bg-asu-gold px-3 py-1.5 text-xs font-semibold text-helios-on-gold hover:bg-asu-gold/90 disabled:opacity-50"
        >
          {busy ? "…" : "Send code"}
        </button>
      </div>
    </form>
  );
}

// ──────────────────────────────────────────────────────────────────────
// Step: Reset — verify the OTP code and set a new password
// ──────────────────────────────────────────────────────────────────────

function ResetStep(props: {
  client: SupabaseClient;
  email: string;
  onBack: () => void;
  onResend: () => Promise<unknown>;
  onDone: () => void;
}) {
  const { client, email, onBack, onResend, onDone } = props;
  const { code, setCode, password, setPassword, confirm, setConfirm, error, resent, busy, submit: onSubmit, resend } = useResetForm({ client, email, onResend, onDone });
  const info = resent ? "A new code is on its way." : null;

  return (
    <form className="space-y-3" onSubmit={onSubmit}>
      <p className="text-xs text-helios-dim">
        Enter the 6-digit code sent to{" "}
        <span className="text-helios-text">{email}</span> and choose a new password.
      </p>
      <Field label="6-digit code" value={code} onChange={setCode} placeholder="123456" autoFocus />
      <Field label="New password" value={password} onChange={setPassword} type="password" autoComplete="new-password" />
      <Field label="Confirm new password" value={confirm} onChange={setConfirm} type="password" autoComplete="new-password" />
      <p className="-mt-1 text-[10px] text-helios-muted">At least {MIN_PASSWORD_LEN} characters.</p>
      {error && <p className="text-xs text-red-300" role="alert">{error.text}</p>}
      {info && <p className="text-xs text-asu-gold">{info}</p>}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col items-start gap-1">
          <button type="button" onClick={onBack} className="text-[11px] text-helios-dim hover:text-asu-gold">
            Back to sign in
          </button>
          <button type="button" onClick={resend} disabled={busy} className="text-[11px] text-helios-dim hover:text-asu-gold disabled:opacity-50">
            Resend code
          </button>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-sm bg-asu-gold px-3 py-1.5 text-xs font-semibold text-helios-on-gold hover:bg-asu-gold/90 disabled:opacity-50"
        >
          {busy ? "…" : "Reset password"}
        </button>
      </div>
    </form>
  );
}

// ──────────────────────────────────────────────────────────────────────
// Small primitives
// ──────────────────────────────────────────────────────────────────────

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
  required?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const { label, value, onChange, type = "text", ...rest } = props;
  return (
    <label className="block space-y-1">
      <span className="block text-[10px] uppercase tracking-wider text-helios-dim">{label}</span>
      <input
        {...rest}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-sm border border-helios-line bg-helios-base px-2 py-1 text-[12px] text-helios-text outline-none focus:border-asu-gold"
      />
    </label>
  );
}
