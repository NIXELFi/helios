import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { IconCloudCheck, IconCloudOff, IconCloudPause, IconCloudQuestion, IconCloudExclamation } from "@tabler/icons-react";
import { Face, FaceStack, Pie, TextField, dateText, firstName, openPopover, plural, Icon } from "../kit";
import { IconSearch, IconUsers } from "@tabler/icons-react";
import { usePresenceRoster } from "../../shell/presenceStore";
import type { PresenceUser } from "../../shell/useHeliosPresence";
import { useShell } from "./context";
import { placeLabel } from "./places";
import { useSyncStatus, type SyncState } from "./status";

/* ---------- sync ---------- */

function syncLook(st: SyncState): { icon: JSX.Element; text: string | null; tip: string } {
  switch (st.kind) {
    case "idle":
      return { icon: <Icon as={IconCloudCheck} />, text: null, tip: st.at ? `Vault up to date, ${dateText(st.at)}` : "Vault up to date" };
    case "moving":
      return { icon: <Pie value={st.total ? st.done / st.total : null} />, text: st.text ?? `${st.done} of ${st.total}`, tip: st.text ?? `Getting ${plural(st.total, "file")}` };
    case "paused":
      return { icon: <Icon as={IconCloudPause} />, text: "Paused", tip: st.reason };
    case "offline":
      return { icon: <Icon as={IconCloudOff} />, text: "Offline", tip: st.since ? `Offline since ${dateText(st.since)}` : "Offline" };
    case "asking":
      return { icon: <Icon as={IconCloudQuestion} />, text: null, tip: "Asking the vault" };
    case "problem":
      return { icon: <Icon as={IconCloudExclamation} />, text: null, tip: st.text };
  }
}

export function SyncButton() {
  const st = useSyncStatus();
  const online = useNet();
  // The Vault may not have said anything yet; that nothing can be reached is known anyway.
  if (!st) return online ? null : <span className="nx-tb nx-sync nx-still" role="status" data-t="sync-status" aria-label="Offline" data-tip="Offline"><Icon as={IconCloudOff} /><span className="nx-lb">Offline</span></span>;
  const look = syncLook(st.state);
  return (
    <button type="button" className="nx-tb nx-sync" data-t="sync-status" aria-haspopup={st.panel ? "true" : undefined} aria-label={look.tip} data-tip={look.tip} onClick={(e) => st.panel && openPopover(e.currentTarget, (close) => <LiveSyncPanel close={close} />, { label: "Vault sync", width: 360 })}>
      {look.icon}
      {look.text && <span className="nx-lb nx-num">{look.text}</span>}
      {st.attention && <i className="nx-dot" />}
    </button>
  );
}
/** Reads the published panel live, so an open popover follows the transfer. */
function LiveSyncPanel({ close }: { close: () => void }) {
  const st = useSyncStatus();
  return <>{st?.panel?.(close) ?? null}</>;
}

const NOBODY: readonly PresenceUser[] = [];
const netSub = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};
/** False is certain, true is a guess. */
const useNet = (): boolean => useSyncExternalStore(netSub, () => navigator.onLine !== false, () => true);

/* ---------- people (leads only, as today) ---------- */

export function PeopleButton() {
  const { s } = useShell();
  if (!s.canSeePresence || !s.user) return null;
  return <PeopleInner meId={s.user.id} />;
}

function PeopleInner({ meId }: { meId: string }) {
  const { s } = useShell();
  const all = usePresenceRoster(s.presenceStore);
  const online = useNet();
  // Nobody is here now as far as this computer can know.
  const roster = online ? all : NOBODY;
  const button = useRef<HTMLButtonElement>(null);
  const here = s.active === "today" ? "pm" : s.active;
  const near = roster.filter((u) => u.userId !== meId && u.module === here);
  const near3 = near.slice(0, 3).map((u) => firstName(u.name));
  // Who is in this module first, then anybody: a number alone is nobody.
  const faces = [...near, ...roster.filter((u) => u.userId !== meId && u.module !== here)].slice(0, 3).map((u) => u.name);
  const room = useFaceRoom(button, faces.length, s.active);
  const tip = near.length ? `${near3.join(", ")}${near.length > 3 ? ` and ${near.length - 3} more` : ""} in ${placeLabel(here)}` : `Nobody else in ${placeLabel(here)}`;
  if (roster.length === 0) return null;
  return (
    <button ref={button} type="button" className="nx-tb nx-people" aria-haspopup="true" aria-label={`${plural(roster.length, "person", "people")} on Helios`} data-tip={tip} onClick={(e) => openPopover(e.currentTarget, () => <PeoplePanel meId={meId} />, { label: "People on Helios", width: 340 })}>
      {room >= 2 || (room >= 1 && faces.length === 1) ? <FaceStack names={faces.slice(0, room)} /> : <Icon as={IconUsers} />}
      <span className="nx-num">{roster.length}</span>
    </button>
  );
}

/** One face, with what it overlaps of the last one. */
const FACE_W = 18;

/** How many faces the bar has room for now. What the free middle of it holds, whatever the window or the system. */
function useFaceRoom(ref: React.RefObject<HTMLElement>, want: number, stamp: unknown): number {
  const [n, set] = useState(0);
  const shown = useRef(0);
  shown.current = n;
  const exists = ref.current !== null;
  useLayoutEffect(() => {
    const how = ref.current?.closest(".nx-bar")?.querySelector<HTMLElement>(".nx-how");
    if (!how) return;
    const read = () => {
      let used = 0;
      for (const c of how.children) used += (c as HTMLElement).offsetWidth;
      const free = how.clientWidth - used - 24 + (shown.current >= 1 ? shown.current * FACE_W : 0);
      const fits = Math.max(0, Math.min(want, 3, Math.floor(free / FACE_W)));
      set(fits >= 2 || (fits === 1 && want === 1) ? fits : 0);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    const watch = () => {
      ro.disconnect();
      ro.observe(how);
      for (const c of how.children) ro.observe(c);
    };
    watch();
    const mo = new MutationObserver(() => {
      watch();
      read();
    });
    mo.observe(how, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [ref, want, stamp, exists]);
  return n;
}

function PeoplePanel({ meId }: { meId: string }) {
  const { s, open } = useShell();
  const roster = usePresenceRoster(s.presenceStore);
  const [q, setQ] = useState("");
  const mine = s.userSubteamLabel;
  const groups = useMemo(() => {
    const hits = roster.filter((u) => u.name.toLowerCase().includes(q.trim().toLowerCase()));
    const out = new Map<string, PresenceUser[]>();
    const add = (k: string, u: PresenceUser) => out.set(k, [...(out.get(k) ?? []), u]);
    for (const u of hits) if (mine && u.subteam === mine) add(mine, u);
    for (const u of hits) if (!(mine && u.subteam === mine)) add(placeLabel(u.module), u);
    return [...out];
  }, [roster, q, mine]);
  return (
    <div className="nx-peoplepop">
      <TextField value={q} onChange={setQ} placeholder="Find a person" icon={IconSearch} soft />
      <div className="nx-scroll nx-poplist">
        {groups.length === 0 && <p className="nx-q">Nobody by that name is on Helios now.</p>}
        {groups.map(([label, users]) => (
          <div key={label}>
            <h3 className="nx-pg">{label} {users.length}</h3>
            {users.map((u) => (
              <button key={u.userId} type="button" className="nx-prow" onClick={() => open(u.module)} data-tip={`Go to ${placeLabel(u.module)}`}>
                <Face name={u.name} size={20} />
                <span className="nx-cut">{u.userId === meId ? "You" : u.name}</span>
                <span className="nx-q">{placeLabel(u.module)}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/* Notifications and the account menu have files of their own. */
export { BellButton } from "./notices";
export { AccountButton } from "./account";
