import type { ThemePref } from "../../lib/prefs";
import type { SettingsAsk } from "../../shell/useShellServices";

/** What the palette needs of the shell to offer Settings' panes and its quick switches. */
export interface SettingsReach {
  setSettingsTab: (t: SettingsAsk) => void;
  updatePrefs: (p: { theme: ThemePref }) => void;
  recheck: () => void;
  /** Signed in with a team: the Vault pane is there. */
  vault: boolean;
  theme: ThemePref;
}

export interface SettingsRow {
  key: string;
  title: string;
  /** Other words it is found by. */
  also: string;
  checked?: boolean;
  run: () => void;
}

/** Settings' panes by name (each opens on its own pane), Check for updates and the three themes. Pure but for `run`. */
export function settingsRows(r: SettingsReach): SettingsRow[] {
  const pane = (id: SettingsAsk, title: string, also: string): SettingsRow => ({ key: `settings:${id}`, title: `Settings: ${title}`, also: `settings preferences ${also}`, run: () => r.setSettingsTab(id) });
  const theme = (t: ThemePref, title: string, also: string): SettingsRow => ({ key: `theme:${t}`, title, also: `theme appearance colour color mode ${also}`, checked: r.theme === t, run: () => r.updatePrefs({ theme: t }) });
  return [
    pane("general", "General", "start up launch close window tray look classic"),
    pane("appearance", "Appearance", "theme dark light text size zoom bigger smaller contrast"),
    ...(r.vault ? [pane("vault", "Vault", "solidworks folder leave out formats")] : []),
    pane("data", "This computer", "folder disk cache helios folder storage"),
    pane("account", "Account", "password sign out email name"),
    pane("notifications", "Notifications", "alerts sounds messages"),
    pane("shortcuts", "Shortcuts", "keys keyboard hotkeys"),
    pane("about", "Updates", "version about release notes changelog"),
    { key: "updates:check", title: "Check for updates", also: "update upgrade new version download", run: () => { r.recheck(); r.setSettingsTab("about"); } },
    theme("light", "Light theme", "light day white"),
    theme("dark", "Dark theme", "dark night black"),
    theme("system", "Theme as the system", "system automatic auto follow os"),
  ];
}
