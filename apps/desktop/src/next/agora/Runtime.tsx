import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBusy, useDocumentVisible, usePublishNotices, useShell, type NoticeSource } from "../shell";
import { userDisplayName } from "../../auth/AuthShell";
import { can, fetchDirectory, fetchSetting, markNotificationsRead } from "../../modules/purchasing/lib/api";
import { usePurchasing } from "../../modules/purchasing/lib/usePurchasing";
import { useFinance } from "../../modules/purchasing/finance/useFinance";
import type { ApprovalRule } from "../../modules/purchasing/lib/queue";
import { usePublishAgora } from "../today/data/useAgora";
import { putAgora, type AgoraServices } from "./services";
import { resetAct, useSaving } from "./act";
import { resetLost } from "./lost";
import { resetDrafts, useDraftsBusy } from "./drafts";
import { marksCount, resetBallot, useBallot } from "./votes/ballot";
import { noticeText } from "./model/words";

const STALE_MS = 5 * 60_000;

/** Mounted once while somebody is signed in. Polls only while Agora is on screen in a visible window. */
export default function Runtime({ onScreen, today }: { onScreen: boolean; today: boolean }) {
  const { s, open } = useShell();
  const client = s.client;
  const uid = s.user?.id ?? null;
  const visible = useDocumentVisible();
  const live = onScreen && visible;
  const { data: pur, loading, error: purError, read, reload: reloadPur, loadedAt: purAt } = usePurchasing(client, live);
  const books = can(pur.caps, "finance.view");
  const { data: fin, error: finError, reload: reloadFin, loadedAt: finAt } = useFinance(client, live, books);
  const reload = useCallback(async () => { await Promise.all([reloadPur(), reloadFin()]); }, [reloadPur, reloadFin]);

  const [rule, setRule] = useState<ApprovalRule>({ required: 2, selfCounts: false });
  const [taxPct, setTax] = useState<number | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    if (!client || purAt === null) return;
    let on = true;
    void Promise.all([fetchSetting(client, "approvals_required"), fetchSetting(client, "requester_counts_as_approver"), fetchSetting(client, "estimated_tax_percent")])
      .then(([n, self, tax]) => {
        if (!on) return;
        setRule({ required: Number(n) > 0 ? Number(n) : 2, selfCounts: self === "true" });
        setTax(tax && Number(tax) > 0 ? Number(tax) : null);
      }, () => {});
    void fetchDirectory(client).then((rows) => on && setNames(new Map(rows.map((r) => [r.id, r.name]))), () => {});
    return () => { on = false; };
    // once per sign in, after the first answer
  }, [client, purAt === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // The connection coming or going is worth a read: the lists say from when they are.
  useEffect(() => {
    if (!onScreen) return;
    const on = () => void reload();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", on); };
  }, [onScreen, reload]);

  // Today keeps a light eye on it without a poll of its own.
  const at = useRef(0);
  at.current = purAt ?? at.current;
  useEffect(() => { if (today && at.current && Date.now() - at.current > STALE_MS) void reloadPur(); }, [today, reloadPur]);
  const unreadSeen = useRef(s.agoraUnread);
  useEffect(() => {
    if (s.agoraUnread === unreadSeen.current) return;
    unreadSeen.current = s.agoraUnread;
    if (!live) void reloadPur();
  }, [s.agoraUnread, live, reloadPur]);

  const services = useMemo<AgoraServices | null>(() => {
    if (!client) return null;
    const c = pur.caps;
    const ask = pur.subteams.filter((x) => can(c, "purchasing.approve") || can(c, "purchasing.request", x.id));
    return {
      client, uid, me: userDisplayName(s.user) || s.user?.email || "exec",
      pur, purAt, purError, fin, finAt, finError, loading, read, reload, caps: c, rule, taxPct, names,
      can: {
        approve: can(c, "purchasing.approve"), order: can(c, "purchasing.order"), override: can(c, "purchasing.override"),
        books, editBooks: can(c, "finance.edit"), structure: can(c, "org.manage_structure"),
        ask, mine: pur.subteams.filter((x) => !!c?.bySubteam.get(x.id)?.has("purchasing.request")),
      },
      byId: new Map(pur.items.map((i) => [i.id, i])),
      off: purError && /fetch|network|load failed|offline/i.test(purError) ? "Needs the server" : null,
    };
  }, [client, uid, s.user, pur, purAt, purError, fin, finAt, finError, loading, read, reload, rule, taxPct, names, books]);
  useEffect(() => putAgora(services), [services]);
  useEffect(() => () => { putAgora(null); resetAct(); resetBallot(); resetLost(); resetDrafts(); }, [uid]);

  usePublishAgora(purAt !== null && pur.caps ? pur : null);

  const notices = useMemo<NoticeSource | null>(() => purAt === null ? null : {
    id: "agora", label: "Agora",
    notices: pur.notifications.slice(0, 30).map((n) => ({
      id: String(n.id), text: noticeText(n), at: new Date(n.created_at), unread: n.read_at === null,
      open: () => open("agora", n.item_id ? { item: n.item_id } : { place: "news" }),
    })),
    more: pur.notifications.length > 30 ? { text: "All of Agora's news", open: () => open("agora", { place: "news" }) } : null,
    markRead: () => { if (client) void markNotificationsRead(client).then(reloadPur, () => {}); },
  }, [pur.notifications, purAt, open, client, reloadPur]);
  usePublishNotices(notices);

  const saving = useSaving();
  useBusy("agora:save", saving.size ? "Agora is saving" : null);
  useDraftsBusy(services);
  const marks = marksCount(useBallot());
  useBusy("agora:ballot", marks ? `${marks} ${marks === 1 ? "vote is" : "votes are"} marked and not sent` : null);
  return null;
}
