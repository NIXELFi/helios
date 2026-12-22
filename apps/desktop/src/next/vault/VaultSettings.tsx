/** The Vault page of Settings, and a place of its own inside Vault. Works with or without the engine up. */
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { Button, Checkbox, Command, ConfirmDialog, Popup, Section, TextField, plural } from "../kit";
import { IS_WINDOWS, DEVICE_NOUN } from "../../lib/platform";
import { useActiveVault } from "../../modules/vault/data/useActiveVault";
import { useVaultFolder, sanitizeVaultName } from "../../modules/vault/data/useVaultFolder";
import { useIsVaultAdmin } from "../../modules/vault/data/useVaultRole";
import { useAssemblyAlert } from "../../modules/vault/data/useAssemblyAlert";
import { useSetVaultArchived } from "../../modules/vault/data/useSetVaultArchived";
import type { Vault } from "../../modules/vault/data/types";
import { ReadRefs } from "./ReadRefs";
import { SyncSwitch } from "./SyncSwitch";
import { LeaveOutSettings } from "./LeaveOutSettings";
import { useVaultServices } from "./services";
import { isAssembly } from "./state";
import { byName } from "./rows";
import "./vault.css";

export function VaultSettings() {
  const { activeVault, activeVaultId, vaults } = useActiveVault();
  const { root, setRoot, clear } = useVaultFolder({ vaultName: activeVault?.name ?? null });
  const admin = useIsVaultAdmin(activeVaultId ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [addin, setAddin] = useState<{ busy: boolean; text: string | null; bad?: boolean }>({ busy: false, text: null });

  const pick = async () => {
    setErr(null);
    try {
      const p = await openDirDialog({ directory: true, multiple: false });
      if (typeof p === "string") setRoot(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const install = async () => {
    setAddin({ busy: true, text: null });
    try {
      await invoke("provision_sw_addin");
      setAddin({ busy: false, text: "Installed. Restart SolidWorks for the add-in, and sign out and in again for the marks in Explorer." });
    } catch (e) {
      setAddin({ busy: false, bad: true, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="nx-vault-settings">
      <Section title="Helios folder">
        <p className="nx-q">One folder on this {DEVICE_NOUN}. Each vault gets its own folder inside it.</p>
        {root ? (
          <>
            <p className="nx-seltext nx-vault-break">{root}</p>
            {vaults.length > 0 && (
              <ul className="nx-vault-paths">
                {vaults.map((x) => <li key={x.id}><span className="nx-cut">{x.name}</span><span className="nx-q nx-seltext nx-vault-break">{root.replace(/\/+$/, "")}/{sanitizeVaultName(x.name)}</span></li>)}
              </ul>
            )}
            <div className="nx-actions"><Button onClick={() => void pick()}>Change...</Button><Button onClick={() => setAsking(true)}>Forget it...</Button></div>
          </>
        ) : (
          <div className="nx-actions"><Button onClick={() => void pick()}>Choose folder...</Button></div>
        )}
        {err && <p className="nx-danger">{err}</p>}
        {asking && (
          <ConfirmDialog title="Forget the Helios folder?" confirm="Forget it" cancel="Keep it" destructive onClose={() => setAsking(false)} onConfirm={() => { clear(); setAsking(false); }}>
            Helios forgets it on this {DEVICE_NOUN}, for {plural(vaults.length, "vault")}. The files stay where they are. Nothing is got or checked in until you choose a folder again.
          </ConfirmDialog>
        )}
      </Section>

<Section title="Auto sync">
        <p className="nx-q">On: Helios keeps every file of that vault, except what is left out, on this {DEVICE_NOUN}. Off: files come when you get them. A vault syncs while it is the open one.</p>
        <ul className="nx-vault-synclist">
          {[...vaults].sort((a, b) => Number(!!a.archived) - Number(!!b.archived)).map((x) => (
            <li key={x.id}>
              <span className="nx-cut">{x.name}{x.id === activeVaultId && <span className="nx-q"> open now</span>}{x.archived && <span className="nx-q"> archived</span>}</span>
              <SyncSwitch vault={x} label={false} why={root ? null : "Choose the Helios folder first"} />
            </li>
          ))}
        </ul>
      </Section>

      {activeVault && <LeaveOutSettings key={`l${activeVault.id}`} vault={activeVault} admin={!!admin} />}

      {IS_WINDOWS && (
        <Section title="SolidWorks and Explorer">
          <p className="nx-q">Installs the Helios add-in in SolidWorks and the marks on files in Explorer. Windows asks for an administrator once.</p>
          <div className="nx-actions"><Button busy={addin.busy} onClick={() => void install()}>Install or repair</Button></div>
          {addin.text && <p className={addin.bad ? "nx-danger" : "nx-q"}>{addin.text}</p>}
        </Section>
      )}

      {admin && activeVault && <Alert key={`a${activeVault.id}`} vault={activeVault} />}
      {admin && <ReadRefs />}
      {admin && activeVault && <Archive key={`r${activeVault.id}`} vault={activeVault} />}
    </div>
  );
}

function Alert({ vault }: { vault: Vault }) {
  const { data, loadError, saving, saveError, save } = useAssemblyAlert(vault.id);
  const v = useVaultServices();
  // Only what was changed here and not saved: null shows what was loaded, so
  // reading it again never overwrites an edit.
  const [onEdit, setOn] = useState<boolean | null>(null);
  const [fileEdit, setFileId] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [saved, setSaved] = useState(false);
  const on = onEdit ?? data?.enabled ?? false;
  const fileId = fileEdit ?? data?.file_id ?? vault.spotlight_file_id ?? null;
  const send = async () => {
    if (!(await save({ enabled: on, fileId, webhookUrl: url }))) return;
    // An edit made during the save is still unsaved.
    setOn((x) => (x === on ? null : x));
    setFileId((x) => (x === fileId ? null : x));
    setUrl((x) => (x === url ? "" : x));
    setSaved(true);
  };
  const files = (v?.files ?? []).filter((f) => isAssembly(f.name) || f.id === fileId).sort(byName).slice(0, 800);
  const opts = files.map((f) => ({ id: f.id, label: f.name }));
  if (fileId && !opts.some((o) => o.id === fileId) && data?.file_name) opts.unshift({ id: fileId, label: data.file_name });
  const touch = <T,>(set: (x: T) => void) => (x: T) => { setSaved(false); set(x); };
  return (
    <Section title={`Slack line for ${vault.name}`}>
      <p className="nx-q">Says in a Slack channel who checked out the master assembly. For everyone on this vault.</p>
      {loadError ? <p className="nx-danger">{loadError.message}</p> : !data ? <p className="nx-q">Reading</p> : (
        <div className="nx-vault-form">
          <Checkbox checked={on} onChange={touch(setOn)}>Send it</Checkbox>
          <label><span className="nx-q">Assembly</span><Popup label="Assembly" value={fileId} options={opts} onChange={touch(setFileId)} placeholder="Choose an assembly" width="100%" /></label>
          <label><span className="nx-q">Slack webhook</span><TextField value={url} onChange={touch(setUrl)} type="password" autoComplete="off" placeholder={data.has_webhook ? "Saved. Paste a new one to replace it." : "https://hooks.slack.com/..."} label="Slack webhook" /></label>
          <div className="nx-actions">
            <Button busy={saving} onClick={() => void send()}>Save</Button>
            {saved && !saveError && <span className="nx-q">Saved.</span>}
          </div>
          {saveError && <p className="nx-danger">{saveError.message}</p>}
        </div>
      )}
    </Section>
  );
}

function Archive({ vault }: { vault: Vault }) {
  const { run, saving, error } = useSetVaultArchived();
  const [asking, setAsking] = useState(false);
  const archived = vault.archived === true;
  return (
    <Section title={`Archive ${vault.name}`}>
      <p className="nx-q">For a car of a past year. Nobody's Helios gets its files by itself. Everyone can still look and get what they need, and what they have stays.</p>
      <div className="nx-actions">
        {archived ? <Command busy={saving} onClick={() => void run(vault.id, false)}>Make it active again</Command> : <Button busy={saving} onClick={() => setAsking(true)}>Archive...</Button>}
      </div>
      {error && <p className="nx-danger">{error}</p>}
      {asking && (
        <ConfirmDialog title={`Archive ${vault.name}?`} confirm="Archive" busy={saving} onClose={() => setAsking(false)} onConfirm={() => void run(vault.id, true).then((ok) => ok && setAsking(false))} error={error}>
          It stops getting files by itself on every computer of the team. You can make it active again.
        </ConfirmDialog>
      )}
    </Section>
  );
}
