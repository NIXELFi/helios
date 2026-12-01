import { useState } from "react";
import { IconDots } from "@tabler/icons-react";
import { Button, ConfirmDialog, Face, ToolButton, openMenu, type MenuItem } from "../kit";
import { useBusyReasons } from "../../shell/busy";
import { useCommands } from "./commands";
import { useShell } from "./context";

/** Who I am, what Helios itself can do for me. Works signed out too: settings, help and reports never need an account to be found. */
export function AccountButton() {
  const { s, openHelp } = useShell();
  const busy = useBusyReasons();
  const [asking, setAsking] = useState<"forget" | "leave" | null>(null);
  const theme = s.prefs.theme;
  const appearance: MenuItem = {
    label: "Appearance",
    items: ([["system", "As the system"], ["light", "Light"], ["dark", "Dark"]] as const).map(([id, label]) => ({ label, checked: theme === id, run: () => s.updatePrefs({ theme: id }) })),
  };
  const signOut = () => (busy.length > 0 ? setAsking("leave") : void s.signOut());
  // There is no menu bar: what is in this menu is found by its name too.
  useCommands(() => [
    ...([["system", "As the system", "automatic"], ["light", "Light", "bright day"], ["dark", "Dark", "night mode"]] as const).map(([id, label, also]) => ({ id: `account:theme-${id}`, title: `Appearance, ${label.toLowerCase()}`, also: `theme ${id} ${also}`, fact: theme === id ? "Now" : undefined, quiet: true, run: () => s.updatePrefs({ theme: id }) })),
    { id: "account:classic", title: "Switch to the classic look...", also: "classic old look interface", quiet: true, run: () => s.setSettingsTab("general") },
    !!s.user && { id: "account:password", title: "Change password...", also: "account security", quiet: true, run: () => s.setChangePwOpen(true) },
    !!s.user && { id: "account:signout", title: "Sign out", also: "log out logout leave", quiet: true, run: signOut },
    !s.user && !s.authLoading && { id: "account:signin", title: "Sign in", also: "log in login", quiet: true, run: () => s.setAuthModalOpen(true) },
  ], [theme, !!s.user, s.authLoading]);
  const tail: MenuItem[] = [
    { label: "Settings...", keys: "Mod+,", run: () => s.setSettingsTab("general") },
    appearance,
    { label: "Switch to the classic look...", run: () => s.setSettingsTab("general") },
    { label: "Help", keys: "F1", run: () => openHelp() },
    { label: "Report a problem...", run: () => s.setReportKind("bug") },
  ];
  const version: MenuItem = { head: `Helios ${s.appVersion}` };
  if (!s.user) {
    if (s.authLoading) return <span className="nx-tb nx-acct" aria-hidden />;
    return (
      <>
        <Button small testId="sign-in" onClick={() => s.setAuthModalOpen(true)}>Sign in</Button>
        <ToolButton icon={IconDots} label="More" menu testId="account" onClick={(e) => openMenu(e.currentTarget, [...tail, "-", version], { align: "end", label: "More" })} />
      </>
    );
  }
  const name = s.userLabel ?? "Account";
  const k = s.updater.state.kind;
  const ready = k === "available" || k === "downloading" || k === "installing" || k === "installed";
  const v = s.availableVersion ?? (k === "installed" ? (s.updater.state as { version: string }).version : null);
  const items: MenuItem[] = [
    { head: [name, [s.userSubteamLabel, s.myDisplayRole].filter(Boolean).join(", ")].filter(Boolean).join("\n") },
    "-",
    ready && { label: k === "downloading" ? "Getting the update..." : k === "installing" ? "Installing the update..." : k === "installed" ? `Restart Helios for ${v}` : `Restart to update to ${v}...`, run: () => s.setUpdateModalOpen(true) },
    ready && busy.length > 0 && { head: `Waits for: ${busy.join(", ")}` },
    ready && "-",
    ...tail,
    s.canSeePresence && { label: "Reports from people", run: () => s.setReportsOpen(true) },
    "-",
    { label: "Change password...", run: () => s.setChangePwOpen(true) },
    { label: "Sign out", run: signOut },
    { label: "Forget this server...", run: () => setAsking("forget") },
    "-",
    version,
  ];
  return (
    <>
      <button type="button" className="nx-tb nx-acct" aria-haspopup="menu" aria-label={`Account, ${name}${ready ? ", update ready" : ""}`} data-tip={ready && v ? `${name}. Helios ${v} is ready` : name} data-t="account" onClick={(e) => openMenu(e.currentTarget, items, { align: "end", label: "Account" })}>
        <Face name={name} size={24} />
        {ready && <i className="nx-dot" />}
      </button>
      {asking === "forget" && (
        <ConfirmDialog title="Forget this server?" confirm="Forget and sign out" destructive onClose={() => setAsking(null)} onConfirm={() => { setAsking(null); void s.disconnect(); }} list={busy.length ? busy : undefined}>
          Helios signs out and drops the server address and key saved on this computer. Both have to be typed in again before anyone can sign in here.
        </ConfirmDialog>
      )}
      {asking === "leave" && (
        <ConfirmDialog title="Sign out now?" confirm="Sign out" destructive onClose={() => setAsking(null)} onConfirm={() => { setAsking(null); void s.signOut(); }} list={busy}>
          This is not finished and would be dropped:
        </ConfirmDialog>
      )}
    </>
  );
}
