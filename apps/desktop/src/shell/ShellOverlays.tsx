import type { ComponentType } from "react";
import { UpdateModal } from "../components/UpdateModal";
import { AuthModal } from "../auth/AuthModal";
import { ChangePasswordModal } from "../auth/ChangePasswordModal";
import { BridgeOpHandler } from "../modules/vault/BridgeOpHandler";
import { HugeFileConfirmHost } from "../modules/vault/components/HugeFileConfirmHost";
import { SettingsDialog } from "../components/SettingsDialog";
import { ReportModal } from "./report/ReportModal";
import { ReportsViewer } from "./report/ReportsViewer";
import type { ModuleId } from "./ModulePicker";
import type { ShellServices } from "./useShellServices";

export interface SettingsSlotProps {
  s: ShellServices;
  onClose: () => void;
}
export interface SlotProps {
  s: ShellServices;
  onClose: () => void;
}
/** Dialogs a new look may draw its own way. A missing one uses the shipped dialog. */
export interface OverlaySlots {
  settings?: ComponentType<SettingsSlotProps>;
  auth?: ComponentType<SlotProps>;
  changePassword?: ComponentType<SlotProps>;
  report?: ComponentType<SlotProps>;
  reports?: ComponentType<SlotProps>;
  update?: ComponentType<SlotProps>;
  /** Asks before a huge file goes up. Draws nothing while there is nothing to ask. */
  hugeFile?: ComponentType;
}

/** The dialogs and headless hosts that live above every module. */
export function ShellOverlays({ s, slots = {} }: { s: ShellServices; slots?: OverlaySlots }) {
  const { vaultEnabled, noOrgAccess } = s;
  const reportModule: ModuleId = s.active === "today" ? "pm" : s.active;
  const closeUpdate = () => {
    s.setUpdateModalOpen(false);
    s.setInstallAttempted(false);
  };
  return (
    <>
      {s.updateModalOpen &&
        (slots.update ? (
          <slots.update s={s} onClose={closeUpdate} />
        ) : (
          <UpdateModal
            state={s.updater.state}
            playbackBlocked={s.logsPlaying && s.active === "logs"}
            // A failed install flips the updater to `offline`; without this the
            // modal would unmount silently. installAttempted keeps it open so the
            // modal can surface the error + a retry instead of vanishing.
            installAttempted={s.installAttempted}
            onInstall={() => {
              s.setInstallAttempted(true);
              void s.updater.installAndRelaunch();
            }}
            onRetry={() => {
              // From `offline` an install can't be re-triggered directly
              // (installAndRelaunch requires `available`). Recheck to get back to
              // an installable state and drop the failed flag so the modal flows
              // normally once the update is re-found.
              s.setInstallAttempted(false);
              s.updater.recheck();
            }}
            onClose={closeUpdate}
            autoInstallIn={s.autoInstallIn}
            onDefer={s.deferAutoUpdate}
            canDefer={s.deferUsedFor !== s.availableVersion}
            failedInstalls={s.failedAttempts}
          />
        ))}
      {/* Runs the add-in bridge's blob ops (check-in / get-latest) using the
          vault's tested upload/download code. Mounted only when signed in. */}
      {vaultEnabled && !noOrgAccess && <BridgeOpHandler />}
      {/* "This file is huge" warning before any vault add / check-in (from the
          Vault, auto-add or the SOLIDWORKS add-in). Here, not in VaultHome, so
          it shows even when the Vault tab was never opened. */}
      {vaultEnabled && !noOrgAccess && (slots.hugeFile ? <slots.hugeFile /> : <HugeFileConfirmHost />)}
      {slots.auth ? (
        s.authModalOpen && <slots.auth s={s} onClose={() => s.setAuthModalOpen(false)} />
      ) : (
        <AuthModal open={s.authModalOpen} onClose={() => s.setAuthModalOpen(false)} />
      )}
      {slots.changePassword ? (
        s.changePwOpen && <slots.changePassword s={s} onClose={() => s.setChangePwOpen(false)} />
      ) : (
        <ChangePasswordModal open={s.changePwOpen} client={s.client} onClose={() => s.setChangePwOpen(false)} />
      )}
      {slots.settings ? (
        s.settingsTab !== null && <slots.settings s={s} onClose={() => s.setSettingsTab(null)} />
      ) : (
        <SettingsDialog
          open={s.settingsTab !== null}
          initialTab={s.settingsTab === null ? undefined : s.settingsTab === "appearance" || s.settingsTab === "vault" || s.settingsTab === "account" ? "general" : s.settingsTab}
          onClose={() => s.setSettingsTab(null)}
          appVersion={s.appVersion}
          updater={s.updater}
          onOpenUpdate={() => s.setUpdateModalOpen(true)}
          onOpenReport={s.setReportKind}
          onGoToVaultSettings={() => {
            s.activate("vault");
            // VaultHome listens for this once mounted; a tick lets a first
            // mount happen before the event fires.
            setTimeout(() => window.dispatchEvent(new CustomEvent("helios:vault:screen", { detail: "settings" })), 50);
          }}
          account={s.user ? { email: s.user.email ?? null, id: s.user.id, role: s.myDisplayRole } : null}
        />
      )}
      {s.reportKind &&
        (slots.report ? (
          <slots.report s={s} onClose={() => s.setReportKind(null)} />
        ) : (
          <ReportModal
            kind={s.reportKind}
            module={reportModule}
            appVersion={s.appVersion}
            onClose={() => s.setReportKind(null)}
          />
        ))}
      {s.reportsOpen &&
        (slots.reports ? (
          <slots.reports s={s} onClose={() => s.setReportsOpen(false)} />
        ) : (
          <ReportsViewer onClose={() => s.setReportsOpen(false)} />
        ))}
    </>
  );
}
