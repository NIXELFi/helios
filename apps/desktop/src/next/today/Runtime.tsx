import { useEffect, useMemo, useState } from "react";
import { usePmStore } from "../../modules/pm/lib/pmStore";
import { readStored, writeStored } from "../kit";
import { assignPeople, usePublishNotices, useShell, type NoticeSource } from "../shell";
import { watchOpened } from "./data/local";
import { taskNotices } from "./model/notices";

const DAY = 86_400_000;
const KEY = (uid: string) => `helios.next.notices.pm.${uid}`;

/** Small things that run whatever is on screen: files opened here, and news about my tasks. Loads nothing. */
export default function Runtime({ uid }: { uid: string }) {
  const { open } = useShell();
  useEffect(() => watchOpened(uid), [uid]);
  const hydrated = usePmStore((s) => s.hydrated && s.currentUserId === uid);
  const tasks = usePmStore((s) => s.tasks);
  const comments = usePmStore((s) => s.comments);
  const activity = usePmStore((s) => s.activity);
  const users = usePmStore((s) => s.users);
  // People who sit together never share a fill.
  useEffect(() => {
    if (hydrated) assignPeople(users);
  }, [hydrated, users]);
  // First time: the last two days are new, the rest is history.
  const [readAt, setReadAt] = useState<number>(() => readStored<number>(KEY(uid), 0) || Date.now() - 2 * DAY);
  useEffect(() => setReadAt(readStored<number>(KEY(uid), 0) || Date.now() - 2 * DAY), [uid]);
  const source = useMemo<NoticeSource | null>(() => {
    if (!hydrated) return null;
    const list = taskNotices({ tasks, comments, activity, uid, nameOf: (id) => users.find((u) => u.id === id)?.name ?? null, since: new Date(Date.now() - 14 * DAY) });
    if (list.length === 0) return null;
    return {
      id: "pm", label: "Projects", scope: "read on this computer",
      notices: list.map((n) => ({ id: n.id, text: n.text, detail: n.detail, at: new Date(n.at), person: n.person, unread: new Date(n.at).getTime() > readAt, open: () => open("pm", { task: n.taskId }) })),
      markRead: () => {
        const at = Date.now();
        writeStored(KEY(uid), at);
        setReadAt(at);
      },
    };
  }, [hydrated, tasks, comments, activity, users, uid, readAt, open]);
  usePublishNotices(source);
  return null;
}
