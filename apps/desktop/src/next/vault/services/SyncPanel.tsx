import { useState } from "react";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { Button, Command, Icon, RadioList, dateText, plural, sizeText } from "../../kit";
import { useShell } from "../../shell";
import { IconX } from "@tabler/icons-react";
import { jobs, useRuns } from "./jobs";
import { dismissNotice, useNoticeList } from "./notices";
import { runText } from "./verbs";
import { refusal } from "../words";
import { getWhy } from "../guards";
import { useVaultServices, useVaultSync, type VaultServices } from "./store";
import { heldText } from "../../../modules/vault/data/useAutoAddDrafts";

const VERB: Record<string, string> = { checkout: "Checking out", checkin: "Checking in", cancel: "Giving back", getLatest: "Getting", delete: "Deleting", add: "Adding", restore: "Putting back", move: "Moving" };

/** Never up to date while the server has not said what some copies are. */
export function syncLine(v: Pick<VaultServices, "offlineSince" | "rootMissing" | "locks" | "mode" | "lookups" | "loadedAt">, st: { busy: boolean; totalTasks: number; completedTasks: number; lastRunAt: string | null; lastHeldBack?: number } | null | undefined): string {
  return v.offlineSince ? `Offline since ${dateText(v.offlineSince)}`
    : v.rootMissing ? "The Helios folder cannot be reached"
    : st?.busy ? (st.totalTasks ? `Getting ${st.completedTasks} of ${st.totalTasks}` : "Looking")
    : v.locks === null ? "Asking the vault"
    : v.lookups.failed ? `${plural(v.lookups.failed, "file")} could not be looked up`
    : v.lookups.waiting ? `Looking up ${plural(v.lookups.waiting, "file")}`
    : v.mode === "auto" && st?.lastRunAt ? `Up to date, ${st.lastHeldBack ? `${st.lastHeldBack} kept as ${st.lastHeldBack === 1 ? "it is" : "they are"}, ` : ""}${dateText(st.lastRunAt)}`
    : v.loadedAt ? `Read ${dateText(v.loadedAt)}` : "";
}
/** Why new files here are not added by themselves just now, or null. */
export function addStopped(v: Pick<VaultServices, "mode" | "unmatched" | "deletedFiles" | "deletedFolders" | "deletedError" | "perms">): string | null {
  if (v.mode !== "auto" || !v.perms.canEdit || !v.unmatched.length || (v.deletedFiles !== null && v.deletedFolders !== null)) return null;
  const n = v.unmatched.length === 1 ? "One new file is" : `${v.unmatched.length} new files are`;
  return v.deletedError ? `${n} not added yet: what is in Deleted could not be read, and adding one of those would bring it back for everyone.` : `${n} not added yet: what is in Deleted is still being read.`;
}

/** The one place that says what is moving, what stopped, and what this computer does by itself. */
export function SyncPanel({ close }: { close: () => void }) {
  const v = useVaultServices();
  const sync = useVaultSync();
  const runs = useRuns();
  const notices = useNoticeList();
  const { open } = useShell();
  if (!v) return null;
  const st = sync?.status;
  // Only what is still so: a Get may have brought it since.
  const failed = (st?.failedFiles ?? []).filter((f) => { const h = v.states.get(f.id)?.here; return h === "behind" || h === "notHere"; });
  const held = st?.heldBack ?? [];
  const live = runs.filter((r) => r.phase !== "done");
  const last = [...runs].reverse().find((r) => r.phase === "done" && r.result && (r.result.failedCount > 0 || r.result.stopped || (r.op === "getLatest" && r.result.outcomes.length > 0)));

  return (
    <div className="nx-vault-sync">
      <div className="nx-vault-syncline">
        <span className="nx-b6">{v.vault?.name ?? "Vault"}</span>
        <span className="nx-q">
          {syncLine(v, st)}
        </span>
      </div>

      {st?.busy && st.totalTasks > 0 && (
        <div className="nx-vault-moving">
          <progress max={Math.max(1, st.totalTasks)} value={st.completedTasks} aria-label="Files that arrived" />
          <span className="nx-q nx-s12 nx-num">{sizeText(st.completedBytes)} of {sizeText(st.totalBytes)}</span>
          {st.activeFiles.slice(0, 4).map((n, i) => <span key={i} className="nx-s12 nx-cut">{n}</span>)}
        </div>
      )}

      {v.mode === "auto" && !!st && !st.busy && held.length > 0 && (
        <div className="nx-vault-syncnote">
          <span>{held.length === 1 ? "One copy differs" : `${held.length} copies differ`} from the vault and may hold work, so {held.length === 1 ? "it is" : "they are"} kept: {held.slice(0, 3).map((f) => f.name).join(", ")}{held.length > 3 ? ` and ${held.length - 3} more` : ""}.</span>
          <Command testId="sync-kept" onClick={() => { close(); open("vault", held.length === 1 ? { kind: "file", fileId: held[0]!.id } : { kind: held.some((f) => v.states.get(f.id)?.here !== "behind") ? "differs" : "newer" }); }}>Show</Command>
        </div>
      )}

      {live.map((r) => (
        <div key={r.id} className="nx-vault-moving">
          <div className="nx-vault-syncline">
            <span>{r.stopping ? "Stopping. Files in hand finish first." : `${VERB[r.op]} ${r.progress?.done ?? 0} of ${r.ids.length}`}</span>
            {!r.stopping && ["checkout", "checkin", "cancel", "getLatest", "delete", "restore"].includes(r.op) && <Command onClick={() => jobs.stop(r.id)}>Stop</Command>}
          </div>
          <progress max={Math.max(1, r.ids.length)} value={r.progress?.done ?? 0} aria-label={VERB[r.op]} />
          {r.progress?.current && <span className="nx-q nx-s12 nx-cut">{r.progress.current}</span>}
        </div>
      ))}

      {last && (
        <div className="nx-vault-syncnote">
          <span>{runText(last)}</span>
          {last.result!.outcomes.filter((o) => o.kind === "failed" || last.op === "getLatest").slice(0, 3).map((o) => <span key={o.id} className="nx-q nx-s12">{o.name}: {refusal(o.reason, o.name)}</span>)}
        </div>
      )}

      {v.lookups.failed > 0 && (
        <div className="nx-vault-syncnote">
          <span>The server did not say which versions {v.lookups.failed === 1 ? "one copy is" : `${v.lookups.failed} copies are`}. They are kept as they are, and asked about again by themselves.</span>
        </div>
      )}
      {addStopped(v) && (
        <div className="nx-vault-syncnote">
          <span>{addStopped(v)}</span>
          <Command onClick={v.refresh}>Try again</Command>
        </div>
      )}
      {v.autoAdd.held && (
        <div className="nx-vault-syncnote" data-testid="autoadd-held">
          <span className="nx-b5">{heldText(v.autoAdd.held)}</span>
          <span className="nx-q nx-s12 nx-vault-names">{v.autoAdd.held.names.join(", ")}{v.autoAdd.held.count > v.autoAdd.held.names.length ? ` and ${v.autoAdd.held.count - v.autoAdd.held.names.length} more` : ""}</span>
          <div className="nx-vault-syncline">
            <Button small onClick={v.autoAdd.addHeld}>{v.autoAdd.held.count === 1 ? "Add it" : `Add all ${v.autoAdd.held.count}`}</Button>
            <Command onClick={v.autoAdd.skipHeld}>Not these</Command>
          </div>
        </div>
      )}
      {st?.pausedOverBudget && (
        <div className="nx-vault-syncnote">
          <span>Getting files is paused. This computer got more than the whole vault one and a half times today, which usually means something is wrong.</span>
          <Button small onClick={() => sync!.resume()}>Continue today</Button>
        </div>
      )}
      {!!st?.repeatBlocked.length && (
        <div className="nx-vault-syncnote">
          <span>Not getting again today, after three times: {st.repeatBlocked.slice(0, 4).join(", ")}{st.repeatBlocked.length > 4 ? ` and ${st.repeatBlocked.length - 4} more` : ""}. A Get still works.</span>
        </div>
      )}
      {!!st && !st.busy && st.lastFailed > 0 && (
        <div className="nx-vault-syncnote">
          <span>{plural(st.lastFailed, "file")} did not arrive{failed.length ? `: ${failed.slice(0, 3).map((f) => f.name).join(", ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}` : ""}. Helios tries again by itself, later each time.</span>
          {failed.length > 0 && <Command why={getWhy(v)} testId="sync-again" onClick={() => void v.verbs.get(failed.map((f) => f.id))}>Try again</Command>}
        </div>
      )}

      {notices.map((n) => (
        <div key={n.id} className="nx-vault-syncnote">
          <div className="nx-vault-syncline">
            <span className={n.attention ? "nx-b5" : undefined}>{n.text}</span>
            <button type="button" className="nx-tb nx-notex" aria-label="Dismiss" data-tip="Dismiss" onClick={() => dismissNotice(n.id)}><Icon as={IconX} size={14} /></button>
          </div>
          {n.names && n.names.length > 0 && <span className="nx-q nx-s12 nx-vault-names">{n.names.slice(0, 5).join(", ")}{n.names.length > 5 ? ` and ${n.names.length - 5} more` : ""}</span>}
          {n.detail && <span className="nx-q nx-s12">{n.detail}</span>}
          {n.place !== undefined ? <Command onClick={() => { close(); open("vault", n.place); }}>{n.placeLabel ?? "Show"}</Command> : null}
        </div>
      ))}

      <Mode close={close} />
    </div>
  );
}

function Mode({ close }: { close: () => void }) {
  const v = useVaultServices()!;
  const { open } = useShell();
  const [err, setErr] = useState<string | null>(null);
  const pick = async () => {
    setErr(null);
    try {
      const p = await openDirDialog({ directory: true, multiple: false });
      if (typeof p === "string") v.setRoot(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  if (!v.root) {
    return (
      <div className="nx-vault-syncnote">
        <span>No Helios folder on this computer, so nothing can be got or checked in.</span>
        {err && <span className="nx-danger">{err}</span>}
        <Button small onClick={() => void pick()}>Choose folder...</Button>
      </div>
    );
  }
  return (
    <div className="nx-vault-mode">
      <RadioList
        label="New versions"
        value={v.mode}
        onChange={(m) => v.setMode(m as "auto" | "manual")}
        options={[
          { id: "auto", label: "Get new versions by itself", why: v.archived ? `${v.vault?.name} is archived` : undefined },
          { id: "manual", label: "Ask me before getting files" },
        ]}
      />
      <div className="nx-vault-syncacts">
        <Command onClick={v.refresh}>Look again</Command>
        <Command onClick={() => { close(); open("vault", { kind: "settings" }); }}>Vault settings</Command>
      </div>
    </div>
  );
}
