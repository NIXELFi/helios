import { useState } from "react";
import { ConfirmDialog, Switch, plural, sizeText } from "../kit";
import { useDownloadMode } from "../../modules/vault/data/useDownloadMode";
import { DEVICE_NOUN } from "../../lib/platform";
import type { Vault } from "../../modules/vault/data/types";

/**
 * Auto sync of one vault, on or off. Off is at once; on says first what it does.
 * A vault syncs while it is the open one.
 */
export function SyncSwitch({ vault, label = true, gets, why }: { vault: Pick<Vault, "id" | "name" | "archived">; label?: boolean; /** What turning it on would bring now, when that is known. */ gets?: { files: number; bytes: number } | null; why?: string | null }) {
  const { mode, setMode } = useDownloadMode(vault.id);
  const [asking, setAsking] = useState(false);
  const no = why ?? (vault.archived ? `${vault.name} is archived: files come when you get them` : null);
  const on = mode === "auto" && !vault.archived;
  return (
    <>
      <span className="nx-vault-switch" data-t={`sync-${vault.id}`} data-tip={no ?? (on ? "On: Helios gets new versions by itself" : "Off: Helios gets a file when you ask for it")}>
        {label && <span>Auto sync</span>}
        <Switch checked={on} label={`Auto sync ${vault.name}`} why={no} onChange={(next) => { if (next) setAsking(true); else setMode("manual"); }} />
      </span>
      {asking && (
        <ConfirmDialog title={`Turn on auto sync for ${vault.name}?`} confirm="Turn on" cancel="Not now" onClose={() => setAsking(false)} onConfirm={() => { setMode("auto"); setAsking(false); }}>
          While {vault.name} is the open vault, Helios keeps every file of it that is not left out on this {DEVICE_NOUN}, and replaces older copies you have not edited.{gets && gets.files > 0 ? ` That is ${plural(gets.files, "file")} to get now, ${sizeText(gets.bytes)}.` : ""} What you have edited is not replaced.
        </ConfirmDialog>
      )}
    </>
  );
}
