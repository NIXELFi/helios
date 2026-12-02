import "./notices.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { IconBell, IconShoppingBag } from "@tabler/icons-react";
import { Button, Command, Face, Icon, cx, dateText, openPopover, useLate } from "../kit";
import { fetchNotifications, markNotificationsRead, type Notification } from "../../modules/purchasing/lib/api";
import { useShell } from "./context";
import { useNoticeSources, type Notice, type NoticeSource } from "./status";

/* The shell polls Agora's unread count once a minute. Marking read is true at once on the server,
   so the old number is not shown again until the next poll says something else. */
let acked: number | null = null;
const subs = new Set<() => void>();
const ack = (n: number | null) => {
  acked = n;
  for (const s of subs) s();
};
const useAcked = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => acked,
    () => acked,
  );
/** Pure: what the bell counts. A module that lists its own Agora notices is not counted twice. */
export function unreadCount(sources: readonly NoticeSource[], agoraUnread: number, ackedAt: number | null): number {
  const listed = sources.reduce((n, x) => n + x.notices.filter((i) => i.unread).length, 0);
  const agora = sources.some((x) => x.id === "agora") || ackedAt === agoraUnread ? 0 : agoraUnread;
  return listed + agora;
}

export function BellButton() {
  const { s } = useShell();
  const sources = useNoticeSources();
  const ackedAt = useAcked();
  useEffect(() => {
    if (acked !== null && s.agoraUnread !== acked) ack(null);
  }, [s.agoraUnread]);
  if (!s.user || s.noOrgAccess) return null;
  const unread = unreadCount(sources, s.agoraUnread, ackedAt);
  return (
    <button type="button" className="nx-tb" data-t="bell" aria-haspopup="true" aria-label={unread ? `Notifications, ${unread} new` : "Notifications"} data-tip={unread ? `Notifications, ${unread} new` : "Notifications"} onClick={(e) => openPopover(e.currentTarget, (close) => <NoticePanel close={close} />, { label: "Notifications", width: 380 })}>
      <Icon as={IconBell} />
      {unread > 0 && <i className="nx-dot" />}
    </button>
  );
}

/** Agora's own list, read when somebody looks and only until the module publishes it itself. */
function useAgoraNotices(want: boolean): { source: NoticeSource | null; loading: boolean; error: string | null; retry: () => void } {
  const { s, open } = useShell();
  const [rows, setRows] = useState<Notification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const client = s.client;
  useEffect(() => {
    if (!want || !client) return;
    let on = true;
    setError(null);
    fetchNotifications(client).then((r) => on && setRows(r), (e: unknown) => on && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      on = false;
    };
  }, [want, client, tick]);
  const source: NoticeSource | null = rows && {
    id: "agora", label: "Agora",
    notices: [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30).map((n): Notice => ({
      id: String(n.id), text: n.message, at: new Date(n.created_at), unread: n.read_at === null, picture: <Icon as={IconShoppingBag} size={18} />,
      open: () => open("agora", n.item_id ? { item: n.item_id } : undefined),
    })),
    markRead: () => {
      if (!client) return;
      markNotificationsRead(client).then(() => {
        ack(s.agoraUnread);
        setTick((t) => t + 1);
      }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    },
  };
  return { source, loading: want && !rows && !error, error, retry: () => setTick((t) => t + 1) };
}

function NoticePanel({ close }: { close: () => void }) {
  const published = useNoticeSources();
  const own = !published.some((x) => x.id === "agora");
  const agora = useAgoraNotices(own);
  const slow = useLate(agora.loading);
  const sources = own && agora.source ? [agora.source, ...published] : [...published];
  const shown = sources.filter((x) => x.notices.length > 0 || x.more);
  const unread = sources.filter((x) => x.markRead && x.notices.some((n) => n.unread));
  return (
    <div className="nx-noticepop">
      <div className="nx-pghead">
        <h2 className="nx-h-pane">Notifications</h2>
        {unread.length > 1 && <Command onClick={() => unread.forEach((x) => x.markRead!())}>Mark all read</Command>}
      </div>
      {shown.length === 0 && !agora.loading && !agora.error && <p className="nx-q">Nothing yet.</p>}
      {slow && <p className="nx-q">Reading Agora</p>}
      {agora.error && <p className="nx-q">Agora could not be read. <Command onClick={agora.retry}>Try again</Command></p>}
      <div className="nx-scroll nx-poplist">
        {shown.map((src) => (
          <section key={src.id}>
            <div className="nx-pghead">
              <h3 className="nx-pg">{src.label}{src.scope ? <span className="nx-q nx-s12"> {src.scope}</span> : null}</h3>
              {src.markRead && src.notices.some((n) => n.unread) && <Command onClick={src.markRead}>Mark read</Command>}
            </div>
            {src.notices.slice(0, 50).map((n) => (
              <div key={n.id} className="nx-nitem">
                <button type="button" className={cx("nx-nrow", n.unread && "nx-unread")} aria-label={`${n.unread ? "New. " : ""}${n.text}${n.detail ? `. ${n.detail}` : ""}`} onClick={() => { if (!n.open) return; if (n.unread) n.read?.(); n.open(); close(); }} aria-disabled={n.open ? undefined : true}>
                  {n.person ? <Face name={n.person} size={24} /> : n.picture ? <span className="nx-npic nx-nicon">{n.picture}</span> : null}
                  <span className="nx-nbody">
                    {n.text}
                    <span className="nx-q nx-s12">{[n.detail, n.at ? dateText(n.at, { time: true }) : null].filter(Boolean).join(", ")}</span>
                  </span>
                  {n.unread && <i className="nx-ndot" aria-hidden />}
                </button>
                {n.action && <Button small onClick={n.action.run}>{n.action.label}</Button>}
              </div>
            ))}
            {src.more && <Command onClick={() => { src.more!.open(); close(); }}>{src.more.text}</Command>}
          </section>
        ))}
      </div>
    </div>
  );
}
