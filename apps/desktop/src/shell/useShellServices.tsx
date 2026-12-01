import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ModuleId } from "./ModulePicker";
import { useUpdater } from "../lib/use-updater";
import { useHeliosAuth, useConnection, useMyRole, userDisplayName, userSubteam } from "../auth/AuthShell";
import { useMyDisplayRole } from "../auth/useMyDisplayRole";
import { useHeliosPresence } from "./useHeliosPresence";
import { useSimReleaseSignal } from "../modules/sim/lib/useSimReleaseSignal";
import { useHeliosReleaseSignal } from "./useHeliosReleaseSignal";
import { useBridgeSync } from "../modules/vault/data/useBridgeSync";
import { useOrgAccess } from "./useOrgAccess";
import { usePurchasingAlerts } from "../modules/purchasing/lib/usePurchasingAlerts";
import type { SettingsTab } from "../components/SettingsDialog";
import { getPrefs, usePrefs } from "../lib/prefs";
import { SHOW_FILE_EVENT, type ShowFileDetail } from "../lib/show-file";
import { useOpenInLogs } from "../lib/open-in-logs";
import { OPEN_AUTH_EVENT } from "../lib/open-auth";
import { applyTheme, useThemeVersion } from "../lib/theme";
import { osNotify } from "../lib/os-notify";
import { recordBreadcrumb } from "../lib/breadcrumbs";
import { AUTO_INSTALL_ATTEMPT_LIMIT, failedInstallAttempts } from "../lib/update-attempts";
import type { ReportKind } from "./report/types";
import { busyReasons, useBusyReasons } from "./busy";
import { useRefocusAfterFullScreen } from "./windowFocus";

/** Everywhere the shell can be. Today exists only in the new look. */
export type ShellPlace = ModuleId | "today";

/**
 * Everything the window owns that is not a module: auth gates, landing, the
 * updater and its countdown, presence, the SolidWorks bridge, alerts and the
 * shell's dialogs. Called ONCE, by HeliosShell, above the choice of look, so
 * switching between the classic and the new interface never remounts any of it.
 */
export function useShellServices() {
  // Landing module. Nothing is mounted until auth resolves (see the landing
  // effect below): a signed-in member lands on PM, everyone else on Logs.
  // Mounting Logs eagerly here used to cost every PM-bound launch a full Logs
  // boot (session reopen, uPlot canvases) behind a pane they never looked at.
  const [active, setActive] = useState<ShellPlace>("logs");
  const [visited, setVisited] = useState<Set<ShellPlace>>(() => new Set());
  // Flips once we have chosen the landing module (or the user picked one
  // first). Keeps the landing effect from yanking someone who already clicked.
  const [landed, setLanded] = useState(false);
  const prefs = usePrefs((s) => s.prefs);
  const updatePrefs = usePrefs((s) => s.update);
  const next = prefs.ui === "next";
  useRefocusAfterFullScreen();
  useEffect(() => {
    applyTheme(prefs.theme);
  }, [prefs.theme]);
  // Modules whose charts read colors at draw time remount on a theme change.
  const themeVersion = useThemeVersion();
  // App Settings dialog (Ctrl/Cmd+, · user pill · rail gear · Vault settings link).
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const updater = useUpdater();
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [appVersion, setAppVersion] = useState<string>("dev");
  // Lifted from LogsApp so the UpdateModal can disable "Install and restart"
  // mid-playback regardless of which module is currently visible.
  const [logsPlaying, setLogsPlaying] = useState(false);

  const { user, client, loading: authLoading } = useHeliosAuth();
  const { disconnect } = useConnection();
  const myRole = useMyRole();
  // Identity display only (org role label preferred, legacy fallback) —
  // gates below keep using myRole / capabilities.
  const myDisplayRole = useMyDisplayRole();

  // Feed the SOLIDWORKS add-in bridge from the shell — always mounted, every
  // module — so the localhost API stays current with the signed-in session +
  // every vault even when the user is in Logs/CFD or the app is minimized in the
  // tray. No-ops when signed out. See modules/vault/data/useBridgeSync.
  useBridgeSync();

  // STRAY-DROP GUARD: with dragDropEnabled:false, the webview's default action
  // for an unhandled drop (a dragged link, text, image, or OS file released
  // over no drop target) is a FULL-DOCUMENT NAVIGATION — which re-bootstraps
  // the app back to Logs and reads as a crash. Sidebar view rows hit exactly
  // this before (see SortableViewItem). preventDefault-ing dragover/drop at
  // the window level cancels that default for every stray drag, app-wide.
  // Real drop targets (vault import, PM board/calendar dnd) handle their
  // events on the elements themselves, which run BEFORE these bubble-phase
  // listeners — their behavior is unchanged.
  useEffect(() => {
    function onDragOver(e: DragEvent) {
      e.preventDefault();
    }
    function onDrop(e: DragEvent) {
      e.preventDefault();
    }
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [changePwOpen, setChangePwOpen] = useState(false);
  // Bug/feature report: which kind the modal opened with (null = closed), plus
  // the admin-only reports viewer.
  const [reportKind, setReportKind] = useState<ReportKind | null>(null);
  const [reportsOpen, setReportsOpen] = useState(false);

  // Org-membership gate (default-deny, 20260714010000): a signed-in account
  // with NO role — no Org & Access grant, no legacy vault role — is denied
  // every read by RLS. Instead of mounting modules that would render empty,
  // we swap the data-backed module pane for a "contact your team lead"
  // screen. `member === null` means unknown (loading / probe failed): don't
  // gate, RLS is the real enforcement.
  const { member: orgMember, canManageOrg, recheck: recheckOrgAccess } = useOrgAccess();
  const noOrgAccess = user !== null && orgMember === false;
  // Desktop notifications for Agora (a request to approve, approved,
  // shipped, delivered to your place) whatever module is open.
  const agoraUnread = usePurchasingAlerts();

  // Vault is gated on a live logged-in user — the module immediately hits
  // Supabase RLS-protected tables on mount, so rendering it without a session
  // would be a bunch of failed queries. CFD and Logs don't depend on auth.
  const vaultEnabled = user !== null;
  // PM is gated identically to Vault — it hits RLS-protected pm.* tables on
  // mount, so it needs a live signed-in session from the main app.
  const pmEnabled = user !== null;
  const gamesEnabled = user !== null;
  // Org & Access needs a live session and someone with role-granting power:
  // a legacy owner/admin row OR a capability grant (org.grant_roles /
  // pm.grant_subteam_roles — e.g. subteam leads). Everyone else never sees
  // the rail entry.
  const orgEnabled = user !== null && (myRole === "owner" || myRole === "admin" || canManageOrg);
  // During the boot getSession() window we don't yet KNOW whether a returning
  // user is signed in. Don't present the disabled "Sign in to use Vault" state
  // (it flashes for a signed-in user) and don't bounce off Vault until auth
  // resolves — gate both on `authLoading`.

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => {});
  }, []);

  // LANDING: pick the first module once auth has resolved. PM is the team's
  // home screen (5.7.4) — it needs a signed-in session, so a signed-out launch
  // (or one where the org gate is still unknown/denied) lands on Logs, which
  // works offline. Runs exactly once; a rail click before auth resolves wins.
  useEffect(() => {
    if (landed || authLoading) return;
    let home: ShellPlace = "logs";
    if (next && pmEnabled && noOrgAccess) {
      // The waiting page. Nothing behind it mounts.
      home = "today";
    } else if (pmEnabled && !noOrgAccess) {
      // Settings → General → "Open Helios on". "Last used" falls back to PM
      // when the remembered module is gated (org-only) or unknown.
      const wanted = prefs.landing === "last" ? prefs.lastModule : prefs.landing;
      const openable = new Set<ShellPlace>(["pm", "agora", "logs", "vault", "cfd", "sim", "games", "amethyst", "marketplace"]);
      if (next) openable.add("today");
      home = wanted && openable.has(wanted as ShellPlace) ? (wanted as ShellPlace) : "pm";
      // "The team's home screen" is PM in the classic look and Today in the new one.
      if (next && prefs.landing === "pm") home = "today";
    }
    setLanded(true);
    setActive(home);
    setVisited((prev) => (prev.has(home) ? prev : new Set(prev).add(home)));
  }, [landed, authLoading, pmEnabled, noOrgAccess, prefs.landing, prefs.lastModule, next]);

  // Today exists only in the new look.
  useEffect(() => {
    if (next || active !== "today") return;
    setActive("pm");
    setVisited((prev) => (prev.has("pm") ? prev : new Set(prev).add("pm")));
  }, [next, active]);

  // Another module asked for a data file to be opened in Logs (the Sim
  // module's "Open in Logs" on a recorded run). Bring Logs to the front; the
  // Logs app itself is listening for the same event and does the loading.
  useOpenInLogs(
    useCallback(() => {
      setActive("logs");
      setVisited((prev) => (prev.has("logs") ? prev : new Set(prev).add("logs")));
    }, []),
  );

  // Remember where the user is for landing: "last".
  useEffect(() => {
    if (!landed) return;
    if (prefs.lastModule !== active) updatePrefs({ lastModule: active });
  }, [landed, active, prefs.lastModule, updatePrefs]);

  // Push the stored close-button preference to the Rust side once per boot
  // (the default there is hide-to-tray, so only a "quit" preference matters).
  useEffect(() => {
    if (!prefs.closeToTray) void invoke("set_close_to_tray", { enabled: false }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl/Cmd+, opens Settings from anywhere; Vault's settings screen can also
  // ask for it via a window event.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "," && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setSettingsTab((t) => t ?? "general");
      }
    }
    function onOpen(e: Event) {
      const tab = (e as CustomEvent<SettingsTab | undefined>).detail;
      setSettingsTab(tab ?? "general");
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("helios:open-settings", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("helios:open-settings", onOpen);
    };
  }, []);

  // "Show in Helios" in the SolidWorks pane: the new look goes to the file, the
  // classic Vault has no way to one, so it opens.
  const activateRef = useRef<(id: ShellPlace) => void>(() => {});
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    try {
      void listen<ShowFileDetail>("bridge://show", ({ payload }) => {
        if (getPrefs().ui === "next") window.dispatchEvent(new CustomEvent(SHOW_FILE_EVENT, { detail: payload }));
        else activateRef.current("vault");
      }).then((u) => (gone ? u() : (off = u)), () => {});
    } catch {
      // Not under Tauri.
    }
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  // A module asked for the sign-in dialog (the Sim module's "Sign in" on its
  // Launch tab and board). Same decoupling as open-in-logs: see open-auth.ts.
  useEffect(() => {
    const onOpenAuth = () => setAuthModalOpen(true);
    window.addEventListener(OPEN_AUTH_EVENT, onOpenAuth);
    return () => window.removeEventListener(OPEN_AUTH_EVENT, onOpenAuth);
  }, []);

  // Desktop toast when an update has been found — once per version, gated by
  // Settings → Notifications → App updates.
  const notifiedUpdateRef = useRef<string | null>(null);
  useEffect(() => {
    if (updater.state.kind !== "available") return;
    const v = updater.state.update.version;
    if (notifiedUpdateRef.current === v) return;
    notifiedUpdateRef.current = v;
    void osNotify("updates", "Helios update ready", `v${v} has been downloaded. Open Helios to install it.`);
  }, [updater.state]);

  // Record module navigation as a breadcrumb so a bug report shows where the
  // user had been just before filing it.
  useEffect(() => {
    recordBreadcrumb("nav", `module -> ${active}`);
  }, [active]);

  // True once the user has clicked "Install and restart". Used to keep the
  // UpdateModal visible (with an error + retry) if the install fails and the
  // updater flips to `offline` — otherwise the modal would silently unmount
  // mid-install with no explanation. Reset whenever the modal is closed.
  const [installAttempted, setInstallAttempted] = useState(false);

  // Auto-open the UpdateModal when an update becomes available — BUT not on top
  // of an already-open AuthModal / ChangePasswordModal. Stacking modals breaks
  // Escape (one keypress would close both) and is disorienting. If another
  // modal is open we hold off; the moment it closes (this effect re-runs on the
  // anotherModalOpen dep) the update modal pops.
  const anotherModalOpen = authModalOpen || changePwOpen || settingsTab !== null;
  useEffect(() => {
    if (updater.state.kind !== "available") return;
    if (anotherModalOpen) return;
    setUpdateModalOpen(true);
  }, [updater.state.kind, anotherModalOpen]);

  // AUTO-UPDATE (Settings → General, default on): once an update is found,
  // count down 20 s in the UpdateModal, then download + install + restart
  // without a click. Waits while Logs playback is running (a restart would
  // drop the scrub position). One "Postpone 30 min" per update; after that
  // the countdown returns and cannot be postponed again — the point is that
  // the team stays current instead of dismissing the prompt forever.
  const AUTO_UPDATE_COUNTDOWN_S = 20;
  const AUTO_UPDATE_DEFER_MS = 30 * 60 * 1000;
  const busy = useBusyReasons();
  const [autoInstallIn, setAutoInstallIn] = useState<number | null>(null);
  const [deferredUntil, setDeferredUntil] = useState<number | null>(null);
  const [deferUsedFor, setDeferUsedFor] = useState<string | null>(null);
  const autoArmedForRef = useRef<string | null>(null);
  const availableVersion = updater.state.kind === "available" ? updater.state.update.version : null;
  const availableFrom = updater.state.kind === "available" ? updater.state.update.currentVersion : null;
  // Installs of this release already handed to the installer that didn't
  // land (we're still on the old version). Past the limit, auto-install
  // stands down for this release so a failing install can't loop at every
  // launch; the modal explains and offers the manual download instead.
  const failedAttempts = useMemo(
    () => (availableVersion && availableFrom ? failedInstallAttempts(availableVersion, availableFrom) : 0),
    [availableVersion, availableFrom],
  );
  const autoInstallStuck = failedAttempts >= AUTO_INSTALL_ATTEMPT_LIMIT;
  // Never auto-install into a `pnpm dev` build: the updater would replace the
  // folder three levels above target/debug/helios-desktop with Helios.app.
  // (Vitest runs in MODE "test", so the countdown stays covered by tests.)
  const autoUpdateActive =
    prefs.autoUpdate && availableVersion !== null && !autoInstallStuck && import.meta.env.MODE !== "development";
  useEffect(() => {
    if (!autoUpdateActive || availableVersion === null) {
      setAutoInstallIn(null);
      return;
    }
    // Postponed: re-arm when the deferral lapses.
    if (deferredUntil !== null && Date.now() < deferredUntil) {
      setAutoInstallIn(null);
      const t = setTimeout(() => setDeferredUntil(null), deferredUntil - Date.now());
      return () => clearTimeout(t);
    }
    // Hold while playback runs (the modal explains why) or while another
    // modal has the screen — same stacking rule as the auto-open above.
    if (logsPlaying || anotherModalOpen || busy.length > 0) {
      setAutoInstallIn(null);
      return;
    }
    autoArmedForRef.current = availableVersion;
    setAutoInstallIn(AUTO_UPDATE_COUNTDOWN_S);
    setUpdateModalOpen(true);
    const tick = setInterval(() => {
      setAutoInstallIn((n) => (n === null ? null : Math.max(0, n - 1)));
    }, 1000);
    return () => clearInterval(tick);
  }, [autoUpdateActive, availableVersion, deferredUntil, logsPlaying, anotherModalOpen, busy.length]);
  const logsPlayingRef = useRef(logsPlaying);
  logsPlayingRef.current = logsPlaying;
  /** Install what was found. The new look downloads first and restarts once
   *  nothing would be lost but what was `accepted`; classic goes straight on. */
  function installUpdate(accepted: readonly string[] = []) {
    setInstallAttempted(true);
    if (next) void updater.installAndRelaunch(() => !logsPlayingRef.current && busyReasons().every((r) => accepted.includes(r)));
    else void updater.installAndRelaunch();
  }
  useEffect(() => {
    if (autoInstallIn !== 0) return;
    setAutoInstallIn(null);
    installUpdate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoInstallIn]);
  function deferAutoUpdate() {
    if (availableVersion === null) return;
    setDeferUsedFor(availableVersion);
    setDeferredUntil(Date.now() + AUTO_UPDATE_DEFER_MS);
    setUpdateModalOpen(false);
  }


  // If the user navigates away from Vault (or signs out while on Vault),
  // bounce them to Logs so they don't sit on a forbidden module. Otherwise
  // we'd render the Vault notice + hidden ModulePicker activeness mismatch.
  //
  // We also drop "vault" from the visited set the moment access is revoked.
  // Without this, the module stays "visited" and remounts HIDDEN the instant
  // the user signs back in — firing RLS-protected Supabase queries the user
  // never asked for. Clearing it means Vault only re-mounts on an explicit
  // re-visit (active === "vault").
  useEffect(() => {
    // Hold off while auth is still resolving — a returning signed-in user is
    // briefly `user === null` during boot getSession(), and bouncing/dropping
    // Vault here would flash the forbidden state before their session lands.
    if (authLoading) return;
    if (vaultEnabled && pmEnabled && gamesEnabled) return;
    const bounced = active === "vault" || active === "pm" || active === "agora" || active === "games" || active === "today";
    if (bounced) setActive("logs");
    setVisited((prev) => {
      if (!prev.has("vault") && !prev.has("pm") && !prev.has("agora") && !prev.has("games") && !prev.has("today") && (!bounced || prev.has("logs"))) return prev;
      const left = new Set(prev);
      left.delete("vault");
      left.delete("pm");
      left.delete("agora");
      left.delete("games");
      left.delete("today");
      if (bounced) left.add("logs");
      return left;
    });
  }, [active, vaultEnabled, pmEnabled, gamesEnabled, authLoading]);

  // Bounce off Org & Access if access is lost (sign-out, or role no longer
  // admin) — mirrors the Vault/PM/Games guard but keyed on its own gate.
  useEffect(() => {
    if (authLoading) return;
    if (orgEnabled) return;
    const bounced = active === "org";
    if (bounced) setActive("logs");
    setVisited((prev) => {
      if (!prev.has("org") && (!bounced || prev.has("logs"))) return prev;
      const left = new Set(prev);
      left.delete("org");
      if (bounced) left.add("logs");
      return left;
    });
  }, [active, orgEnabled, authLoading]);

  activateRef.current = activate;
  function activate(id: ShellPlace) {
    // Org & Access is admin-only; the rail entry is hidden for everyone else, so
    // a stray activation just no-ops (no auth modal — it isn't a sign-in gate).
    if (id === "org" && !orgEnabled) return;
    if (
      (id === "vault" && !vaultEnabled) ||
      (id === "pm" && !pmEnabled) ||
      (id === "agora" && !pmEnabled) ||
      (id === "today" && !pmEnabled) ||
      (id === "games" && !gamesEnabled)
    ) {
      // While auth is still resolving we don't yet know if this is a returning
      // signed-in user; swallow the click rather than prematurely popping the
      // auth modal in front of them.
      if (authLoading) return;
      // Vault/PM click while logged out routes to the auth modal instead of
      // navigating. Other modules navigate normally.
      setAuthModalOpen(true);
      return;
    }
    setLanded(true);
    setActive(id);
    setVisited((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }

  function handleUpdaterClick() {
    const k = updater.state.kind;
    if (k === "up_to_date" || k === "offline") {
      updater.recheck();
    } else if (k === "available" || k === "downloading" || k === "installing" || k === "installed") {
      setUpdateModalOpen(true);
    }
  }

  async function handleSignOut() {
    if (!client) return;
    try {
      await client.auth.signOut();
    } catch {
      // Network failure here is benign — onAuthStateChange will still fire
      // SIGNED_OUT locally and the UI updates.
    }
  }

  async function handleDisconnect() {
    await disconnect();
  }

  const userLabel = user ? userDisplayName(user) : null;
  const userSubteamLabel = user ? userSubteam(user) : null;

  // App-wide presence: track everyone signed into Helios (every module, not
  // just PM/Vault) via one shared realtime channel. The roster is only
  // surfaced to admins/owners — but we always TRACK (so an admin sees everyone,
  // including non-admins) and only gate the VIEW.
  // The simulator keeps itself current from here, in every module: a check at
  // startup, and another the moment a release is broadcast. See simUpdater.ts.
  useSimReleaseSignal(client);
  // Helios itself: checks every five minutes on its own (use-updater.ts), and
  // straight away when a release is announced.
  useHeliosReleaseSignal(client, updater.backgroundCheck);

  const presenceStore = useHeliosPresence({
    client,
    userId: user?.id ?? null,
    name: userLabel ?? "Unknown",
    subteam: userSubteamLabel,
    // Clients on 6.7 know only the classic ids and read anything else as Logs.
    module: active === "today" ? "pm" : active,
  });
  // Presence roster + bug-report triage: legacy owner/admin OR anyone with
  // role-granting capabilities (leads/execs). Server side mirrors this —
  // support.reports policies accept pm.can_triage_reports() (20260714040000).
  const canSeePresence = myRole === "owner" || myRole === "admin" || canManageOrg;

  return {
    active, landed, visited, activate, themeVersion,
    prefs, updatePrefs, next,
    user, client, authLoading, myRole, myDisplayRole, userLabel, userSubteamLabel,
    noOrgAccess, orgMember, canManageOrg, recheckOrgAccess,
    vaultEnabled, pmEnabled, gamesEnabled, orgEnabled, canSeePresence,
    agoraUnread, presenceStore, busy,
    appVersion, logsPlaying, setLogsPlaying,
    updater, updateModalOpen, setUpdateModalOpen, installAttempted, setInstallAttempted, installUpdate,
    autoInstallIn, deferAutoUpdate, deferUsedFor, availableVersion, failedAttempts, handleUpdaterClick,
    settingsTab, setSettingsTab,
    authModalOpen, setAuthModalOpen, changePwOpen, setChangePwOpen,
    reportKind, setReportKind, reportsOpen, setReportsOpen,
    signOut: handleSignOut, disconnect: handleDisconnect,
  };
}

export type ShellServices = ReturnType<typeof useShellServices>;
