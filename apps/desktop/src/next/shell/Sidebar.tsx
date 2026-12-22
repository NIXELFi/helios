import { useRef, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconChevronRight, IconLayoutSidebar, IconPuzzle } from "@tabler/icons-react";
import { Icon, KEYS, OS, ToolButton, cx, openContextMenu, useStored, type MenuItem } from "../kit";
import type { ShellPlace, ShellServices } from "../../shell/useShellServices";
import { useShell } from "./context";
import { PLACES, TOOL_PLACES, type PlaceInfo } from "./places";
import { useToolRows, type ToolRow } from "./status";
import { HeliosMark, dragProps } from "./Window";
import { CarSwitch, useHasCar } from "../system/car/CarSwitch";

/** Places that work from this computer alone, with no account. */
const LOCAL: ReadonlySet<ShellPlace> = new Set(["logs", "amethyst", "cfd", "paddock", "setup", "sim"]);

/** Why a place cannot be used now, or null. Pressing it still works: it signs in, or shows the waiting page. */
export function placeWhy(s: ShellServices, id: ShellPlace): string | null {
  if (s.authLoading) return null;
  const open = LOCAL.has(id) || id === "marketplace";
  if (!s.user) return open ? null : "Sign in to use this.";
  if (s.noOrgAccess && !LOCAL.has(id) && id !== "today") return "A lead or an admin has to let you in first.";
  return null;
}

export function Sidebar({ placesRef }: { placesRef: (el: HTMLElement | null) => void }) {
  const { s, open, toggleSidebar } = useShell();
  const car = useHasCar();
  // Closed until somebody opens it: what is behind it is used now and then, and the open module's own places need the room.
  const [toolsOpen, setToolsOpen] = useStored<boolean>("helios.next.sidebar.tools", false);
  const rows = useToolRows();
  const body = useRef<HTMLDivElement>(null);
  const current = s.landed ? s.active : null;
  const pinned = rows.filter((r) => r.pinned);
  const loose = rows.filter((r) => !r.pinned);

  const onKeyDown = (e: RKeyboardEvent) => {
    const all = [...(body.current?.querySelectorAll<HTMLElement>(".nx-srow") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const k = e.key;
    if (k === "ArrowDown") (all[i + 1] ?? all[i])!.focus();
    else if (k === "ArrowUp") (all[i - 1] ?? all[i])!.focus();
    else if (k === "Home") all[0]!.focus();
    else if (k === "End") all[all.length - 1]!.focus();
    else if ((k === "ArrowRight" || k === "ArrowLeft") && all[i]!.hasAttribute("aria-expanded")) {
      if ((all[i]!.getAttribute("aria-expanded") === "true") !== (k === "ArrowRight")) all[i]!.click();
    } else if (k.length === 1 && k !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const hit = [...all.slice(i + 1), ...all].find((r) => (r.textContent ?? "").trim().toLowerCase().startsWith(k.toLowerCase()));
      hit?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const row = (p: PlaceInfo, n?: number, inTools?: boolean) => {
    const why = placeWhy(s, p.id);
    return (
      <button
        key={p.id}
        type="button"
        className={cx("nx-srow", inTools && "nx-in2", why && "nx-dimrow")}
        data-t="nav"
        data-module={p.id}
        aria-current={current === p.id && !(p.id === "marketplace" && rows.some((t) => t.current)) ? "page" : undefined}
        aria-label={why ? `${p.label}. ${why}` : undefined}
        data-tip={why ?? undefined}
        onClick={() => open(p.id)}
        onContextMenu={(e) => openContextMenu(e, [{ label: `Open ${p.label}`, keys: n ? KEYS.module(n) : undefined, run: () => open(p.id) }])}
      >
        <Icon as={p.icon} />
        <span className="nx-cut">{p.label}</span>
        {p.id === "agora" && !why && s.agoraUnread > 0 && <span className="nx-ct" data-tip="New in Agora">{s.agoraUnread >= 20 ? "20+" : s.agoraUnread}</span>}
      </button>
    );
  };
  const tool = (t: ToolRow, inTools: boolean) => {
    const menu: MenuItem[] = t.menu?.() ?? [{ label: `Open ${t.label}`, run: t.open }];
    return (
      <button key={t.id} type="button" className={cx("nx-srow", inTools && "nx-in2")} data-tool={t.id} aria-current={t.current ? "page" : undefined} onClick={t.open} onContextMenu={(e) => openContextMenu(e, menu)}>
        <Icon as={t.icon ?? IconPuzzle} />
        <span className="nx-cut">{t.label}</span>
        {t.dot && <i className="nx-rowdot" role="img" aria-label="Update ready" />}
      </button>
    );
  };
  // Admin is a row of its own for those who can see it; Market and the installed tools stay behind Tools.
  const admin = s.orgEnabled ? TOOL_PLACES.find((p) => p.id === "org") : undefined;
  const tools = TOOL_PLACES.filter((p) => p.id !== "org");
  const inTools = tools.some((p) => p.id === current) || loose.some((r) => r.current);

  return (
    <nav className="nx-side" aria-label="Helios" data-pane tabIndex={-1}>
      <div className="nx-sidehead" {...dragProps}>
        {OS === "mac" ? <span className="nx-lights" aria-hidden /> : <span className="nx-brand" data-tip={car ? "Helios" : undefined}><HeliosMark />{car ? null : " Helios"}</span>}
        {/* The car the whole window is on: its name, and the others to switch to.
            The Mac's traffic lights take a third of this head, so there it gets a row of its own. */}
        {OS !== "mac" && <CarSwitch where="side" />}
        <ToolButton icon={IconLayoutSidebar} label="Hide sidebar" keys={KEYS.sidebar} onClick={toggleSidebar} />
      </div>
      {OS === "mac" && <div className="nx-sidecar"><CarSwitch where="side" /></div>}
      <div ref={body} className="nx-sidebody nx-scroll" onKeyDown={onKeyDown}>
        <div className="nx-duo">
          {PLACES.map((p, i) => row(p, i + 1))}
          {pinned.map((t) => tool(t, false))}
          <button type="button" className="nx-srow" data-module="tools" aria-expanded={toolsOpen || undefined} aria-current={!toolsOpen && inTools ? "page" : undefined} onClick={() => setToolsOpen(!toolsOpen)} {...(toolsOpen ? {} : { "aria-expanded": false })}>
            <Icon as={IconPuzzle} />
            <span className="nx-cut">Tools</span>
            <span className="nx-schev"><Icon as={IconChevronRight} size={14} /></span>
          </button>
          {toolsOpen && (
            <>
              {tools.map((p) => row(p, undefined, true))}
              {loose.map((t) => tool(t, true))}
            </>
          )}
          {admin && row(admin)}
        </div>
        <div ref={placesRef} className="nx-places" />
      </div>
    </nav>
  );
}
