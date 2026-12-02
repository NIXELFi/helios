import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconMailCheck } from "@tabler/icons-react";
import type { SupabaseClient } from "@helios/auth";
import { useConnection, useHeliosAuth } from "../../../auth/AuthShell";
import { connectionHost, useConnectionForm, useCredentialsForm, useForgotForm, useResetForm, type AuthError, type AuthField } from "../../../auth/useAuthForms";
import { Button, Command, DRAWS_FRAME, Icon, OS, Portal, SubteamGlyph, announce, cx, useIsDark } from "../../kit";
import type { SlotProps } from "../../shell";
import { CaptionButtons, HeliosMark, dragProps, useWindowState } from "../../shell/Window";
import { Car, teamPicture } from "../Car";
import { teamCode } from "../teams";
import { useTrap } from "../trap";
import { authWords, fieldWords } from "../words";
import { FormTrouble, PasswordRow, TextRow, useFocusError } from "./Fields";
import "../system.css";

type Step = "connect" | "signin" | "signup" | "created" | "forgot" | "reset";

/**
 * Sign in, over the whole window: one picture, one column. Closing it leaves
 * Helios as it was; logs, CFD and notes never need an account.
 */
export function AuthScreen({ s, onClose }: SlotProps) {
  return (
    <Portal>
      <Screen s={s} onClose={onClose} />
    </Portal>
  );
}

function Screen({ s, onClose }: SlotProps) {
  const { connection, setConnection } = useConnection();
  const { client } = useHeliosAuth();
  const [step, setStep] = useState<Step>(connection ? "signin" : "connect");
  const [email, setEmail] = useState("");
  const [team, setTeam] = useState("");
  const [entering, setEntering] = useState(false);
  const ref = useTrap<HTMLDivElement>(onClose);
  const { maximized } = useWindowState();

  // The answer came; the session follows in the same breath. Go when it is here.
  const active = s.active;
  useEffect(() => {
    if (!s.user || !entering) return;
    onClose();
    // Landed on Logs only because nobody was signed in: land again.
    if (active === "logs" && s.prefs.landing === "pm") s.activate("today");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.user, entering]);
  useEffect(() => {
    if (!entering) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entering]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
  }, [step, ref]);

  const dark = useIsDark();
  const code = step === "signup" || step === "created" ? teamCode(team) : null;
  const pic = teamPicture(code, dark);
  const go = (n: Step) => setStep(n);
  const done = () => {
    setEntering(true);
    announce("Signed in.");
  };
  const usable = client && connection ? client : null;
  const real: Step = step !== "connect" && !usable ? "connect" : step;

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={real === "signup" ? "Create an account" : "Sign in"} className={cx("nx-sys-auth", (real === "signup" || real === "connect") && "nx-sys-wide")} data-step={real}>
      <div className="nx-stage nx-onstage nx-sys-authpic" {...dragProps}>
        {OS === "win" && <span className="nx-brand nx-sys-brand"><HeliosMark /> Helios</span>}
        {pic ? <img key={code} className="nx-sys-teampic" src={pic} alt="" draggable={false} /> : <Car className="nx-sys-authcar" />}
        {pic && code && (
          <div className="nx-sys-authcap"><SubteamGlyph code={code} size={20} /><span className="nx-h-obj">{team}</span></div>
        )}
      </div>
      <div className="nx-sys-authcol nx-scroll">
        <div className="nx-sys-drag" {...dragProps} />
        <div className="nx-sys-authin">
          {real === "connect" && (
            <Connect
              initial={connection}
              broken={step !== "connect"}
              onBack={connection && usable ? () => go("signin") : null}
              onConnect={(c) => { setConnection(c); go("signin"); }}
            />
          )}
          {usable && (real === "signin" || real === "signup" || real === "created") && (
            <Credentials key={connection!.url} client={usable} step={real} host={connectionHost(connection!.url)} email={email} entering={entering} onEmail={setEmail} onTeam={setTeam} onStep={go} onDone={done} />
          )}
          {usable && real === "forgot" && <Forgot client={usable} email={email} onBack={() => go("signin")} onSent={(e) => { setEmail(e); go("reset"); }} />}
          {usable && real === "reset" && <Reset client={usable} email={email} entering={entering} onBack={() => go("signin")} onDone={done} />}
        </div>
        <footer className="nx-sys-authfoot">
          <Command keys="Escape" tip="Back to Helios. Logs and notes work without an account" onClick={onClose}>Not now</Command>
          <Command onClick={() => s.setReportKind("bug")}>Report a problem...</Command>
          <span className="nx-q nx-s12">Helios {s.appVersion}</span>
        </footer>
      </div>
      {DRAWS_FRAME && <div className="nx-sys-authcaps"><CaptionButtons maximized={maximized} /></div>}
    </div>
  );
}

const Head = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header>
    <h1 className="nx-h-big">{title}</h1>
    {children && <p className="nx-q">{children}</p>}
  </header>
);
const of = (e: AuthError | null, f: AuthField): string | null => (e?.field === f ? fieldWords(e.text) : null);
const whole = (e: AuthError | null) => (e?.field === "form" ? authWords(e.text) : null);

function Connect({ initial, broken, onBack, onConnect }: { initial: { url: string; anonKey: string } | null; broken: boolean; onBack: (() => void) | null; onConnect: (c: { url: string; anonKey: string }) => void }) {
  const f = useConnectionForm(initial, onConnect);
  const form = useFocusError(f.error);
  return (
    <form ref={form} onSubmit={f.submit} noValidate>
      <Head title="Connect to your team">The address and public key of your team's server. Your lead or a Helios admin has both. Typed once on this computer.</Head>
      {broken && <FormTrouble text="Helios could not use the saved server. Check the address and key." />}
      <TextRow label="Server address" value={f.url} onChange={f.setUrl} error={of(f.error, "url")} placeholder="https://" autoFocus inputMode="url" />
      <TextRow label="Public key" value={f.anonKey} onChange={f.setAnonKey} error={of(f.error, "key")} note={<span className="nx-q nx-s12">Safe to keep here. What you may see is decided by the server.</span>} />
      <Button kind="filled" className="nx-sys-go" onClick={() => f.submit()}>Continue</Button>
      <button type="submit" hidden />
      {onBack && <div className="nx-sys-alt"><Command onClick={onBack}>Back to sign in</Command></div>}
    </form>
  );
}

function Credentials({ client, step, host, email, entering, onEmail, onTeam, onStep, onDone }: {
  client: SupabaseClient; step: "signin" | "signup" | "created"; host: string; email: string; entering: boolean;
  onEmail: (v: string) => void; onTeam: (v: string) => void; onStep: (s: Step) => void; onDone: () => void;
}) {
  const f = useCredentialsForm({ mode: step === "signup" ? "signup" : "signin", client, onDone, initialEmail: email });
  const form = useFocusError(f.error);
  const busy = f.busy || entering;
  const trouble = whole(f.error);
  useEffect(() => onEmail(f.email), [f.email, onEmail]);
  useEffect(() => onTeam(f.subteam), [f.subteam, onTeam]);
  useEffect(() => {
    if (f.created) onStep("created");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.created]);
  const submit = (e?: FormEvent) => void f.submit(e);

  if (step === "created")
    return (
      <div className="nx-sys-created" role="status">
        <Icon as={IconMailCheck} size={28} stroke={1.5} />
        <Head title="Check your email">A link is on its way to <b className="nx-b5 nx-seltext">{f.email}</b>. Open it, then sign in here.</Head>
        <Button kind="filled" className="nx-sys-go" onClick={() => onStep("signin")}>Sign in</Button>
        <div className="nx-sys-alt"><Command onClick={() => onStep("signup")}>Change the email</Command></div>
      </div>
    );

  if (step === "signup")
    return (
      <form ref={form} onSubmit={submit} noValidate>
        <Head title="Create an account" />
        {trouble && <FormTrouble {...trouble} />}
        <TextRow label="Name" value={f.displayName} onChange={f.setDisplayName} error={of(f.error, "name")} autoFocus autoComplete="name" disabled={busy} />
        <TextRow label="Email" value={f.email} onChange={f.setEmail} error={of(f.error, "email")} type="email" autoComplete="username" disabled={busy} note={f.options.domains?.length && !of(f.error, "email") ? <span className="nx-q nx-s12">This team takes {f.options.domains.map((d) => `@${d}`).join(", ")}.</span> : undefined} />
        <PasswordRow label="Password" value={f.password} onChange={f.setPassword} error={of(f.error, "password")} autoComplete="new-password" count disabled={busy} />
        <Teams f={f} busy={busy} />
        <Button kind="filled" className="nx-sys-go" busy={busy} onClick={() => submit()}>Create account</Button>
        <button type="submit" hidden />
        <div className="nx-sys-alt"><Command onClick={() => onStep("signin")}>I have an account</Command></div>
      </form>
    );

  return (
    <form ref={form} onSubmit={submit} noValidate>
      <Head title="Sign in" />
      {trouble && <FormTrouble {...trouble} />}
      <TextRow label="Email" value={f.email} onChange={f.setEmail} error={of(f.error, "email")} type="email" autoComplete="username" autoFocus={!f.email} disabled={busy} />
      <PasswordRow label="Password" value={f.password} onChange={f.setPassword} error={of(f.error, "password")} autoComplete="current-password" autoFocus={!!f.email} disabled={busy} />
      <Button kind="filled" className="nx-sys-go" busy={busy} why={!f.email || !f.password ? "Type your email and password" : null} onClick={() => submit()}>Sign in</Button>
      <button type="submit" hidden />
      <div className="nx-sys-alt">
        <Command onClick={() => onStep("forgot")}>Forgot password</Command>
        <Command onClick={() => onStep("signup")}>Create an account</Command>
      </div>
      <div className="nx-sys-server nx-q nx-s12">
        <span className="nx-cut">{host}</span>
        <Command onClick={() => onStep("connect")}>Change server...</Command>
      </div>
    </form>
  );
}

function Teams({ f, busy }: { f: ReturnType<typeof useCredentialsForm>; busy: boolean }) {
  const o = f.options;
  const bad = of(f.error, "subteam");
  const ref = useRef<HTMLDivElement>(null);
  const at = o.subteams.findIndex((t) => t.name === f.subteam);
  return (
    <div className="nx-sys-f">
      <span className="nx-b5" id="nx-sys-teams">Subteam</span>
      {o.loading && <p className="nx-q">Reading the subteams</p>}
      {o.error && <FormTrouble text="The subteams did not load." detail={o.error} />}
      {o.error && <div className="nx-actions"><Button small onClick={o.retry}>Try again</Button></div>}
      {o.loaded && o.subteams.length === 0 && <p className="nx-q">The team has no subteams yet. Ask a Helios admin to add yours.</p>}
      {o.subteams.length > 0 && (
        <div
          ref={ref}
          className="nx-sys-teams"
          role="radiogroup"
          aria-labelledby="nx-sys-teams"
          aria-invalid={bad ? true : undefined}
          onKeyDown={(e) => {
            const cols = 2;
            const d = e.key === "ArrowDown" ? cols : e.key === "ArrowUp" ? -cols : e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!d || busy) return;
            e.preventDefault();
            const n = o.subteams[Math.max(0, at) + (at < 0 ? 0 : d)];
            if (!n) return;
            f.setSubteam(n.name);
            ref.current?.querySelectorAll<HTMLElement>("button")[o.subteams.indexOf(n)]?.focus();
          }}
        >
          {o.subteams.map((t, i) => (
            <button key={t.name} type="button" role="radio" aria-checked={t.name === f.subteam} tabIndex={t.name === f.subteam || (at < 0 && i === 0) ? 0 : -1} data-invalid={bad && i === 0 ? "" : undefined} disabled={busy} onClick={() => f.setSubteam(t.name)}>
              {teamCode(t.name) ? <SubteamGlyph code={teamCode(t.name)} /> : <span className="nx-sys-noglyph" aria-hidden />}
              <span className="nx-cut">{t.name}</span>
            </button>
          ))}
        </div>
      )}
      {bad && <span className="nx-danger nx-s12" role="alert">{bad}</span>}
    </div>
  );
}

function Forgot({ client, email, onBack, onSent }: { client: SupabaseClient; email: string; onBack: () => void; onSent: (email: string) => void }) {
  const f = useForgotForm(client, email, onSent);
  const form = useFocusError(f.error);
  return (
    <form ref={form} onSubmit={(e) => void f.submit(e)} noValidate>
      <Head title="Forgot password">If that email has an account, a code goes to it.</Head>
      <TextRow label="Email" value={f.email} onChange={f.setEmail} error={of(f.error, "email")} type="email" autoComplete="username" autoFocus disabled={f.busy} />
      <Button kind="filled" className="nx-sys-go" busy={f.busy} onClick={() => void f.submit()}>Send a code</Button>
      <button type="submit" hidden />
      <div className="nx-sys-alt"><Command onClick={onBack}>Back to sign in</Command></div>
    </form>
  );
}

function Reset({ client, email, entering, onBack, onDone }: { client: SupabaseClient; email: string; entering: boolean; onBack: () => void; onDone: () => void }) {
  const f = useResetForm({ client, email, onResend: () => client.auth.resetPasswordForEmail(email), onDone });
  const busy = f.busy || entering;
  const trouble = whole(f.error);
  const form = useFocusError(f.error);
  return (
    <form ref={form} onSubmit={(e) => void f.submit(e)} noValidate>
      <Head title="New password">A code went to <b className="nx-b5 nx-seltext">{email}</b> if it has an account.</Head>
      {trouble && <FormTrouble {...trouble} />}
      <TextRow label="Code" value={f.code} onChange={f.setCode} error={of(f.error, "code")} inputMode="numeric" autoComplete="one-time-code" maxLength={10} autoFocus disabled={busy} />
      <PasswordRow label="New password" value={f.password} onChange={f.setPassword} error={of(f.error, "password")} autoComplete="new-password" count disabled={busy} />
      <PasswordRow label="Again" value={f.confirm} onChange={f.setConfirm} error={of(f.error, "confirm")} autoComplete="new-password" disabled={busy} />
      <Button kind="filled" className="nx-sys-go" busy={busy} onClick={() => void f.submit()}>Save and sign in</Button>
      <button type="submit" hidden />
      <div className="nx-sys-alt">
        <Command why={busy ? "Working" : null} onClick={() => void f.resend()}>{f.resent ? "Sent again" : "Send it again"}</Command>
        <Command onClick={onBack}>Back to sign in</Command>
      </div>
    </form>
  );
}
