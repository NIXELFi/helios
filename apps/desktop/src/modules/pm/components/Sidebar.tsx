"use client";

import type { Subteam } from "@helios/pm-ui";
import {
  IconActivity,
  IconCalendar,
  IconChartBar,
  IconCheck,
  IconChevronDown,
  IconChevronsLeft,
  IconChevronsRight,
  IconClipboardList,
  IconClockExclamation,
  IconColumns3,
  IconEyeOff,
  IconFileText,
  IconGraph,
  IconLayoutDashboard,
  IconListDetails,
  IconPencil,
  IconPlus,
  IconTimeline,
  IconTrash,
  IconTruck,
  type TablerIcon,
} from "@tabler/icons-react";
import { askBefore } from "@pm/lib/ask";
import { Link } from "@pm/lib/router";
import { usePathname, useRouter } from "@pm/lib/router";
import { AllTeamsIcon, SubteamIcon, type SubteamGlyph } from "@pm/components/SubteamIcon";
import { ASU_GOLD } from "@pm/lib/subteamTheme";
import { useEffect, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ProjectDialog } from "@pm/components/ProjectDialog";
import { SubteamDialog } from "@pm/components/SubteamDialog";
import { SubteamIconPicker } from "@pm/components/SubteamIconPicker";
import { HiddenSubteamsMenu, type HiddenRow } from "@pm/components/HiddenSubteamsMenu";
import { usePmStore, selectIsAdmin } from "@pm/lib/pmStore";
import {
  recallVisibility,
  rememberVisibility,
  visibleSubteams,
  type SubteamVisibility,
} from "@pm/lib/subteamVisibility";
import { useMyCapabilities } from "../../org/data/useOrgData";
import {
  BUILD_LABELS,
  BUILD_SEGMENTS,
  DEFAULT_VIEW_ORDER,
  WORKSPACES,
  WORKSPACE_LABELS,
  activeBuildSegment,
  activeTeamSlug,
  activeViewSegment,
  activeWorkspace,
  recallSidebarCollapsed,
  rememberScopeView,
  rememberSidebarCollapsed,
  rememberViewOrder,
  resolveViewOrder,
  viewHref,
  workspaceHomeHref,
  type BuildSegment,
  type ViewSegment,
} from "@pm/lib/nav";

import { tc } from "@helios/ui";
type IconComponent = TablerIcon;

interface NavItem {
  view: ViewSegment;
  label: string;
  Icon: IconComponent;
}

const BUILD_ICON: Record<BuildSegment, IconComponent> = {
  desk: IconClipboardList,
  vendors: IconTruck,
  calendar: IconCalendar,
  gantt: IconTimeline,
};

const VIEW_LABEL: Record<ViewSegment, string> = {
  dashboard: "Dashboard",
  table: "Table",
  board: "Board",
  calendar: "Calendar",
  gantt: "Gantt",
  graph: "Graph",
  pages: "Pages",
  activity: "Activity",
  productivity: "Productivity",
};

const VIEW_ICON: Record<ViewSegment, NavItem["Icon"]> = {
  dashboard: IconLayoutDashboard,
  table: IconListDetails,
  board: IconColumns3,
  calendar: IconCalendar,
  gantt: IconTimeline,
  graph: IconGraph,
  pages: IconFileText,
  activity: IconActivity,
  productivity: IconChartBar,
};

// One draggable Views row. The whole row is the drag handle, but the 4px
// PointerSensor activation distance means a plain click still navigates rather
// than starting a drag. The PM Link isn't forwardRef-able, so the row is a
// native <a> wired to the in-memory router (mirroring what Link renders) — that
// gives dnd-kit a real DOM node for setNodeRef while preserving navigation.
export function SortableViewItem({
  view,
  href,
  active,
}: {
  view: ViewSegment;
  href: string;
  active: boolean;
}) {
  const router = useRouter();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: view });
  const Icon = VIEW_ICON[view];
  return (
    <a
      ref={setNodeRef}
      // CRITICAL: NO href. With a real href this row navigated the whole
      // DOCUMENT (re-bootstrapping the app) through TWO paths: (1) anchors
      // are natively draggable, and dropping the parallel native link-drag on
      // the window navigated to href; (2) even with the native drag killed,
      // the browser's click-after-drag sometimes dispatched the anchor's
      // DEFAULT navigation despite onClick preventDefault — dnd-kit's
      // post-drag DOM reorder races React's synthetic click, so roughly
      // every other reorder fired a real navigation to /graph, /gantt, etc.
      // (confirmed via the beforeunload crash trap, 2026-06-12). Navigation
      // is in-memory (router.push); the PM router never uses the URL, so the
      // href carried no value — without it the default action is a no-op and
      // the failure is structurally impossible. draggable/onDragStart kept as
      // belt-and-suspenders against selection drags.
      // role + tabIndex come from dnd-kit's {...attributes} spread below.
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault();
        // Ignore the synthetic click that follows a completed drag — we only
        // navigate on a genuine click (dnd-kit's 4px activation distance
        // means real clicks never register as drags).
        if (isDragging) return;
        router.push(href);
      }}
      onKeyDown={(e) => {
        // href removal drops the anchor's native Enter activation — restore it.
        if (e.key === "Enter") {
          e.preventDefault();
          router.push(href);
        }
      }}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 1 : undefined,
      }}
      {...attributes}
      {...listeners}
      className={
        "flex cursor-grab touch-none select-none items-center gap-2 rounded px-2 py-1.5 text-sm font-normal transition-colors active:cursor-grabbing " +
        (active
          ? "bg-asu-gold/15 text-asu-gold"
          : "text-helios-dim hover:bg-helios-base/60 hover:text-asu-gold") +
        (isDragging ? " opacity-60" : "")
      }
    >
      <Icon size={16} strokeWidth={1.5} />
      {VIEW_LABEL[view]}
    </a>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  // The Design workspace home href is derived from localStorage (last-used
  // view), which is unavailable during SSR. Gate it behind a mount flag so the
  // first client render matches the server markup and avoids a hydration
  // mismatch; it updates to the remembered view immediately after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Per-user Views ordering. Initialized to the canonical default so the first
  // (SSR/hydration) render is deterministic, then synced to the persisted order
  // on mount — same pattern as the `mounted` flag above.
  const [viewOrder, setViewOrder] = useState<ViewSegment[]>(() => [
    ...DEFAULT_VIEW_ORDER,
  ]);
  useEffect(() => setViewOrder(resolveViewOrder()), []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  function handleViewDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setViewOrder((prev) => {
      const from = prev.indexOf(active.id as ViewSegment);
      const to = prev.indexOf(over.id as ViewSegment);
      if (from === -1 || to === -1) return prev;
      const next = arrayMove(prev, from, to);
      rememberViewOrder(next);
      return next;
    });
  }
  const subteams = usePmStore((s) => s.subteams);
  const projects = usePmStore((s) => s.projects);
  const activeProjectId = usePmStore((s) => s.activeProjectId);
  const setActiveProject = usePmStore((s) => s.setActiveProject);
  const createProject = usePmStore((s) => s.createProject);
  const renameProject = usePmStore((s) => s.renameProject);
  const addSubteam = usePmStore((s) => s.addSubteam);
  const updateSubteam = usePmStore((s) => s.updateSubteam);
  const deleteSubteam = usePmStore((s) => s.deleteSubteam);
  const setReportOpen = usePmStore((s) => s.setReportOpen);
  // Deleting a subteam re-homes its sole-membership tasks server-side, which RLS
  // only permits for admins — gate the whole affordance behind the admin role.
  const isAdmin = usePmStore(selectIsAdmin);

  // --- Per-project subteam DISPLAY filter (sidebar nav list only) ------------
  // Server-wide hides for the active project + this user's per-project local
  // overrides combine via the pure `visibleSubteams` selector. DISPLAY-ONLY: it
  // filters ONLY this nav list, never task data or view-level filter dropdowns.
  const hiddenSubteams = usePmStore((s) => s.hiddenSubteams);
  const hideProjectSubteam = usePmStore((s) => s.hideProjectSubteam);
  const showProjectSubteam = usePmStore((s) => s.showProjectSubteam);
  const setSubteamIcon = usePmStore((s) => s.setSubteamIcon);
  // The server-wide write affordance is gated on the NEW capability
  // pm.manage_project_subteams (org-scoped) — NOT the legacy team_memberships
  // `isAdmin`, which would lock out the Chief Engineer (mapped to 'lead').
  const { can, canAnywhere } = useMyCapabilities();
  const canManageSubteamDisplay = can("pm.manage_project_subteams");
  // Icon editing is open to any lead/exec/owner regardless of their subteam, so
  // it's an ANY-scope capability check (a subteam-scoped Lead grant counts).
  const canSetIcon = canAnywhere("pm.set_subteam_icon");

  // Per-user overrides, reloaded whenever the active project changes.
  const [userVis, setUserVis] = useState<SubteamVisibility>(() => ({ hide: [], unhide: [] }));
  useEffect(() => {
    setUserVis(recallVisibility(activeProjectId));
  }, [activeProjectId]);
  function updateUserVis(next: SubteamVisibility) {
    setUserVis(next);
    rememberVisibility(activeProjectId, next);
  }

  const serverHidden = new Set(hiddenSubteams);
  const shownSubteams = visibleSubteams(subteams, serverHidden, userVis);
  // The complement: subteams NOT shown in the nav (for the Hidden menu below).
  const shownIds = new Set(shownSubteams.map((s) => s.id));
  const hiddenRows: HiddenRow[] = subteams
    .filter((s) => !shownIds.has(s.id))
    .map((s) => ({ subteam: s, serverHidden: serverHidden.has(s.id) }));

  // Hide a subteam from THIS user's sidebar (per-user localStorage). Drop any
  // stale unhide of the same id so the two prefs never contradict.
  function hideForMe(subteamId: string) {
    updateUserVis({
      hide: [...new Set([...userVis.hide, subteamId])],
      unhide: userVis.unhide.filter((x) => x !== subteamId),
    });
  }
  // Reveal a hidden subteam for THIS user: if it's user-hidden, drop that hide;
  // if it's server-hidden, add a per-user unhide override.
  function revealForMe(row: HiddenRow) {
    if (userVis.hide.includes(row.subteam.id)) {
      updateUserVis({ ...userVis, hide: userVis.hide.filter((x) => x !== row.subteam.id) });
    } else if (row.serverHidden) {
      updateUserVis({
        ...userVis,
        unhide: [...new Set([...userVis.unhide, row.subteam.id])],
      });
    }
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  const currentWorkspace = activeWorkspace(pathname);
  const currentBuildSegment = activeBuildSegment(pathname);
  const currentTeamSlug = activeTeamSlug(pathname);
  const currentView = activeViewSegment(pathname);

  // --- Project switcher popover ---------------------------------------------
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    function onPointer(e: MouseEvent) {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setSwitcherOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  // --- Dialog state ----------------------------------------------------------
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  // Surfaced inside ProjectDialog when an async server-backed create fails
  // (not admin / duplicate car code), so the dialog stays open and explains why.
  const [projectError, setProjectError] = useState<string | null>(null);
  const renamingProject = renamingProjectId
    ? (projects.find((p) => p.id === renamingProjectId) ?? null)
    : null;

  const [subteamDialogOpen, setSubteamDialogOpen] = useState(false);
  const [editingSubteam, setEditingSubteam] = useState<Subteam | null>(null);
  // The subteam whose icon picker is open, plus the icon's on-screen rect so the
  // popover can anchor to it.
  const [iconPicker, setIconPicker] = useState<{ subteam: Subteam; rect: DOMRect } | null>(null);

  function openNewProject() {
    // Only admins can create a season (the create_project RPC is admin-gated);
    // the button is hidden for non-admins, but guard here too.
    if (!isAdmin) return;
    setRenamingProjectId(null);
    setProjectError(null);
    setProjectDialogOpen(true);
    setSwitcherOpen(false);
  }

  function openRenameProject(id: string) {
    setRenamingProjectId(id);
    setProjectError(null);
    setProjectDialogOpen(true);
    setSwitcherOpen(false);
  }

  function openNewSubteam() {
    setEditingSubteam(null);
    setSubteamDialogOpen(true);
  }

  function openEditSubteam(s: Subteam) {
    setEditingSubteam(s);
    setSubteamDialogOpen(true);
  }

  async function handleDeleteSubteam(s: Subteam) {
    // Tasks whose ONLY membership is this subteam must land somewhere — the admin
    // chooses a fallback team and those tasks are reassigned (never deleted).
    const others = subteams.filter((x) => x.id !== s.id);
    if (others.length === 0) {
      window.alert(
        `Can't remove ${s.name}: it's the only subteam, so there's nowhere to reassign its tasks.`,
      );
      return;
    }

    const menu = others.map((x, i) => `${i + 1}. ${x.name}`).join("\n");
    const answer = window.prompt(
      `Remove ${s.name}?\n\n` +
        `Any task that belongs ONLY to this subteam will be reassigned to a ` +
        `fallback team (no tasks are deleted). Pick the fallback team by number:\n\n` +
        menu,
      "1",
    );
    if (answer === null) return; // cancelled
    const idx = Number.parseInt(answer.trim(), 10) - 1;
    const fallback = others[idx];
    if (!fallback) {
      window.alert("That wasn't a valid choice — nothing was removed.");
      return;
    }
    if (
      await askBefore(
        `Remove ${s.name} and reassign its sole-membership tasks to ${fallback.name}?`,
        "Remove",
      )
    ) {
      deleteSubteam(s.id, fallback.id);
    }
  }

  // Switching scope (project ↔ subteam) keeps the current view. We still
  // remember the project-scope view so returning to the Design workspace from
  // Build/Compete reopens the last-used view (workspaceHomeHref).
  useEffect(() => {
    if (currentView) rememberScopeView(null, currentView);
  }, [currentView]);

  // The view a scope link should open: carry whatever view is active now.
  const carryView: ViewSegment = currentView ?? "table";

  // Collapsed sidebar (reclaim horizontal space). Persisted per user.
  const [collapsed, setCollapsed] = useState(() => recallSidebarCollapsed());
  function toggleCollapsed() {
    setCollapsed((c) => {
      const next = !c;
      rememberSidebarCollapsed(next);
      return next;
    });
  }

  if (collapsed) {
    return (
      <aside className="flex w-10 shrink-0 flex-col items-center border-r border-helios-line bg-helios-strip py-2">
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="rounded p-1.5 text-helios-dim transition-colors hover:bg-helios-base hover:text-helios-text"
        >
          <IconChevronsRight size={18} strokeWidth={1.5} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex h-full min-h-0 w-60 shrink-0 flex-col overflow-hidden border-r border-helios-line bg-helios-strip">
      <div className="flex justify-end border-b border-helios-line px-2 py-1">
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="rounded p-1 text-helios-dim transition-colors hover:bg-helios-base hover:text-helios-text"
        >
          <IconChevronsLeft size={16} strokeWidth={1.5} />
        </button>
      </div>
      {/* Project switcher */}
      <div ref={switcherRef} className="relative border-b border-helios-line">
        <button
          type="button"
          onClick={() => setSwitcherOpen((o) => !o)}
          className="flex w-full items-center justify-between gap-2 px-4 py-4 text-left transition-colors hover:bg-helios-base/30"
        >
          <span className="min-w-0">
            <span className="block text-xs font-medium uppercase tracking-widest text-helios-dim">
              Project
            </span>
            <span className="mt-1 block truncate text-base font-medium text-helios-text">
              {activeProject?.name ?? "—"}
            </span>
            {activeProject?.description ? (
              <span className="block truncate text-xs text-helios-dim">
                {activeProject.description}
              </span>
            ) : null}
          </span>
          <IconChevronDown
            size={16}
            strokeWidth={1.5}
            className={
              "shrink-0 text-helios-dim transition-transform " +
              (switcherOpen ? "rotate-180" : "")
            }
          />
        </button>

        {switcherOpen ? (
          <div className="absolute inset-x-2 top-full z-20 mt-1 overflow-hidden rounded-md border border-helios-line bg-helios-panel shadow-lg">
            <ul className="max-h-64 overflow-y-auto py-1">
              {projects.map((p) => {
                const active = p.id === activeProjectId;
                return (
                  <li key={p.id} className="group flex items-center px-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveProject(p.id);
                        setSwitcherOpen(false);
                      }}
                      className={
                        "flex flex-1 items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors " +
                        (active
                          ? "text-helios-text"
                          : "text-helios-dim hover:bg-helios-base hover:text-asu-gold")
                      }
                    >
                      <span className="truncate">{p.name}</span>
                      {active ? (
                        <IconCheck size={14} strokeWidth={1.5} className="shrink-0 text-asu-gold" />
                      ) : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => openRenameProject(p.id)}
                      aria-label={`Rename ${p.name}`}
                      className="rounded p-1 text-helios-dim opacity-0 transition-opacity hover:bg-helios-base hover:text-asu-gold group-hover:opacity-100"
                    >
                      <IconPencil size={14} strokeWidth={1.5} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {isAdmin ? (
              <div className="border-t border-helios-line p-1">
                <button
                  type="button"
                  onClick={openNewProject}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm font-normal text-helios-text hover:bg-helios-base"
                >
                  <IconPlus size={14} strokeWidth={1.5} />
                  New project
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Workspace switcher */}
      <div className="border-b border-helios-line p-2">
        <div className="flex gap-0.5 rounded-md bg-helios-base p-0.5">
          {WORKSPACES.map((ws) => {
            const active = currentWorkspace === ws;
            const href =
              ws === "design" && !mounted ? "/table" : workspaceHomeHref(ws);
            return (
              <Link
                key={ws}
                href={href}
                className={
                  "flex-1 rounded px-2 py-1 text-center text-xs font-medium transition-colors " +
                  (active
                    ? "bg-asu-gold text-helios-on-gold"
                    : "text-helios-dim hover:bg-helios-panel hover:text-asu-gold")
                }
              >
                {WORKSPACE_LABELS[ws]}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Scrollable nav region: when a project has many subteams the sidebar can
          exceed the window — this scrolls internally instead of growing the whole
          layout (which made the page scroll as one unit). The project/workspace
          switchers stay fixed above so their popover isn't clipped. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {currentWorkspace === "design" && (
        <>
          <div className="px-2 pt-3">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm font-normal text-helios-dim transition-colors hover:bg-helios-base/60 hover:text-asu-gold"
            >
              <IconClockExclamation size={16} strokeWidth={1.5} />
              Deadlines report
            </button>
          </div>

          <nav className="flex flex-col gap-0.5 px-2 py-3">
            <p className="px-2 pb-1.5 text-xs font-medium uppercase tracking-widest text-helios-dim">
              Views
            </p>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleViewDragEnd}
            >
              <SortableContext items={viewOrder} strategy={verticalListSortingStrategy}>
                {viewOrder.map((view) => (
                  <SortableViewItem
                    key={view}
                    view={view}
                    href={viewHref(view, currentTeamSlug)}
                    active={currentView === view}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </nav>

          <div className="mt-2 border-t border-helios-line px-2 py-3">
            <div className="flex items-center justify-between px-2 pb-1.5">
              <p className="text-xs font-medium uppercase tracking-widest text-helios-dim">
                Subteams
              </p>
              <button
                type="button"
                onClick={openNewSubteam}
                aria-label="Add subteam"
                className="rounded p-0.5 text-helios-dim hover:bg-helios-base hover:text-asu-gold"
              >
                <IconPlus size={14} strokeWidth={1.5} />
              </button>
            </div>
            <ul className="flex flex-col gap-0.5">
              <li className="flex items-center">
                <Link
                  href={viewHref(carryView, null)}
                  className={
                    "flex flex-1 items-center gap-2 rounded px-2 py-1 text-sm font-normal transition-colors " +
                    (!currentTeamSlug
                      ? "bg-asu-gold/15 text-asu-gold"
                      : "text-helios-dim hover:bg-helios-base/60 hover:text-asu-gold")
                  }
                >
                  <AllTeamsIcon size={17} strokeWidth={1.4} style={{ color: ASU_GOLD }} className="shrink-0" />
                  <span className="truncate">All subteams</span>
                </Link>
              </li>
              {shownSubteams.map((s) => {
                const active = currentTeamSlug === s.slug;
                return (
                  <li key={s.id} className="group flex items-center">
                    <Link
                      href={viewHref(carryView, s.slug)}
                      className={
                        "flex flex-1 items-center gap-2 rounded px-2 py-1 text-sm font-normal transition-colors " +
                        (active
                          ? "bg-asu-gold/15 text-asu-gold"
                          : "text-helios-dim hover:bg-helios-base/60 hover:text-asu-gold")
                      }
                    >
                      {canSetIcon ? (
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            // Don't navigate the Link — open the icon picker instead.
                            e.preventDefault();
                            e.stopPropagation();
                            setIconPicker({ subteam: s, rect: e.currentTarget.getBoundingClientRect() });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setIconPicker({
                                subteam: s,
                                rect: e.currentTarget.getBoundingClientRect(),
                              });
                            }
                          }}
                          aria-label={`Change ${s.name} icon`}
                          title="Change icon"
                          className="shrink-0 cursor-pointer rounded transition-opacity hover:opacity-70"
                          style={{ color: s.color ?? tc("dim") }}
                        >
                          <SubteamIcon glyph={s.icon} name={s.name} code={s.code} size={17} />
                        </span>
                      ) : (
                        <SubteamIcon
                          glyph={s.icon}
                          name={s.name}
                          code={s.code}
                          size={17}
                          className="shrink-0"
                          style={{ color: s.color ?? tc("dim") }}
                        />
                      )}
                      <span className="truncate">{s.name}</span>
                    </Link>
                    <span className="flex items-center opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => openEditSubteam(s)}
                        aria-label={`Edit ${s.name}`}
                        className="rounded p-1 text-helios-dim hover:bg-helios-base hover:text-asu-gold"
                      >
                        <IconPencil size={13} strokeWidth={1.5} />
                      </button>
                      {/* Display hide. A capability holder hides it server-wide
                          (for everyone, via the RPC); everyone else hides it just
                          for themselves (per-user localStorage). DISPLAY-ONLY. */}
                      <button
                        type="button"
                        onClick={() =>
                          canManageSubteamDisplay ? hideProjectSubteam(s.id) : hideForMe(s.id)
                        }
                        aria-label={
                          canManageSubteamDisplay
                            ? `Hide ${s.name} for everyone`
                            : `Hide ${s.name} for me`
                        }
                        title={
                          canManageSubteamDisplay ? "Hide for everyone" : "Hide for me"
                        }
                        className="rounded p-1 text-helios-dim hover:bg-helios-base hover:text-asu-gold"
                      >
                        <IconEyeOff size={13} strokeWidth={1.5} />
                      </button>
                      {isAdmin ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteSubteam(s)}
                          aria-label={`Remove ${s.name}`}
                          className="rounded p-1 text-helios-dim hover:bg-helios-base hover:text-red-400"
                        >
                          <IconTrash size={13} strokeWidth={1.5} />
                        </button>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <HiddenSubteamsMenu
            rows={hiddenRows}
            canManage={canManageSubteamDisplay}
            onRevealForMe={revealForMe}
            onRevealForEveryone={showProjectSubteam}
          />
        </>
      )}

      {currentWorkspace === "build" && (
        <nav className="flex flex-col gap-0.5 px-2 py-3">
          <p className="px-2 pb-1.5 text-xs font-medium uppercase tracking-widest text-helios-dim">
            Build
          </p>
          {BUILD_SEGMENTS.map((seg) => {
            const Icon = BUILD_ICON[seg];
            const active = currentBuildSegment === seg;
            return (
              <Link
                key={seg}
                href={`/build/${seg}`}
                className={
                  "flex items-center gap-2 rounded px-2 py-1.5 text-sm font-normal transition-colors " +
                  (active
                    ? "bg-asu-gold/15 text-asu-gold"
                    : "text-helios-dim hover:bg-helios-base/60 hover:text-asu-gold")
                }
              >
                <Icon size={16} strokeWidth={1.5} />
                {BUILD_LABELS[seg]}
              </Link>
            );
          })}
        </nav>
      )}

      {currentWorkspace === "compete" && (
        <div className="px-4 py-3 text-xs text-helios-dim">
          Competition planning is coming soon.
        </div>
      )}
      </div>

      <div className="shrink-0 border-t border-helios-line px-4 py-3 text-[10px] text-helios-dim">
        Helios PM · phase 1 work in progress
      </div>

      <ProjectDialog
        open={projectDialogOpen}
        onClose={() => setProjectDialogOpen(false)}
        project={renamingProject}
        externalError={projectError}
        onSave={(values) => {
          if (values.mode === "rename") {
            renameProject(
              renamingProject!.id,
              { name: values.name, description: values.description },
            );
            setProjectDialogOpen(false);
            return;
          }
          // Server-backed create: keep the dialog open until the admin-only RPC +
          // full workspace reload resolve, then close on success or show why it
          // failed (not admin / duplicate car code) without losing the input.
          setProjectError(null);
          void createProject(values.name, values.carYear, values.carCode)
            .then(() => {
              setProjectDialogOpen(false);
            })
            .catch((err: unknown) => {
              setProjectError(err instanceof Error ? err.message : String(err));
            });
        }}
      />

      <SubteamDialog
        open={subteamDialogOpen}
        onClose={() => setSubteamDialogOpen(false)}
        subteam={editingSubteam}
        onSave={(subteam) => {
          if (editingSubteam) {
            updateSubteam(editingSubteam.id, subteam);
          } else {
            addSubteam(subteam);
          }
        }}
      />

      <SubteamIconPicker
        open={iconPicker !== null}
        anchorRect={iconPicker?.rect ?? null}
        current={(iconPicker?.subteam.icon ?? null) as SubteamGlyph | null}
        color={iconPicker?.subteam.color ?? tc("dim")}
        onPick={(glyph) => {
          if (iconPicker) setSubteamIcon(iconPicker.subteam.id, glyph);
        }}
        onClose={() => setIconPicker(null)}
      />
    </aside>
  );
}
