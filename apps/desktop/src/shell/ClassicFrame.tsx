import { ModulePicker } from "./ModulePicker";
import { TitleBar } from "./TitleBar";
import { IS_WINDOWS } from "../lib/platform";
import { NoAccessScreen } from "./NoAccessScreen";
import { Splash } from "../components/Splash";
import { ClassicModulePanes, MODULE_LABEL } from "./moduleElements";
import { ShellOverlays } from "./ShellOverlays";
import type { ModuleId } from "./ModulePicker";
import type { ShellServices } from "./useShellServices";
import { useEffect } from "react";
import { bootReady } from "../boot/handoff";

/** The shipped window: rail, title bar, module panes. */
export function ClassicFrame({ s }: { s: ShellServices }) {
  // Today belongs to the new look; useShellServices moves off it when classic.
  const active: ModuleId = s.active === "today" ? "pm" : s.active;
  // Landed: hand the start-up overlay off to the app.
  useEffect(() => {
    if (s.landed) bootReady();
  }, [s.landed]);
  return (
    // `overflow-hidden` is not decoration. The app is exactly one screen tall
    // and every scrollable region inside it is supposed to be its own; without
    // this, anything that outgrows the viewport scrolls the DOCUMENT instead,
    // which slides the title bar off the top of a window that has no other way
    // to get it back.
    <div className="flex h-screen w-screen flex-col overflow-hidden">
      {/* Windows runs frameless (decorations:false in tauri.windows.conf.json)
          and gets the custom in-app title bar; macOS keeps its native overlay
          traffic lights and skips it. */}
      {IS_WINDOWS && <TitleBar context={s.landed ? MODULE_LABEL[active] : null} />}
      <div data-boot-part="row" className="flex min-h-0 w-full flex-1">
        <ModulePicker
          active={s.landed ? active : null}
          onSelect={s.activate}
          appVersion={s.appVersion}
          updaterState={s.updater.state}
          onUpdaterClick={s.handleUpdaterClick}
          userLabel={s.userLabel}
          userSubteam={s.userSubteamLabel}
          userRole={s.myDisplayRole}
          onOpenAuth={() => s.setAuthModalOpen(true)}
          onSignOut={() => void s.signOut()}
          onDisconnect={() => void s.disconnect()}
          onChangePassword={() => s.setChangePwOpen(true)}
          onOpenSettings={() => s.setSettingsTab("general")}
          vaultEnabled={s.vaultEnabled}
          pmEnabled={s.pmEnabled}
          gamesEnabled={s.gamesEnabled}
          orgEnabled={s.orgEnabled}
          authLoading={s.authLoading}
          presence={s.canSeePresence ? { store: s.presenceStore, currentUserId: s.user?.id ?? null } : null}
          onOpenReport={s.setReportKind}
          canViewReports={s.canSeePresence}
          onOpenReports={() => s.setReportsOpen(true)}
        />
        <main data-boot-part="main" className="relative min-w-0 flex-1">
          {/* Boot: auth is still resolving, so the landing module is unknown.
              One branded splash here hands off to the module's own loader with
              the wordmark in the same place, so boot reads as one screen. */}
          {!s.landed && <Splash stage="Signing in…" version={s.appVersion} />}
          {/* No-role accounts: the data-backed modules would only render RLS
              walls, so show the waiting-room screen for whichever of them is
              active (and skip mounting them entirely — no doomed queries). */}
          {s.noOrgAccess &&
            (active === "vault" || active === "pm" || active === "agora" || active === "games" ||
              active === "marketplace" || active === "org") && (
              <div className="absolute inset-0">
                <NoAccessScreen
                  email={s.user?.email ?? null}
                  onRecheck={s.recheckOrgAccess}
                  onSignOut={() => void s.signOut()}
                />
              </div>
            )}
          <ClassicModulePanes s={s} />
        </main>
      </div>
      <ShellOverlays s={s} />
    </div>
  );
}
