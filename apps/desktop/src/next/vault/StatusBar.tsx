import { useMemo } from "react";
import { Command, Mark, type MarkName } from "../kit";
import type { FolderId, VaultFile } from "../../modules/vault/data/types";
import { useBrowser } from "./ctx";
import { SyncSwitch } from "./SyncSwitch";
import { leftFolder } from "./leftOut";
import { getsOf } from "./menus";
import { bytesOf } from "./rows";
import { hasEdits, isDanger } from "./state";

export interface Totals {
  current: number;
  newer: VaultFile[];
  missing: VaultFile[];
  needs: number;
  mine: number;
  edited: number;
  others: number;
  asking: boolean;
}

/** What a folder adds up to, with everything below it. */
export function totalsOf(files: readonly VaultFile[], stateOf: (id: string) => import("./state").FileState | undefined): Totals {
  const t: Totals = { current: 0, newer: [], missing: [], needs: 0, mine: 0, edited: 0, others: 0, asking: false };
  for (const f of files) {
    const s = stateOf(f.id);
    if (!s) continue;
    if (s.here === "current") t.current++;
    if (s.here === "behind") t.newer.push(f);
    if (s.here === "notHere" && f.latest) t.missing.push(f);
    if (isDanger(s)) t.needs++;
    if (s.who === "me") {
      t.mine++;
      if (hasEdits(s)) t.edited++;
    }
    if (s.who === "other") t.others++;
    if (s.here === "reading" || s.who === "asking") t.asking = true;
  }
  return t;
}

const num = (n: number) => n.toLocaleString("en-US");

/** One line over the list: where this folder stands, and the next thing to do about it. */
export function StatusBar({ files, folder }: { files: readonly VaultFile[]; folder: FolderId | null }) {
  const b = useBrowser();
  const { v } = b;
  const t = useMemo(() => totalsOf(files, (id) => v.states.get(id)), [files, v.states]);
  const test = v.leaveOut?.test;
  // Auto sync is for the whole vault, whichever folder is open.
  const gets = useMemo(() => {
    if (v.mode === "auto") return null;
    const all = (v.files ?? []).filter((f) => { const h = v.states.get(f.id)?.here; return (h === "behind" || (h === "notHere" && f.latest)) && !test?.(f); });
    return { files: all.length, bytes: bytesOf(all) };
  }, [v.mode, v.files, v.states, test]);
  const name = (folder ? v.folderById.get(folder)?.name : v.vault?.name) ?? null;
  const asked = leftFolder(v, folder) !== null;
  const updates = getsOf(b, t.newer, name, 20, asked);
  const missing = getsOf(b, t.missing, name, 20, asked);
  const item = (mark: MarkName, text: string, act?: { label: string; run: () => void; why?: string | null }, tone?: string, more?: boolean) => (
    <span className={more ? "nx-vault-stat nx-vault-statmore" : "nx-vault-stat"} key={text}>
      <Mark name={mark} />
      <span className={tone}>{text}</span>
      {act && <Command why={act.why} onClick={act.run}>{act.label}</Command>}
    </span>
  );
  if (!files.length) return null;
  const allHere = t.current > 0 && !t.newer.length && !t.missing.length && !t.needs && !t.asking;
  return (
    <div className="nx-vault-status" role="group" aria-label="Where this folder stands" data-t="vault-status">
      {t.asking && item("ask", "Looking")}
      {t.needs > 0 && item("loose", `${num(t.needs)} need${t.needs === 1 ? "s" : ""} attention`, { label: "Show", run: () => b.go({ kind: "differs" }) }, "nx-danger nx-b5")}
      {t.newer.length > 0 && item("newer", updates.left.length ? `${num(t.newer.length)} update${t.newer.length === 1 ? "" : "s"}, ${num(updates.left.length)} left out` : `${num(t.newer.length)} update${t.newer.length === 1 ? "" : "s"} available`, updates.act ?? updates.leftAct ?? undefined)}
      {t.mine > 0 && item("gold", `${num(t.mine)} checked out by you${t.edited ? `, ${num(t.edited)} edited` : ""}`, { label: "Show", run: () => b.go({ kind: "yours" }) })}
      {t.others > 0 && item("blocked", `${num(t.others)} by others`, { label: "Show", run: () => b.go({ kind: "everyone" }) }, undefined, true)}
      {t.missing.length > 0 && item("cloud", `${num(t.missing.length)} not downloaded${missing.left.length ? `, ${num(missing.left.length)} left out` : ""}`, asked ? undefined : missing.act ?? missing.leftAct ?? undefined, undefined, true)}
      {item("check", allHere ? `All ${num(t.current)} up to date` : `${num(t.current)} up to date`)}
      {v.vault && <span className="nx-vault-statmode"><SyncSwitch vault={v.vault} why={v.root ? null : "Choose the Helios folder first"} gets={gets} /></span>}
    </div>
  );
}
