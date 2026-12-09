import { useState } from "react";
import { IconArchive, IconBug, IconCopy, IconNotebook, IconRefresh, IconShoppingBag } from "@tabler/icons-react";
import { Button, ConfirmDialog, Facts, Face, Icon, Popup, RadioList, Segmented, SubteamGlyph, Switch, OS, WORDS, plural, useIsDark, useNote, NoteBar } from "../../kit";
import type { ShellServices } from "../../shell";
import { useBusyReasons, useShell } from "../../shell";
import { DIM_AFTER, TEXT_SIZES, type LandingPref, type ThemePref } from "../../../lib/prefs";
import { PLATFORM, diagnosticsText, openReleaseNotes, pushCloseToTray, revealAppData, useAutostart, useCfdDir, usePmSnapshots } from "../../../lib/app-settings";
import { DEVICE_NOUN } from "../../../lib/platform";
import { osNotify } from "../../../lib/os-notify";
import { useConnection, userSubteam } from "../../../auth/AuthShell";
import { connectionHost } from "../../../auth/useAuthForms";
import { useVaultRoot } from "../../../modules/amethyst/data/useVaultRoot";
import { AUTO_INSTALL_ATTEMPT_LIMIT, MANUAL_DOWNLOAD_URL } from "../../../lib/update-attempts";
import { openExternal } from "../../../lib/external-links";
import { Car } from "../Car";
import { teamCode } from "../teams";
import { dayText, noteLines, releaseDay, updateLine } from "../words";
import { PictureChoice, Row, Rows } from "../Panel";
import { AskRestart } from "../UpdateCard";
import { MiniWindow, type MiniTheme } from "./MiniWindow";
import { QuietDay, clock } from "./QuietDay";

interface P {
  s: ShellServices;
}
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const here = () => (OS === "mac" ? "Mac" : "computer");

/* ---------- general ---------- */

export function General({ s }: P) {
  const { prefs, updatePrefs } = s;
  const theme: MiniTheme = useIsDark() ? "dark" : "light";
  const auto = useAutostart();
  const [trayError, setTrayError] = useState<string | null>(null);
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-stage">
        <h2 className="nx-h-obj">Helios opens on</h2>
        <PictureChoice<LandingPref>
          label="Helios opens on"
          value={prefs.landing}
          onChange={(v) => updatePrefs({ landing: v })}
          items={[
            { id: "pm", label: "Today", picture: <MiniWindow kind="today" theme={theme} /> },
            { id: "logs", label: "Logs", picture: <MiniWindow kind="logs" theme={theme} /> },
            { id: "last", label: "Where I left off", picture: <MiniWindow kind="last" theme={theme} /> },
          ]}
        />
        <p className="nx-q nx-s12">Signed out, Helios always opens on Logs.</p>
      </div>
      <div className="nx-sys-body nx-scroll">
      <Rows title="Starting and closing">
        <Row
          label={`Start when I sign in to this ${here()}`}
          note={auto.on === null ? "This build cannot start by itself." : `Starts hidden ${OS === "mac" ? "in the menu bar" : "in the tray"}, so SolidWorks finds its add-in and files keep up.`}
          error={auto.error}
        >
          <Switch label={`Start when I sign in to this ${here()}`} checked={auto.on === true} why={auto.on === null ? "Not possible in this build" : null} onChange={(v) => void auto.set(v)} />
        </Row>
        <Row
          label="When I close the window"
          note={`${prefs.closeToTray ? `Helios keeps running. Quit from its icon ${OS === "mac" ? "in the menu bar" : "in the tray"}.` : "Helios quits. SolidWorks loses its add-in until Helios is opened again."} When something is not saved, quitting asks first.`}
          error={trayError}
        >
          <Segmented<"tray" | "quit">
            label="When I close the window"
            value={prefs.closeToTray ? "tray" : "quit"}
            onChange={(v) => {
              const on = v === "tray";
              setTrayError(null);
              updatePrefs({ closeToTray: on });
              pushCloseToTray(on).catch((e) => setTrayError(`Saved, and Helios could not do it now: ${words(e)}`));
            }}
            items={[{ id: "tray", label: "Keep running" }, { id: "quit", label: "Quit" }]}
          />
        </Row>
      </Rows>
      <Look s={s} />
      </div>
    </>
  );
}

/** Classic or the new look. The frame swaps at once and open modules reload, so it asks first. */
function Look({ s }: P) {
  const busy = useBusyReasons();
  const [asking, setAsking] = useState(false);
  return (
    <Rows title="This look">
      <Row label="Use the new look" note="The classic look stays here. You can come back at any time.">
        <Switch label="Use the new look" checked={s.prefs.ui === "next"} onChange={() => setAsking(true)} />
      </Row>
      {asking && (
        <ConfirmDialog title="Switch to the classic look?" confirm="Switch" list={busy.length ? busy : undefined} onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); s.updatePrefs({ ui: "classic" }); }}>
          The modules you have open reload. What is not saved in them is lost{busy.length ? ", and these are not finished:" : ". Files, check outs and settings stay as they are."}
        </ConfirmDialog>
      )}
    </Rows>
  );
}

/* ---------- appearance ---------- */

export function Appearance({ s }: P) {
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-stage">
        <h2 className="nx-h-obj">Appearance</h2>
        <PictureChoice<ThemePref>
          label="Appearance"
          value={s.prefs.theme}
          onChange={(v) => s.updatePrefs({ theme: v })}
          items={[
            { id: "system", label: "As the system", picture: <MiniWindow kind="today" theme="both" /> },
            { id: "light", label: "Light", picture: <MiniWindow kind="today" theme="light" /> },
            { id: "dark", label: "Dark", picture: <MiniWindow kind="today" theme="dark" /> },
          ]}
        />
      </div>
      <div className="nx-sys-body nx-scroll">
      <Rows title="Easier to see" note={OS === "mac" ? "Helios follows Increase contrast and Reduce motion in System Settings, Accessibility." : "Helios follows contrast themes and animation effects in Windows Settings, Accessibility."}>
        <Row label="Text size" note={`Everything in the window grows or shrinks with it. ${OS === "mac" ? "⌘= and ⌘-" : "Ctrl+= and Ctrl+-"} change it anywhere, ${OS === "mac" ? "⌘0" : "Ctrl+0"} goes back to normal.`}>
          <Popup label="Text size" value={String(s.prefs.textSize)} options={TEXT_SIZES.map((n) => ({ id: String(n), label: n === 100 ? "100%, normal" : `${n}%` }))} onChange={(v) => s.updatePrefs({ textSize: Number(v) })} />
        </Row>
      </Rows>
      <Rows title="When you are away">
        <Row label="Go almost black" note="After this long with nobody at the computer. Any key or a move of the mouse brings it back. Sync and downloads go on.">
          <Popup label="Go almost black after" value={String(s.prefs.dimAfter)} options={DIM_AFTER.map((m) => ({ id: String(m), label: m === 0 ? "Off" : plural(m, "minute") }))} onChange={(v) => s.updatePrefs({ dimAfter: Number(v) })} />
        </Row>
      </Rows>
      </div>
    </>
  );
}

/* ---------- this computer ---------- */

export function Computer({ s, onGoVault }: P & { onGoVault: (() => void) | null }) {
  const cfd = useCfdDir();
  const kb = useVaultRoot();
  const snaps = usePmSnapshots();
  const [cfdError, setCfdError] = useState<string | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [cleared, setCleared] = useState<number | "failed" | null>(null);
  void s;
  return (
    <>
      <h2 className="nx-h-obj nx-sys-plainhead">This computer</h2>
      <div className="nx-sys-body nx-scroll">
      <Rows title="Folders">
        {onGoVault && (
          <Row label="Helios folder" note="Where vault files are kept. On the Vault page.">
            <Button onClick={onGoVault}>Show</Button>
          </Row>
        )}
        <Row label="CFD team data" note={cfd.dir ?? "Not chosen. CFD asks the first time it needs it."} error={cfdError}>
          {cfd.dir && <Button onClick={cfd.clear}>Forget</Button>}
          <Button onClick={() => void cfd.pick().then(setCfdError)}>{cfd.dir ? "Change..." : "Choose..."}</Button>
        </Row>
        <Row label="Notes" note={kb.root ?? "Not chosen. Amethyst asks the first time."} error={kbError}>
          {kb.root && <Button onClick={kb.clear}>Forget</Button>}
          <Button onClick={() => { setKbError(null); kb.pick().catch((e) => setKbError(words(e))); }}>{kb.root ? "Change..." : "Choose..."}</Button>
        </Row>
      </Rows>
      <Rows title="Kept for speed" note="Safe to clear. Nothing here is the only copy of anything.">
        <Row
          label="Projects"
          note={cleared === "failed" ? null : cleared !== null ? `Cleared ${plural(cleared, "copy", "copies")}. Projects reads from the server the next time it opens.` : snaps.count ? `${plural(snaps.count, "copy", "copies")}, so it opens at once.` : "Nothing kept."}
          error={cleared === "failed" ? "It could not be cleared." : null}
        >
          <Button why={snaps.count === 0 ? "Nothing to clear" : null} onClick={() => void snaps.clear().then((n) => setCleared(n === null ? "failed" : n))}>Clear</Button>
        </Row>
        <Row label="App data" note="Scan results, plugins, logs of the app itself." error={dataError}>
          <Button onClick={() => { setDataError(null); revealAppData().catch((e) => setDataError(words(e))); }}>{WORDS.show}</Button>
        </Row>
      </Rows>
      </div>
    </>
  );
}

/* ---------- account ---------- */

export function Account({ s, onClose }: P & { onClose: () => void }) {
  const { connection } = useConnection();
  const busy = useBusyReasons();
  const [asking, setAsking] = useState<"forget" | "leave" | null>(null);
  const host = connection ? connectionHost(connection.url) : null;
  if (!s.user)
    return (
      <>
        <div className="nx-stage nx-onstage nx-sys-stage nx-sys-carstage">
          <Car className="nx-sys-carpic" />
          <div className="nx-stagetitle">
            <h2 className="nx-h-obj">Signed out</h2>
            <div className="nx-q">Logs, CFD, Sim and notes work. Vault, Projects and Agora need your account.</div>
            <div className="nx-actions"><Button kind="filled" onClick={() => { onClose(); s.setAuthModalOpen(true); }}>Sign in</Button></div>
          </div>
        </div>
        <div className="nx-sys-body nx-scroll"><Server host={host} onForget={() => setAsking("forget")} /></div>
        {asking === "forget" && <Forget s={s} busy={busy} onDone={() => setAsking(null)} />}
      </>
    );
  const name = s.userLabel ?? "Account";
  const team = userSubteam(s.user);
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-stage nx-sys-me">
        <Face name={name} size={72} />
        <div>
          <h2 className="nx-h-obj nx-seltext">{name}</h2>
          <div className="nx-sys-team">{team && <SubteamGlyph code={teamCode(team)} />}<span className="nx-q">{[team, s.myDisplayRole].filter(Boolean).join(", ") || (s.noOrgAccess ? "No role yet" : null)}</span></div>
        </div>
      </div>
      <div className="nx-sys-body nx-scroll">
      <Rows title="You">
        <div className="nx-sys-facts">
          <Facts rows={[["Email", s.user.email], ["Subteam", team], ["Role", s.myDisplayRole], ["Account", s.user.id]]} />
        </div>
        <Row label="Password" note="Twelve characters or more.">
          <Button onClick={() => { onClose(); s.setChangePwOpen(true); }}>Change...</Button>
        </Row>
        <Row label={`Signed in on this ${DEVICE_NOUN}`} note="Names, subteams and roles are set in Admin.">
          <Button onClick={() => (busy.length ? setAsking("leave") : void s.signOut().then(onClose))}>Sign out</Button>
        </Row>
      </Rows>
      <Server host={host} onForget={() => setAsking("forget")} />
      </div>
      {asking === "forget" && <Forget s={s} busy={busy} onDone={() => setAsking(null)} />}
      {asking === "leave" && (
        <ConfirmDialog title="Sign out now?" confirm="Sign out" destructive list={busy} onClose={() => setAsking(null)} onConfirm={() => { setAsking(null); void s.signOut().then(onClose); }}>
          This is not finished and would be dropped:
        </ConfirmDialog>
      )}
    </>
  );
}

function Server({ host, onForget }: { host: string | null; onForget: () => void }) {
  return (
    <Rows title="Server">
      {host ? (
        <Row label={<span className="nx-seltext">{host}</span>} note="The address and key are saved on this computer only.">
          <Button onClick={onForget}>Forget this server...</Button>
        </Row>
      ) : (
        <Row label="No server" note="Signing in asks for the address your admin gave you." />
      )}
    </Rows>
  );
}

function Forget({ s, busy, onDone }: P & { busy: readonly string[]; onDone: () => void }) {
  return (
    <ConfirmDialog title="Forget this server?" confirm={s.user ? "Forget and sign out" : "Forget"} destructive list={busy.length ? busy : undefined} onClose={onDone} onConfirm={() => { onDone(); void s.disconnect(); }}>
      Helios drops the server address and key saved on this computer{s.user ? " and signs out" : ""}. Both have to be typed in again before anyone can sign in here.
    </ConfirmDialog>
  );
}

/* ---------- notifications ---------- */

export function Notifications({ s }: P) {
  const n = s.prefs.notifications;
  const set = s.updatePrefs;
  const off = n.enabled ? null : "Desktop notifications are off";
  const [test, setTest] = useState<"sending" | "sent" | "failed" | null>(null);
  const quietOn = n.enabled && n.quiet.enabled;
  const wraps = n.quiet.start === n.quiet.end;
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-stage">
        <h2 className="nx-h-obj">{quietOn && !wraps ? `Quiet ${clock(n.quiet.start)} to ${clock(n.quiet.end)}` : "Notifications"}</h2>
        <QuietDay start={n.quiet.start} end={n.quiet.end} on={quietOn} onChange={(quiet) => set({ notifications: { quiet } })} />
      </div>
      <div className="nx-sys-body nx-scroll">
      <Rows title="Quiet hours">
        <Row label="Hold notifications overnight" note={wraps ? "The two times are the same, so nothing is held." : quietOn ? "Nothing is sent in the shaded part. Drag its edges, or use the arrow keys." : "Local time."}>
          <Switch label="Hold notifications overnight" checked={n.quiet.enabled} why={off} onChange={(v) => set({ notifications: { quiet: { enabled: v } } })} />
        </Row>
      </Rows>
      <Rows title={`From ${OS === "mac" ? "macOS" : "Windows"}`}>
        <Row label="Show notifications" note="Everything below.">
          <Switch label="Show notifications" checked={n.enabled} onChange={(v) => set({ notifications: { enabled: v } })} />
        </Row>
        <Row icon={<Icon as={IconArchive} />} label="Vault" note="A file was deleted or changed on this computer in a way Helios cannot settle by itself.">
          <Switch label="Vault" checked={n.vault} why={off} onChange={(v) => set({ notifications: { vault: v } })} />
        </Row>
        <Row icon={<Icon as={IconShoppingBag} />} label="Agora" note="Requests to approve, approvals, parts shipped and delivered.">
          <Switch label="Agora" checked={n.agora} why={off} onChange={(v) => set({ notifications: { agora: v } })} />
        </Row>
        <Row icon={<Icon as={IconRefresh} />} label="A new Helios" note="It is here and ready.">
          <Switch label="A new Helios" checked={n.updates} why={off} onChange={(v) => set({ notifications: { updates: v } })} />
        </Row>
      </Rows>
      <Rows title="Try it">
        <Row
          label="Send one to yourself"
          note={test === "sent" ? "Sent." : "Goes out whatever is set above."}
          error={test === "failed" ? `It did not go out. Allow Helios under Notifications in ${OS === "mac" ? "System Settings" : "Windows Settings"}.` : null}
        >
          <Button busy={test === "sending"} onClick={() => { setTest("sending"); void osNotify("updates", "Helios", "Notifications work.", { force: true }).then((ok) => setTest(ok ? "sent" : "failed")); }}>Send</Button>
        </Row>
      </Rows>
      </div>
    </>
  );
}

/* ---------- updates ---------- */

export function Updates({ s, onClose }: P & { onClose: () => void }) {
  const u = s.updater.state;
  const busy = useBusyReasons();
  const note = useNote();
  const { openHelp } = useShell();
  const update = u.kind === "available" || u.kind === "downloading" || u.kind === "installing" ? u.update : null;
  const ready = u.kind === "available";
  const moving = u.kind === "downloading" || u.kind === "installing";
  const waiting = u.kind === "downloading" && !!u.waiting;
  const [asking, setAsking] = useState(false);
  // The card says how it goes on.
  const restart = () => {
    s.setUpdateModalOpen(true);
    onClose();
    s.installUpdate(busy);
  };
  const waits = [...(s.logsPlaying ? ["Logs is playing"] : []), ...busy];
  const day = releaseDay(update?.date ?? null);
  const lines = noteLines(update?.notes ?? null);
  const account = s.user ? { email: s.user.email ?? null, id: s.user.id, role: s.myDisplayRole } : null;
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-stage nx-sys-carstage">
        <Car className="nx-sys-carpic" />
        <div className="nx-stagetitle">
          <h2 className="nx-h-obj">{ready || moving ? `Helios ${update!.version}` : u.kind === "installed" ? `Helios ${u.version}` : `Helios ${s.appVersion}`}</h2>
          <div className="nx-q" role="status">{updateLine(u, s.appVersion)}</div>
          {waits.length > 0 && (ready || waiting) && <div className="nx-q">Waits for: {waits.join(", ")}.</div>}
          {ready && s.failedAttempts >= AUTO_INSTALL_ATTEMPT_LIMIT && <div className="nx-q">It was tried {plural(s.failedAttempts, "time")} and did not land. Antivirus is a common reason.</div>}
          <div className="nx-actions">
            {ready && <Button kind="filled" why={s.logsPlaying ? "Logs is playing. Pause it first." : null} onClick={() => (busy.length ? setAsking(true) : restart())}>Restart to update</Button>}
            {ready && s.failedAttempts >= AUTO_INSTALL_ATTEMPT_LIMIT && <Button onClick={() => openExternal(MANUAL_DOWNLOAD_URL)}>Download the installer</Button>}
            {!ready && !moving && u.kind !== "installed" && <Button busy={u.kind === "checking"} onClick={s.updater.recheck}>Check now</Button>}
          </div>
          {u.kind === "offline" && <div className="nx-q nx-s12 nx-seltext">{u.error}</div>}
        </div>
      </div>
      <div className="nx-sys-body nx-scroll">
      {update && (
        <Rows title="What is new" aside={day && <span className="nx-q">{dayText(day)}</span>}>
          {lines.length ? <ul className="nx-sys-notes nx-seltext">{lines.map((l, i) => <li key={i} className={l.head ? "nx-b6" : undefined}>{l.text}</li>)}</ul> : <p className="nx-q">This release has no notes.</p>}
        </Rows>
      )}
      <Rows title="How">
        <RadioList
          label="How Helios updates"
          value={s.prefs.autoUpdate ? "auto" : "ask"}
          onChange={(v) => s.updatePrefs({ autoUpdate: v === "auto" })}
          options={[
            { id: "auto", label: "Restart by itself", note: "Counts down 20 seconds first, and can wait 30 minutes once. Never while something is typed, sent, run or played." },
            { id: "ask", label: "Tell me, I restart when I want" },
          ]}
        />
      </Rows>
      <Rows title="About">
        <Row label={`Helios ${s.appVersion}`} note={`${PLATFORM}. Sun Devil Motorsports.`}>
          <Button onClick={() => void openReleaseNotes().catch((e) => note.show({ text: words(e), tone: "error" }))}>All releases</Button>
        </Row>
        <Row icon={<Icon as={IconCopy} />} label="Diagnostics" note="Version, system, account, last error and recent steps. Nothing is sent.">
          <Button onClick={() => navigator.clipboard.writeText(diagnosticsText({ appVersion: s.appVersion, updaterLine: updateLine(u, s.appVersion), account })).then(() => note.show({ text: "Copied." })).catch(() => note.show({ text: "The clipboard did not take it.", tone: "error" }))}>Copy</Button>
        </Row>
        <Row icon={<Icon as={IconBug} />} label="Something wrong, or missing" note="Goes to the people who make Helios.">
          <Button onClick={() => { onClose(); s.setReportKind("bug"); }}>Report a problem...</Button>
        </Row>
        {s.user && (
          <Row icon={<Icon as={IconNotebook} />} label="What you reported" note="And what was done about it.">
            <Button onClick={() => { onClose(); openHelp("my-reports"); }}>My reports</Button>
          </Row>
        )}
      </Rows>
      </div>
      <NoteBar note={note.note} onClear={note.clear} />
      {asking && ready && <AskRestart busy={busy} onClose={() => setAsking(false)} onRestart={restart} />}
    </>
  );
}
