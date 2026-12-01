import { IconAlertTriangle, IconDatabase, IconFolder, IconSettings, IconTrash, IconUsers } from "@tabler/icons-react";
import { Mark, type MenuItem } from "../kit";
import { ModulePlaces, Place, PlaceHead } from "../shell";
import { useBrowser } from "./ctx";
import { DRAG_TYPE } from "./ListPane";
import { leftFolder } from "./leftOut";
import { folderMenu } from "./menus";
import { usePlaceCounts } from "./useRows";

/** Places, never the tree: the tree is the list itself. */
export function Places({ vaultMenu, onMoveDrop }: { vaultMenu: () => MenuItem[]; onMoveDrop: (ids: string[], to: string | null) => void }) {
  const b = useBrowser();
  const { v, place } = b;
  const n = usePlaceCounts(v);
  const on = (k: string) => place.kind === k;
  const drop = (to: string | null) => (v.perms.isVaultAdmin ? (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    try {
      onMoveDrop(JSON.parse(raw) as string[], to);
    } catch { /* not ours */ }
  } : undefined);
  const pins = b.pins.map((id) => v.folderById.get(id)).filter((f): f is NonNullable<typeof f> => !!f);
  const inPin = place.kind === "folder" && place.folderId !== null && pins.some((p) => p.id === place.folderId);
  return (
    <ModulePlaces label="Vault">
      <Place label="Checked out by you" lead={<Mark name="gold" />} count={v.locks === null ? null : n.yours} current={on("yours")} onOpen={() => b.go({ kind: "yours" })} testId="place-yours" />
      {(n.differs > 0 || on("differs")) && <Place label="Needs attention" icon={IconAlertTriangle} count={n.differs} current={on("differs")} onOpen={() => b.go({ kind: "differs" })} testId="place-differs" />}
      {(n.newer > 0 || on("newer")) && <Place label="Updates available" lead={<Mark name="newer" />} count={n.newer} current={on("newer")} onOpen={() => b.go({ kind: "newer" })} />}
      {pins.length > 0 && <PlaceHead>Pinned</PlaceHead>}
      {pins.map((f) => <Place key={f.id} label={f.name} icon={IconFolder} lead={leftFolder(v, f.id) ? <Mark name="leftout" title="Not synced" /> : undefined} current={place.kind === "folder" && place.folderId === f.id} onOpen={() => b.openFolder(f.id)} menu={() => folderMenu(b, f)} onDrop={drop(f.id)} />)}
      {pins.length > 0 && <PlaceHead>Vault</PlaceHead>}
      <Place label={v.vault?.name ?? "Vault"} icon={IconDatabase} current={place.kind === "folder" && !inPin} onOpen={() => b.openFolder(null)} menu={vaultMenu} onDrop={drop(null)} testId="place-vault" />
      <Place label="All check-outs" icon={IconUsers} current={on("everyone")} onOpen={() => b.go({ kind: "everyone" })} />
      {(n.deleted > 0 || on("deleted")) && <Place label="Deleted" icon={IconTrash} count={n.deleted} current={on("deleted")} onOpen={() => b.go({ kind: "deleted" })} testId="place-deleted" />}
      <Place label="Vault settings" icon={IconSettings} current={on("settings")} onOpen={() => b.go({ kind: "settings" })} testId="place-settings" />
    </ModulePlaces>
  );
}
