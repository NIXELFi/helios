import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { IconAdjustments, IconBell, IconDeviceDesktop, IconFolder, IconKeyboard, IconRefresh, IconSunHigh, IconUserCircle } from "@tabler/icons-react";
import type { SettingsAsk } from "../../../shell/useShellServices";
import { LoadingRows } from "../../kit";
import type { ShellServices, SlotProps } from "../../shell";
import { Panel, PanelClose, SideList, type SideEntry } from "../Panel";
import { Account, Appearance, Computer, General, Notifications, Updates } from "./panes";
import { Shortcuts } from "./Shortcuts";
import "../system.css";

const VaultSettings = lazy(() => import("../../vault/VaultSettings").then((m) => ({ default: m.VaultSettings })));

export type Pane = "general" | "appearance" | "vault" | "computer" | "account" | "notifications" | "shortcuts" | "updates";
const TITLE: Record<Pane, string> = { general: "General", appearance: "Appearance", vault: "Vault", computer: "This computer", account: "Account", notifications: "Notifications", shortcuts: "Shortcuts", updates: "Updates" };

/** Where the rest of the app asks to go, in the ids both looks share. */
export const paneOf = (tab: SettingsAsk): Pane => (tab === "notifications" ? "notifications" : tab === "data" ? "computer" : tab === "shortcuts" ? "shortcuts" : tab === "about" ? "updates" : tab === "appearance" || tab === "vault" || tab === "account" ? tab : "general");

const ready = (s: ShellServices) => ["available", "downloading", "installing", "installed"].includes(s.updater.state.kind);

export function SettingsPanel({ s, onClose }: SlotProps) {
  const asked = s.settingsTab ?? "general";
  const [pane, setPane] = useState<Pane>(() => paneOf(asked));
  const first = useRef(asked);
  useEffect(() => {
    if (first.current === asked) return;
    first.current = asked;
    setPane(paneOf(asked));
  }, [asked]);
  const vault = s.user !== null && !s.noOrgAccess;
  const items: SideEntry<Pane>[] = [
    { id: "general", label: TITLE.general, icon: IconAdjustments },
    { id: "appearance", label: TITLE.appearance, icon: IconSunHigh },
    ...(vault ? [{ id: "vault" as const, label: TITLE.vault, icon: IconFolder }] : []),
    { id: "computer", label: TITLE.computer, icon: IconDeviceDesktop },
    { head: "You" },
    { id: "account", label: TITLE.account, icon: IconUserCircle },
    { id: "notifications", label: TITLE.notifications, icon: IconBell },
    { id: "shortcuts", label: TITLE.shortcuts, icon: IconKeyboard },
    { head: "Helios" },
    { id: "updates", label: TITLE.updates, icon: IconRefresh, dot: ready(s) ? "Update ready" : undefined },
  ];
  // Signed out while the Vault page was open.
  const shown: Pane = pane === "vault" && !vault ? "general" : pane;
  return (
    <Panel label="Settings" onClose={onClose}>
      <SideList label="Settings" items={items} value={shown} onChange={setPane} />
      <div className="nx-sys-main">
        <PanelClose onClose={onClose} />
        <div key={shown} className="nx-sys-pane" role="region" aria-label={TITLE[shown]} data-pane-id={shown}>
          {shown === "general" && <General s={s} />}
          {shown === "appearance" && <Appearance s={s} />}
          {shown === "vault" && (
            <>
              <h2 className="nx-h-obj nx-sys-plainhead">{TITLE.vault}</h2>
              <div className="nx-sys-body nx-scroll"><Suspense fallback={<LoadingRows rows={6} />}><VaultSettings /></Suspense></div>
            </>
          )}
          {shown === "computer" && <Computer s={s} onGoVault={vault ? () => setPane("vault") : null} />}
          {shown === "account" && <Account s={s} onClose={onClose} />}
          {shown === "notifications" && <Notifications s={s} />}
          {shown === "shortcuts" && <Shortcuts />}
          {shown === "updates" && <Updates s={s} onClose={onClose} />}
        </div>
      </div>
    </Panel>
  );
}
