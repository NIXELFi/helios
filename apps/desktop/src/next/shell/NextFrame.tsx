import {
  Component, Suspense, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type ErrorInfo, type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";
import "../styles/tokens.css";
import "../styles/kit.css";
import "../styles/shell.css";
import { recordBreadcrumb, recordLastError } from "../../lib/breadcrumbs";
import { HelpModal } from "../../help/HelpModal";
import { NoAccessScreen } from "../../shell/NoAccessScreen";
import { ModuleActivityProvider } from "../../shell/module-activity";
import { ClassicModulePanes, classicModuleGate } from "../../shell/moduleElements";
import { ShellOverlays, type OverlaySlots, type SlotProps } from "../../shell/ShellOverlays";
import type { ShellPlace, ShellServices } from "../../shell/useShellServices";
import { arrive, setDraftOwner, setHome, watchLostFocus, DRAWS_FRAME, ErrorBlock, KEYS, LoadingRows, NxScope, closeFloat, closeTopLayer, cx, keyboardTaken, pushLayer, topLayer, useFloatOpen, useMedia, useSize, useStored } from "../kit";
import { settleFocus } from "./bar";
import { ShellContext, SlotsContext, useShell, type NextShell, type ShellSlotsEls } from "./context";
import { ModuleIdContext, chordOf, dispatchModuleKey, isEditable, normalChord, pressNoteUndo } from "./keys";
import { nav, useNavState } from "./nav";
import { PLACES, placeInfo } from "./places";
import { registry, type ProviderProps } from "./registry";
import { Sidebar } from "./Sidebar";
import { Toolbar } from "./Toolbar";
import { pushOpenFiles, useSidebarAsk } from "./status";
import { movePane } from "./panes";
import { useWindowState } from "./Window";
import { SearchPanel } from "../search/SearchPanel";
import { SHOW_FILE_EVENT, type ShowFileDetail } from "../../lib/show-file";
import { wantHelp } from "../system/help/want";
import { toggleWhatsThis, whatsThisOn } from "../system/help/mode";
import { openCarMenu } from "../system/car/CarSwitch";
import { bootReady } from "../../boot/handoff";

/** Same rule for a new module as for the shipped one it replaces. */
function allowed(s: ShellServices, id: ShellPlace): boolean {
  if (id === "today") return s.pmEnabled && !s.noOrgAccess;
  return classicModuleGate(s, id);
}
const NEEDS_SIGN_IN: ReadonlySet<ShellPlace> = new Set(["today", "pm", "agora", "vault", "games"]);
/** Places the waiting page stands in for. */
const WAITS: ReadonlySet<ShellPlace> = new Set(["today", "pm", "agora", "vault", "games", "marketplace", "org"]);

class Boundary extends Component<{ label: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`next [${this.props.label}]: uncaught error`, error, info.componentStack);
    recordLastError({ label: this.props.label, message: error.message || String(error), componentStack: info.componentStack ?? undefined });
    recordBreadcrumb("error", `next [${this.props.label}]: ${error.message || String(error)}`);
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="nx-crash">
        <ErrorBlock detail={this.state.error.message} retryLabel="Open again" onRetry={() => this.setState({ error: null })}>
          {this.props.label} stopped. The rest of Helios is fine.
        </ErrorBlock>
      </div>
    );
  }
}

/**
 * A hidden module keeps the window it last saw: starting playback, or moving
 * between two others, must not draw Vault and Projects again behind the scene.
 * Who is signed in and what they may do is never old.
 */
function useSeenShell(active: boolean): NextShell {
  const live = useShell();
  const held = useRef(live);
  const a = held.current.s;
  const b = live.s;
  if (active || a.user !== b.user || a.noOrgAccess !== b.noOrgAccess || a.client !== b.client || a.orgEnabled !== b.orgEnabled) held.current = live;
  return held.current;
}

const Pane = memo(function Pane({ id, active }: { id: ShellPlace; active: boolean }) {
  const Body = registry.places.get(id)!.component!;
  const label = placeInfo(id).label;
  const seen = useSeenShell(active);
  const body = useMemo(
    () => (
      <Boundary label={label}>
        <Suspense fallback={<LoadingRows />}>
          <Body />
        </Suspense>
      </Boundary>
    ),
    [Body, label],
  );
  return (
    <section className="nx-scene" tabIndex={-1} hidden={!active} aria-label={label} data-scene={id}>
      <ShellContext.Provider value={seen}>
        <ModuleIdContext.Provider value={id}>
          <ModuleActivityProvider active={active}>{body}</ModuleActivityProvider>
        </ModuleIdContext.Provider>
      </ShellContext.Provider>
    </section>
  );
});

/** Providers are always in the tree, so nothing below remounts when access changes. */
function Providers({ list, props, children }: { list: readonly React.ComponentType<ProviderProps>[]; props: Omit<ProviderProps, "children">; children: ReactNode }) {
  return <>{list.reduceRight((kids, P, i) => <P key={i} {...props}>{kids}</P>, children)}</>;
}

/** A dialog drawn the new way needs the token scope; the shipped dialogs must not get it. */
function scoped(C: React.ComponentType<SlotProps> | undefined) {
  if (!C) return undefined;
  return function Scoped(p: SlotProps) {
    return (
      <NxScope>
        <C {...p} />
      </NxScope>
    );
  };
}
const overlaySlots: OverlaySlots = {
  settings: scoped(registry.slots.settings),
  auth: scoped(registry.slots.auth),
  changePassword: scoped(registry.slots.changePassword),
  report: scoped(registry.slots.report),
  reports: scoped(registry.slots.reports),
  update: scoped(registry.slots.update),
  hugeFile: registry.slots.hugeFile,
};
const HelpSlot = scoped(registry.slots.help);

export function NextFrame({ s }: { s: ShellServices }) {
  // Before anything below reads a half typed note: they belong to the account, not the computer.
  const uid = s.user?.id ?? null;
  useLayoutEffect(() => setDraftOwner(uid), [uid]);
  const [els, setEls] = useState<ShellSlotsEls>({ where: null, how: null, commands: null, inspector: null, places: null });
  const set = useCallback((k: keyof ShellSlotsEls) => (el: HTMLElement | null) => setEls((p) => (p[k] === el ? p : { ...p, [k]: el })), []);
  const slots = useMemo(() => ({ where: set("where"), how: set("how"), commands: set("commands"), inspector: set("inspector") }), [set]);
  const placesRef = useMemo(() => set("places"), [set]);

  const [search, setSearch] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const navState = useNavState();
  const { active, landed, activate } = s;
  // Landed: hand the start-up overlay off to the app.
  useEffect(() => {
    if (landed) bootReady();
  }, [landed]);
  const ready = (id: ShellPlace) => registry.places.has(id);

  // Today may not be in this build yet.
  useEffect(() => {
    if (landed && active === "today" && !ready("today") && !s.noOrgAccess) activate("pm");
  }, [landed, active, activate, s.noOrgAccess]);

  // Whatever moved the window (a click, Open in Logs, landing, a sign out), history follows.
  useEffect(() => {
    if (!landed) return;
    if (nav.current()?.module !== active) nav.go(active);
  }, [landed, active]);

  const sRef = useRef(s);
  sRef.current = s;
  const open = useCallback((module: ShellPlace, place?: unknown) => {
    const now = sRef.current;
    if (place !== undefined) {
      if (now.user || module === "logs" || module === "cfd" || module === "paddock" || module === "setup" || module === "sim" || module === "amethyst" || module === "marketplace") nav.go(module, place);
    }
    if (!now.user && !now.authLoading && NEEDS_SIGN_IN.has(module)) wanted.current = { module, place };
    now.activate(module);
    closeFloat(false);
  }, []);
  // "Show in Helios", from SolidWorks.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ShowFileDetail>).detail;
      if (typeof d?.fileId === "string") open("vault", { kind: "file", fileId: d.fileId, vaultId: d.vaultId ?? null });
    };
    window.addEventListener(SHOW_FILE_EVENT, on);
    return () => window.removeEventListener(SHOW_FILE_EVENT, on);
  }, [open]);

  // Where the person wanted to go before the sign in window came up.
  const wanted = useRef<{ module: ShellPlace; place?: unknown } | null>(null);
  const authOpen = s.authModalOpen;
  useEffect(() => {
    const w = wanted.current;
    if (!w || s.authLoading) return;
    if (s.user) {
      wanted.current = null;
      if (!s.noOrgAccess) open(w.module, w.place);
    } else if (!authOpen) {
      // The window can close a moment before the session arrives.
      const t = setTimeout(() => (wanted.current = null), 2000);
      return () => clearTimeout(t);
    }
    return;
  }, [s.user, s.authLoading, s.noOrgAccess, authOpen, open]);
  const step = useCallback((dir: -1 | 1) => {
    const e = dir < 0 ? nav.back() : nav.forward();
    if (e) sRef.current.activate(e.module);
  }, []);
  const back = useCallback(() => step(-1), [step]);
  const forward = useCallback(() => step(1), [step]);

  /* ---------- sidebar ---------- */
  const wide = useMedia("(min-width: 1200px)");
  const over = !useMedia("(min-width: 1100px)");
  const [side, setSide] = useStored<"auto" | "on" | "off">("helios.next.sidebar", "auto");
  const [overOpen, setOverOpen] = useState(false);
  const asked = useSidebarAsk();
  const shown = over ? false : side === "on" ? true : side === "off" ? false : wide && asked.size === 0;
  const toggleSidebar = useCallback(() => {
    if (over) setOverOpen((o) => !o);
    else setSide(shown ? "off" : "on");
    if (over || !shown) arrive(".nx-side", "start");
  }, [over, shown, setSide]);
  useEffect(() => {
    if (!over) setOverOpen(false);
  }, [over]);
  // A choice in the floating sidebar closes it: a module, or a place inside the one already open.
  useEffect(() => setOverOpen(false), [active]);
  useEffect(() => {
    if (!overOpen) return;
    const onClick = (e: MouseEvent) => {
      const row = (e.target as Element).closest?.(".nx-side .nx-srow");
      if (row && !row.hasAttribute("aria-expanded") && row.getAttribute("aria-disabled") !== "true") setOverOpen(false);
    };
    const pop = pushLayer("popover", () => setOverOpen(false));
    document.addEventListener("click", onClick);
    return () => {
      pop();
      document.removeEventListener("click", onClick);
    };
  }, [overOpen]);

  const openSearch = useCallback((q = "") => {
    closeFloat(false);
    setSearch(q);
  }, []);
  const openHelp = useCallback((page?: string) => {
    if (typeof page === "string") wantHelp(page);
    setHelp(true);
  }, []);

  const shell = useMemo<NextShell>(
    () => ({
      s, open, back, forward, openSearch, openHelp, toggleSidebar,
      canBack: navState.at > 0,
      canForward: navState.at < navState.entries.length - 1,
      sidebarShown: shown,
    }),
    [s, open, back, forward, openSearch, openHelp, toggleSidebar, navState, shown],
  );

  // A control that went away with its own press leaves the keyboard here.
  useEffect(() => {
    setHome(() => settleFocus(active, true));
    return () => setHome(null);
  }, [active]);
  useEffect(() => watchLostFocus(), []);

  // Control 5, Back, a search hit: the keyboard lands in what is now on screen.
  const searching = search !== null;
  useEffect(() => {
    if (!landed || searching) return;
    let n = 0;
    let t = 0;
    const tick = () => {
      settleFocus(active);
      // A module seen for the first time is still loading.
      if (document.activeElement?.classList.contains("nx-scene") !== false && ++n < 8) t = window.setTimeout(tick, 120);
    };
    t = window.setTimeout(tick, 30);
    return () => clearTimeout(t);
  }, [landed, active, searching, navState.at]);

  /* ---------- keyboard ---------- */
  const live = useRef({ search, shown, over });
  live.current = { search, shown, over };
  useEffect(() => {
    const shellKeys: Record<string, (e: KeyboardEvent) => boolean | void> = {
      [normalChord(KEYS.search)]: () => setSearch((q) => (q === null ? "" : null)),
      [normalChord(KEYS.back)]: (e) => (isEditable(e.target) ? false : back()),
      [normalChord(KEYS.forward)]: (e) => (isEditable(e.target) ? false : forward()),
      [normalChord(KEYS.sidebar)]: () => toggleSidebar(),
      // Always taken, also with one car: WebView2 would print the page.
      [normalChord(KEYS.car)]: () => {
        openCarMenu();
      },
      F1: () => setHelp((h) => !h),
      // What is this, for anything on screen: the next press explains, Esc stops.
      "Shift+F1": () => {
        setHelp(false);
        toggleWhatsThis();
      },
      F6: () => movePane(1),
      "Shift+F6": () => movePane(-1),
    };
    PLACES.forEach((p, i) => {
      shellKeys[normalChord(KEYS.module(i + 1))] = (e) => (isEditable(e.target) ? false : open(p.id));
    });
    // Capture: the shipped Logs binds Mod K and F1 on window whatever is on screen.
    const onCapture = (e: KeyboardEvent) => {
      // Cells and notes stop their keys from bubbling: a reload there would drop open work.
      const reload = e.key === "F5" || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "r");
      const typing = e.target instanceof Element && !!e.target.closest("input, textarea, [contenteditable=true]");
      // Ctrl+F5 and Ctrl+Shift+R reload as well, and nothing here answers them.
      const hard = reload && (e.key === "F5" ? e.ctrlKey || e.shiftKey : e.shiftKey);
      if (reload && (typing || hard) && !import.meta.env.DEV) e.preventDefault();
      if (e.isComposing) return;
      // While What's this? asks, only Shift F1 reaches the shell: the mode answers the rest.
      if (whatsThisOn() && chordOf(e) !== "Shift+F1") return;
      const run = shellKeys[chordOf(e)];
      if (!run) return;
      const top = topLayer();
      const chord = chordOf(e);
      // Under a sheet or dialog nothing in the shell answers.
      if (top && (top.kind === "sheet" || top.kind === "dialog")) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.nx-searchpanel)')) return;
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      if (live.current.search !== null && chord !== normalChord(KEYS.search)) return;
      if (run(e) === false) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onBubble = (e: KeyboardEvent) => {
      if (whatsThisOn()) return;
      // Under a dialog too: never the print dialog of the web view.
      if (chordOf(e) === normalChord(KEYS.car)) e.preventDefault();
      if (dispatchModuleKey(e, sRef.current.active)) return;
      // Only when the module did not answer Undo itself, so it never undoes twice.
      if (pressNoteUndo(e, sRef.current.active)) return;
      if (e.key === "Escape" && !e.defaultPrevented) {
        const t = topLayer();
        if (t && t.kind !== "sheet" && t.kind !== "dialog" && closeTopLayer()) e.preventDefault();
        return;
      }
      // Reload and find belong to the app, not the web view.
      if (import.meta.env.DEV) return;
      const c = chordOf(e);
      if (c === "Mod+R" || c === "F5" || c === "Mod+F" || c === "Mod+P" || c === "Mod+G") e.preventDefault();
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      // Until Vault moves, its own folder history owns the thumb buttons.
      if (!registry.places.has(sRef.current.active)) return;
      e.preventDefault();
      // As with the keys: under a dialog, a panel or Search nothing moves.
      if (live.current.search !== null || keyboardTaken() || document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')) return;
      if (e.type === "mouseup") (e.button === 3 ? back : forward)();
    };
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onBubble);
    window.addEventListener("mouseup", onMouse);
    window.addEventListener("mousedown", onMouse);
    return () => {
      window.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onBubble);
      window.removeEventListener("mouseup", onMouse);
      window.removeEventListener("mousedown", onMouse);
    };
  }, [back, forward, open, toggleSidebar]);

  // Files the system asks Helios to open wait here until Logs takes them.
  useEffect(() => {
    if (!registry.places.has("logs")) return; // the shipped Logs listens for itself
    let un: (() => void) | undefined;
    let off = false;
    listen<string[]>("helios://open-files", (e) => {
      pushOpenFiles(e.payload);
      sRef.current.activate("logs");
    })
      .then((f) => {
        if (off) f();
        else un = f;
      })
      .catch(() => {});
    return () => {
      off = true;
      un?.();
    };
  }, []);

  /* ---------- what is on screen ---------- */
  const waiting = landed && s.noOrgAccess && WAITS.has(active);
  const isNew = landed && !waiting && ready(active);
  const isLegacy = landed && !waiting && !ready(active) && active !== "today";
  const skip = useMemo(() => new Set<string>(registry.places.keys()), []);
  const { fullscreen } = useWindowState();

  // Classic dialogs anchored with `fixed inset-0` stay clear of the toolbar and the caption buttons.
  useLayoutEffect(() => {
    document.documentElement.dataset.ui = "next";
    document.documentElement.style.setProperty("--helios-titlebar-h", DRAWS_FRAME ? "48px" : "52px");
    return () => {
      delete document.documentElement.dataset.ui;
      document.documentElement.style.removeProperty("--helios-titlebar-h");
    };
  }, []);

  const [main, size] = useSize<HTMLElement>();
  const [box, setBox] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    const r = main.current?.getBoundingClientRect();
    if (r) setBox({ left: r.left, top: r.top, width: r.width, height: r.height });
  }, [size, shown, main]);

  const providerProps = useMemo(
    () => ({ enabled: s.user !== null && !s.noOrgAccess, visited: s.visited, active }),
    [s.user, s.noOrgAccess, s.visited, active],
  );
  const NoAccess = registry.slots.noAccess;
  const Kit = useKitGallery();

  return (
    <ShellContext.Provider value={shell}>
      <SlotsContext.Provider value={els}>
        <Providers list={registry.providers} props={providerProps}>
          <NxScope className={cx("nx-app", !shown && "nx-noside", over && "nx-narrow", overOpen && "nx-sideover", fullscreen && "nx-full")}>
            <div className="nx-win">
              <Sidebar placesRef={placesRef} />
              <Toolbar slots={slots} title={isLegacy || waiting ? placeInfo(active).label : null} />
              <main ref={main} className="nx-main">
                {[...s.visited].map((id) => (registry.places.has(id) && allowed(s, id) ? <Pane key={id} id={id} active={isNew && active === id} /> : null))}
                {waiting && (NoAccess ? <div className="nx-scene"><NoAccess /></div> : null)}
                {isLegacy && <div className="nx-well-fill" aria-hidden />}
              </main>
              {overOpen && <div className="nx-overscrim" onPointerDown={() => setOverOpen(false)} />}
            </div>
            <SearchPanel query={search} onClose={() => setSearch(null)} />
            <FloatShield on={isLegacy} />
            {Kit && <Kit />}
          </NxScope>
        </Providers>
      </SlotsContext.Provider>

      {/* Modules that have not moved yet, untouched, in an inset of their own.
          A sibling of the token scope: neither look can leak into the other. */}
      <div className={cx("nx-legacy", !isLegacy && "nx-gone")} style={box}>
        <div className="nx-legacybox">
          <ClassicModulePanes s={s} skip={skip} />
        </div>
      </div>
      {waiting && !NoAccess && (
        <div className="nx-legacy" style={box}>
          <NoAccessScreen email={s.user?.email ?? null} onRecheck={s.recheckOrgAccess} onSignOut={() => void s.signOut()} />
        </div>
      )}
      <ShellOverlays s={s} slots={overlaySlots} />
      {help && (HelpSlot ? <HelpSlot s={s} onClose={() => setHelp(false)} /> : <HelpModal open onClose={() => setHelp(false)} />)}
    </ShellContext.Provider>
  );
}

/** A plugin frame or a legacy canvas must not swallow the press that closes a menu. */
function FloatShield({ on }: { on: boolean }) {
  const open = useFloatOpen();
  return on && open ? <div className="nx-shield" onPointerDown={() => closeFloat()} /> : null;
}

type Gallery = React.ComponentType;
/** `?kit=1` in development only: every component in every state. */
function useKitGallery(): Gallery | null {
  const [C, setC] = useState<Gallery | null>(null);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (!new URLSearchParams(window.location.search).has("kit")) return;
    void import("../gallery/Gallery").then((m) => setC(() => m.Gallery));
  }, []);
  return C;
}
