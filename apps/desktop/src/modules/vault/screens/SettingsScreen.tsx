import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useUser, useSupabaseClient } from "@helios/auth";
import { useActiveVault } from "../data/useActiveVault";
import { useIsVaultAdmin } from "../data/useVaultRole";
import { AssemblyAlertSettings } from "../components/AssemblyAlertSettings";
import { ArchiveVaultSettings } from "../components/ArchiveVaultSettings";
import { LeaveOutSettings } from "../components/LeaveOutSettings";
import { useMyDisplayRole } from "../../../auth/useMyDisplayRole";
import { useVaultFolder, sanitizeVaultName } from "../data/useVaultFolder";
import { useDownloadMode } from "../data/useDownloadMode";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { DEVICE_NOUN } from "../../../lib/platform";
import { ConfirmDialog } from "../../../components/ConfirmDialog";

export function SettingsScreen() {
  const user = useUser();
  // Display label (org role preferred, legacy fallback) — capability-only
  // members are Engineers/Leads, not "(no role assigned)".
  const role = useMyDisplayRole();
  const client = useSupabaseClient();
  const { activeVault, activeVaultId, vaults } = useActiveVault();
  // Folder is now a single shared root; per-vault paths are derived as
  // `<root>/<sanitize(vault.name)>`. The active vault's effective path is
  // returned as `path` for the auto-sync / download-target convenience.
  const { root, setRoot, clear } = useVaultFolder({ vaultName: activeVault?.name ?? null });
  const { mode, setMode } = useDownloadMode(activeVaultId);
  const isVaultAdmin = useIsVaultAdmin(activeVaultId ?? null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  // Install / repair the SOLIDWORKS add-in registration. Prompts once for
  // elevation (the machine-wide discovery entry SOLIDWORKS reads needs admin).
  const [provisioning, setProvisioning] = useState(false);
  const [provisionMsg, setProvisionMsg] = useState<string | null>(null);
  async function installAddin() {
    setProvisioning(true);
    setProvisionMsg(null);
    try {
      await invoke("provision_sw_addin");
      setProvisionMsg("Installed — restart SOLIDWORKS to load the add-in, and restart Explorer (or sign out/in) for the vault icon overlays.");
    } catch (e) {
      setProvisionMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setProvisioning(false);
    }
  }

  async function handlePickFolder() {
    setPickError(null);
    try {
      const result = await openDirDialog({ directory: true, multiple: false });
      if (typeof result === "string") setRoot(result);
    } catch (e) {
      setPickError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSignOut() {
    if (signingOut) return; // guard against a double-click re-entrancy
    setSigningOut(true);
    setSignOutError(null);
    try {
      const { error } = await client.auth.signOut();
      if (error) setSignOutError(error.message);
    } catch (e) {
      // signOut can reject (network down) — surface it instead of leaving an
      // unhandled rejection.
      setSignOutError(e instanceof Error ? e.message : String(e));
    } finally {
      setSigningOut(false);
    }
  }

  const vaultLabel = activeVault?.name ?? "(no vault selected)";

  return (
    <div className="h-full overflow-auto bg-helios-panel p-6 text-helios-text">
      <h1 className="mb-6 text-xl font-semibold">Settings</h1>

      <section className="mb-8 max-w-xl space-y-3">
        <h2 className="text-sm uppercase tracking-wider text-helios-dim">Account</h2>
        <div className="rounded border border-helios-line bg-helios-base p-4 text-sm">
          <div className="mb-2">
            <span className="text-helios-dim">Signed in as: </span>
            <span className="font-mono-num text-helios-text">{user?.email ?? "(not signed in)"}</span>
          </div>
          <div className="mb-3">
            <span className="text-helios-dim">Role: </span>
            <span className="text-helios-text">{role ?? "(no role assigned)"}</span>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="rounded border border-helios-line px-3 py-1 text-xs text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50"
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
          {signOutError && <p className="mt-2 text-xs text-[#EF5350]" role="alert">{signOutError}</p>}
        </div>
      </section>

      <section className="mb-8 max-w-xl space-y-3">
        <h2 className="text-sm uppercase tracking-wider text-helios-dim">Startup &amp; SOLIDWORKS</h2>
        <p className="text-xs text-helios-dim">
          Keep Helios running in the background (system tray) so the SOLIDWORKS
          add-in stays connected and the vault stays in sync. Closing the window
          hides it to the tray; quit from the tray icon.
        </p>
        <div className="rounded border border-helios-line bg-helios-base p-4 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-helios-dim">
              Launch at login and the close-button behaviour moved to the app-wide Settings.
            </span>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("helios:open-settings", { detail: "general" }))}
              className="shrink-0 rounded border border-helios-line px-3 py-1.5 text-xs text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
            >
              Open Settings
            </button>
          </div>
          <div className="mt-3 border-t border-helios-line pt-3">
            <p className="mb-2 text-xs text-helios-dim">
              Installs the &ldquo;Helios Vault&rdquo; add-in into SOLIDWORKS <em>and</em> the
              File&nbsp;Explorer vault icon overlays. Helios registers the right-click menu
              + info-tips automatically on first run; use this to (re)install or repair, and
              to enable the Explorer icon overlays. It prompts for admin (the machine-wide
              entries SOLIDWORKS and the overlays need it).
            </p>
            <button
              type="button"
              onClick={() => void installAddin()}
              disabled={provisioning}
              className="rounded border border-helios-line px-3 py-1.5 text-xs text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50"
            >
              {provisioning ? "Installing…" : "Install / repair Helios integrations"}
            </button>
            {provisionMsg && <p className="mt-2 text-xs text-helios-dim">{provisionMsg}</p>}
          </div>
        </div>
      </section>

      <section className="mb-8 max-w-xl space-y-3">
        <h2 className="text-sm uppercase tracking-wider text-helios-dim">Helios folder</h2>
        <p className="text-xs text-helios-dim">
          Pick one folder on this machine — Helios will create a subfolder named after
          each vault inside it (e.g. <code className="font-mono-num">SDM26/</code>,{" "}
          <code className="font-mono-num">SDM27/</code>) and sync each vault into its own
          subfolder. The vaults stay isolated; you keep one tidy parent directory.
        </p>
        <div className="rounded border border-helios-line bg-helios-base p-4 text-sm">
          {root ? (
            <>
              <div className="mb-2 break-all font-mono-num text-xs text-helios-text">{root}</div>
              {vaults.length > 0 && (
                <div className="mb-3 space-y-1 rounded border border-helios-line bg-helios-panel/40 p-2">
                  <div className="mb-1 text-[10px] uppercase tracking-wider text-helios-dim">
                    Each vault syncs into
                  </div>
                  {vaults.map((v) => (
                    <div key={v.id} className="flex items-baseline gap-2 text-[11px]">
                      <span className="w-16 shrink-0 truncate text-helios-text" title={v.name}>{v.name}</span>
                      <span className="truncate font-mono-num text-helios-dim">
                        {root.replace(/\/+$/, "")}/{sanitizeVaultName(v.name)}/
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="rounded border border-helios-line px-3 py-1 text-xs text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
                >
                  Change folder
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="rounded border border-helios-line px-3 py-1 text-xs text-helios-dim hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
                >
                  Clear
                </button>
              </div>
              {confirmClear && (
                <ConfirmDialog
                  title="Clear the Helios folder?"
                  body={`Helios forgets this folder on this ${DEVICE_NOUN}, for every vault (they all sync inside it). Files already on disk are left alone, but syncing stops until you pick a folder again.`}
                  confirmLabel="Clear folder"
                  confirmTone="danger"
                  cancelLabel="Keep it"
                  onConfirm={() => clear()}
                  onClose={() => setConfirmClear(false)}
                />
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={handlePickFolder}
              className="rounded bg-asu-gold px-3 py-1.5 text-xs text-helios-on-gold hover:bg-asu-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
            >
              Pick Helios folder
            </button>
          )}
          {pickError && <p className="mt-2 text-xs text-[#EF5350]">{pickError}</p>}
        </div>
      </section>

      {isVaultAdmin && activeVault && <AssemblyAlertSettings key={activeVault.id} vault={activeVault} />}
      {isVaultAdmin && activeVault && <ArchiveVaultSettings key={activeVault.id} vault={activeVault} />}

      {activeVault && <LeaveOutSettings key={`l${activeVault.id}`} vault={activeVault} admin={!!isVaultAdmin} />}

      <section className="max-w-xl space-y-3">
        <h2 className="text-sm uppercase tracking-wider text-helios-dim">
          Download mode for {vaultLabel}
        </h2>
        <p className="text-xs text-helios-dim">
          <span className="text-helios-text">Auto</span> mirrors every file in this vault to your
          local folder in the background. <span className="text-helios-text">Manual</span> shows
          the file list but only downloads bytes when you click Download on a row — useful when
          you can't open the file types in this vault on your machine (e.g. SolidWorks parts on a {DEVICE_NOUN}).
        </p>
        <div className="rounded border border-helios-line bg-helios-base p-4 text-sm">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("auto")}
              disabled={!activeVaultId}
              aria-pressed={mode === "auto"}
              className={
                "rounded px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50 " +
                (mode === "auto"
                  ? "bg-asu-gold text-helios-on-gold"
                  : "border border-helios-line text-helios-dim hover:bg-helios-line hover:text-helios-text")
              }
            >
              Auto — download everything not left out
            </button>
            <button
              type="button"
              onClick={() => setMode("manual")}
              disabled={!activeVaultId}
              aria-pressed={mode === "manual"}
              className={
                "rounded px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50 " +
                (mode === "manual"
                  ? "bg-asu-gold text-helios-on-gold"
                  : "border border-helios-line text-helios-dim hover:bg-helios-line hover:text-helios-text")
              }
            >
              Manual — download on click
            </button>
          </div>
          {!activeVaultId && (
            <p className="mt-2 text-xs text-helios-dim">Select a vault to change its download mode.</p>
          )}
          {activeVault?.archived && (
            <p className="mt-2 text-xs text-asu-gold">
              {activeVault.name} is archived, so it downloads on click whichever you pick here.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
