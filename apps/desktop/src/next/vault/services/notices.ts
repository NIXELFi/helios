/**
 * Ten channels of the shipped Vault in one list: local deletes, kept copies,
 * warnings after a check-in, failed adds, hook messages. Each is a sentence
 * about an object, with a way to it. Nothing here interrupts.
 */
import { useEffect, useMemo, useRef } from "react";
import { onLocalDeleteBlocked, onLocalDeletesPropagated, onReaperHeldBack } from "../../../modules/vault/data/local-delete-events";
import { onVaultWarning } from "../../../modules/vault/data/vault-warning-events";
import { vaultToasts } from "../../../modules/vault/data/toast";
import { osNotify } from "../../../modules/vault/data/notify";
import { useNotifications } from "../../../modules/vault/data/useNotifications";
import type { Notification } from "../../../modules/vault/lib/notifications";
import type { VaultId } from "../../../modules/vault/data/types";
import { firstName } from "../../kit";
import { usePublishNotices, useShell, type Notice, type NoticeSource } from "../../shell";
import { makeStore, useStore, type VaultServices } from "./store";

export interface VaultNotice {
  id: string;
  text: string;
  detail?: string;
  names?: string[];
  /** A dot on the sync button: somebody should read it. */
  attention?: boolean;
  place?: unknown;
  placeLabel?: string;
}

const store = makeStore<readonly VaultNotice[]>([]);
export const useNoticeList = (): readonly VaultNotice[] => useStore(store);
export const dismissNotice = (id: string): void => store.set(store.get().filter((n) => n.id !== id));

/** Same kind again adds names instead of a second notice. */
export function addNotice(n: VaultNotice): void {
  const old = store.get().find((x) => x.id === n.id);
  const names = old?.names || n.names ? [...new Set([...(old?.names ?? []), ...(n.names ?? [])])] : undefined;
  store.set([...store.get().filter((x) => x.id !== n.id), { ...n, names }].slice(-12));
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : many);
const clean = (s: string) => s.replace(/\s*[\u2013\u2014]\s*/g, ", ");

const WORD: Record<Notification["kind"], (who: string, file: string) => string> = {
  checked_in: (w, f) => `${w} checked in ${f}`,
  checked_out: (w, f) => `${w} checked out ${f}`,
  unlocked: (w, f) => `${w} gave back ${f}`,
  force_unlocked: (_w, f) => `The lock on ${f} was released`,
  deleted: (w, f) => `${w} deleted ${f}`,
  restored: (w, f) => `${w} put ${f} back`,
};

export function useVaultNotices(v: VaultServices, vaultId: VaultId | null): void {
  useEffect(() => {
    const un = [
      onLocalDeleteBlocked((names) => {
        addNotice({ id: "blocked", text: `${count(names.length, "A file", `${names.length} files`)} removed here ${count(names.length, "was", "were")} not checked out, so the vault's copy came back.`, detail: "Check a file out first to delete it.", names, attention: true });
        void osNotify("Helios Vault", names.length === 1
          ? `"${names[0]!}" was deleted locally but isn't checked out, so it was restored from the vault. Check out first to delete.`
          : `${names.length} files were missing locally and have been restored from the vault.`);
      }),
      onLocalDeletesPropagated((names) => {
        addNotice({ id: "propagated", text: `${count(names.length, "A file", `${names.length} files`)} deleted here moved to Deleted in the vault.`, names, attention: true, place: { kind: "deleted" }, placeLabel: "Show Deleted" });
        void osNotify("Helios Vault", names.length === 1 ? `"${names[0]!}" moved to Deleted.` : `${names.length} files moved to Deleted.`);
      }),
      onReaperHeldBack((names) => {
        addNotice({ id: "heldback", text: `${count(names.length, "A file", `${names.length} files`)} deleted in the vault ${count(names.length, "has", "have")} changes here. The copies on this computer were kept.`, names, attention: true });
        void osNotify("Helios Vault", names.length === 1
          ? `"${names[0]!}" was deleted in the vault but your local copy has unsaved changes, so it was kept on disk.`
          : `${names.length} files deleted in the vault had local changes, so they were kept on disk.`);
      }),
      onVaultWarning((w) => addNotice({ id: `warn:${w.title}`, text: clean(w.title), detail: clean(w.detail), attention: true })),
      vaultToasts.subscribe((items) => {
        for (const i of items) if (i.tone === "error") addNotice({ id: `t:${i.message}`, text: clean(i.message), attention: true });
      }),
    ];
    return () => {
      for (const u of un) u();
    };
  }, []);
  useEffect(() => store.set([]), [vaultId]);

  // A file that could not be added by itself says why, until it is.
  const fails = v.autoAdd.failures;
  useEffect(() => {
    if (!fails.length) return dismissNotice("autoadd");
    store.set(store.get().filter((n) => n.id !== "autoadd"));
    addNotice({ id: "autoadd", text: `${count(fails.length, "A new file was", `${fails.length} new files were`)} not added to the vault.`, names: fails.map((f) => f.name), detail: clean(fails[0]!.error), attention: true });
  }, [fails]);

  const { items, markAllRead, markRead } = useNotifications(vaultId ?? undefined, v.watched.watched, v.files ?? []);
  const { open } = useShell();
  const openRef = useRef(open);
  openRef.current = open;
  const { me, nameOf } = v;
  const source = useMemo<NoticeSource>(() => ({
    id: "vault",
    label: "Watched files",
    scope: "On this computer",
    markRead: markAllRead,
    notices: items
      // What you did yourself is not news.
      .filter((n) => n.actorId !== me)
      .map((n): Notice => {
        const who = n.actorId ? nameOf(n.actorId) : "Somebody";
        return {
          id: `vault:${n.id}`,
          text: WORD[n.kind](firstName(who), n.fileName),
          at: new Date(n.at),
          person: n.actorId ? who : null,
          unread: !n.read,
          read: () => markRead(n.id),
          open: () => openRef.current("vault", n.kind === "deleted" ? { kind: "deleted" } : { kind: "file", fileId: n.fileId }),
        };
      }),
  }), [items, markAllRead, markRead, me, nameOf]);
  usePublishNotices(source);
}
