import { useState } from "react";
import { IconCheck, IconClipboard, IconFileDownload, IconFileImport, IconSettings, IconTerminal2, IconWall, type TablerIcon } from "@tabler/icons-react";
import { permissionDiff } from "../../modules/marketplace/publish/permissionDiff";
import { useInstall, useUninstall } from "../../modules/marketplace/data/useMarketplace";
import { Button, Checkbox, ConfirmDialog, Icon, Mark, Sheet, buttonOrder } from "../kit";
import { useBusy } from "../shell";
import { permWords, say, type Item } from "./model";
import { closeSession, useMarket } from "./store";

const ICON: Record<string, TablerIcon> = { "file.read": IconFileImport, "file.write": IconFileDownload, "clipboard.write": IconClipboard, storage: IconSettings, "engine:matlab": IconTerminal2 };

/** What a plugin may do, in words. `fresh` marks what it did not have before. */
export function Permissions({ keys, fresh, detail }: { keys: readonly string[]; fresh?: readonly string[]; detail?: boolean }) {
  const w = permWords(keys);
  if (!w.length) return <div className="nx-store-perm"><Icon as={IconWall} /><span><span>Draws and computes, nothing else</span>{detail && <span className="nx-q nx-s12">It cannot open your files, the vault, the network or other plugins.</span>}</span></div>;
  return (
    <ul className="nx-store-perms">
      {w.map((p) => (
        <li key={p.key} className="nx-store-perm">
          {p.high ? <Mark name="loose" title="Outside the sandbox" /> : <Icon as={ICON[p.key] ?? IconCheck} />}
          <span><span className={p.high ? "nx-danger nx-b5" : fresh?.includes(p.key) ? "nx-b6" : undefined}>{p.short}{fresh?.includes(p.key) ? ", new" : ""}</span>{detail && <span className="nx-q nx-s12">{p.long}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Asked before every install and every update. Nothing is installed without it. */
export function ConsentSheet({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => void }) {
  const m = useMarket();
  const { install, installing } = useInstall();
  const [error, setError] = useState<string | null>(null);
  useBusy(`market:install:${item.id}`, installing ? `${item.name} is being installed` : null);
  const before = m?.rows?.find((r) => r.plugin_id === item.id && !r.is_preview)?.permissions ?? null;
  const update = item.installed !== null && !item.preview;
  const diff = permissionDiff(update ? before : null, item.permissions);
  const high = permWords(item.permissions).some((p) => p.high);
  const go = async () => {
    if (!item.version || installing) return;
    setError(null);
    try {
      await install({ id: item.id, version: item.version });
      // The old bytes must not keep running under the new number.
      closeSession(item.id);
      m?.refetch();
      onDone();
      onClose();
    } catch (e) {
      setError(say(e));
      m?.refetch();
    }
  };
  const yes = <Button key="y" busy={installing} onClick={() => void go()} testId="install-confirm">{update ? "Update" : high ? "Install anyway" : item.permissions.length ? "Install with these permissions" : "Install"}</Button>;
  const no = <Button key="n" why={installing ? "It is being installed." : null} onClick={onClose}>Not now</Button>;
  return (
    <Sheet title={`${update ? "Update" : "Install"} ${item.name} ${item.version ?? ""}`} onClose={() => !installing && onClose()} actions={buttonOrder(yes, no)}>
      <div className="nx-store-consent">
        <p>{update ? `From ${item.team ?? "the team"}. You have ${item.installed}.` : `From ${item.team ?? "the team"}. A reviewer approved this version.`}{update && (diff.added.length ? " It asks for more than the one you have." : " It asks for nothing new.")}</p>
        {high && <p className="nx-danger nx-b5">It runs programs on this computer, outside the sandbox, with everything you can do here.</p>}
        <div><h3 className="nx-b6">What it can do</h3><Permissions keys={item.permissions} fresh={update ? diff.added : undefined} detail /></div>
        {item.permissions.length > 0 && <p className="nx-q nx-s12">It cannot reach the network, the vault or other plugins.</p>}
        {installing && <p className="nx-q" role="status">Getting it, then checking its signature.</p>}
        {error && <p className="nx-danger" role="alert">Not installed. {error}</p>}
      </div>
    </Sheet>
  );
}

/** Taking it off this computer. What it saved can stay. */
export function RemoveDialog({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => void }) {
  const m = useMarket();
  const { uninstall, removing } = useUninstall();
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setError(null);
    try {
      // A test run keeps what the plugin saved: it may be a real install's.
      await uninstall(item.id, { keepData: keep || item.preview });
      m?.forget(item.id);
      closeSession(item.id);
      m?.refetch();
      onDone();
      onClose();
    } catch (e) {
      setError(say(e));
    }
  };
  const saves = item.permissions.includes("storage") && !item.preview;
  return (
    <ConfirmDialog title={item.preview ? `Remove the preview of ${item.name}` : `Remove ${item.name}`} confirm={saves && !keep ? "Remove it and its settings" : "Remove"} destructive busy={removing} error={error && `Not removed. ${error}`} onConfirm={() => void go()} onClose={onClose}>
      <p>It leaves this computer and your account. {item.preview ? "What it saved stays." : item.hasApproved && item.installedStatus !== "yanked" ? "You can install it again." : "It is no longer offered, so you cannot install it again."}</p>
      {saves && <p className="nx-store-keep"><Checkbox checked={keep} onChange={setKeep}>Keep the settings it saved</Checkbox></p>}
    </ConfirmDialog>
  );
}
