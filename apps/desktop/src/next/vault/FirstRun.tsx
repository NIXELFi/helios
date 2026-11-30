import { useState } from "react";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { Button, RadioList, Sheet } from "../kit";
import { broadcastDownloadMode, type DownloadMode } from "../../modules/vault/data/useDownloadMode";
import { DEVICE_NOUN } from "../../lib/platform";
import type { VaultServices } from "./services/store";

const MODES = "helios.vault.downloadMode";
const WELCOMED = "helios.vault.downloadMode.welcomed";

export const welcomed = (): boolean => {
  try {
    return localStorage.getItem(WELCOMED) === "true";
  } catch {
    return true; // nowhere to remember the answer: do not ask every time
  }
};

/** One question, once per computer. It writes the same keys the classic look does. */
export function FirstRun({ v, onDone }: { v: VaultServices; onDone: () => void }) {
  const [mode, setMode] = useState<DownloadMode>("manual");
  const [err, setErr] = useState<string | null>(null);
  const save = (chosen: DownloadMode) => {
    try {
      const raw = JSON.parse(localStorage.getItem(MODES) ?? "{}") as Record<string, DownloadMode>;
      const next = { ...raw };
      for (const x of v.vaults) if (!(x.id in next)) next[x.id] = x.id === v.vaultId ? chosen : "manual";
      localStorage.setItem(MODES, JSON.stringify(next));
      localStorage.setItem(WELCOMED, "true");
      broadcastDownloadMode(next);
    } catch { /* private mode: asked again next time */ }
    onDone();
  };
  const pick = async () => {
    setErr(null);
    try {
      const p = await openDirDialog({ directory: true, multiple: false });
      if (typeof p === "string") v.setRoot(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Sheet
      title={`${v.vault?.name ?? "The vault"} on this ${DEVICE_NOUN}`}
      onClose={() => save("manual") /* Esc and the scrim are not a yes to Auto */}
      actions={<Button kind="filled" onClick={() => save(mode)}>Done</Button>}
    >
      <div className="nx-vault-first">
        <RadioList<DownloadMode>
          label="New versions"
          value={mode}
          onChange={setMode}
          options={[
            { id: "manual", label: "Ask me before getting files", note: "The list is all here. Bytes come when you get them." },
            { id: "auto", label: "Get new versions by itself", note: "Every file is kept on this computer. For a computer with SolidWorks." },
          ]}
        />
        <div className="nx-vault-firstfolder">
          <span>{v.root ? <>Files go in <span className="nx-seltext nx-vault-break">{v.root}</span></> : "Files need a folder on this computer."}</span>
          <Button onClick={() => void pick()}>{v.root ? "Change..." : "Choose folder..."}</Button>
        </div>
        {err && <p className="nx-danger">{err}</p>}
      </div>
    </Sheet>
  );
}
