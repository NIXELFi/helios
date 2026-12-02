import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DRAWS_FRAME, OS } from "./os";
import { watchBands } from "./bands";
import { closeTopLayer, topLayer } from "./layers";
import { FloatHost } from "./float";
import { TooltipHost } from "./Tooltip";

const PortalContext = createContext<HTMLElement | null>(null);

/** Where floating things go: inside the token scope, above everything. */
export function Portal({ children }: { children: ReactNode }) {
  const el = useContext(PortalContext);
  return el ? createPortal(children, el) : null;
}

/** Segoe is not on this machine (the Windows harness on a Mac): Inter stands in, set wider. */
function segoeMissing(): boolean {
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return false;
    const probe = "mmmmmmmmmmlli 0123456789";
    const w = (f: string) => {
      ctx.font = `20px ${f}`;
      return ctx.measureText(probe).width;
    };
    return w('"Segoe UI", monospace') === w("monospace") && w('"Segoe UI Variable Text", monospace') === w("monospace");
  } catch {
    return false;
  }
}

/** Classic scroll bars take space; overlay ones do not. Ask the system, do not guess from the OS. */
function barWidth(): number {
  const el = document.createElement("div");
  el.style.cssText = "position:absolute;top:-999px;width:80px;height:80px;overflow:scroll;scrollbar-width:auto";
  el.className = "nx-bar-probe";
  document.body.appendChild(el);
  const w = el.offsetWidth - el.clientWidth;
  el.remove();
  return w;
}

function query(name: string): string | null {
  if (!import.meta.env.DEV) return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

/**
 * The token scope. Everything the new look draws lives inside one of these, and
 * nothing else does: the classic modules hosted in the inset are siblings.
 * In development `?wide=1`, `?bars=classic` and `?contrast=more` force a test state.
 */
export function NxScope({ children, className, host = true }: { children: ReactNode; className?: string; host?: boolean }) {
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const standin = useMemo(() => OS === "win" && segoeMissing(), []);
  const bars = useMemo(() => query("bars") ?? (OS === "win" ? "classic" : barWidth() > 0 ? "classic" : "overlay"), []);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let mq: MediaQueryList | null = null;
    const read = () => {
      const dpr = window.devicePixelRatio || 1;
      el.style.setProperty("--nx-hair", `${Math.max(1, Math.floor(dpr)) / dpr}px`);
      mq?.removeEventListener?.("change", read);
      mq = window.matchMedia?.(`(resolution: ${dpr}dppx)`) ?? null;
      mq?.addEventListener?.("change", read);
    };
    read();
    return () => mq?.removeEventListener?.("change", read);
  }, []);

  useEffect(() => (bars === "classic" && root.current ? watchBands(root.current) : undefined), [bars]);

  // Selection goes quiet when another window has the keyboard.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const set = () => el.classList.toggle("nx-inactive", !document.hasFocus());
    const on = () => el.classList.remove("nx-inactive");
    const off = () => el.classList.add("nx-inactive");
    if (document.visibilityState === "visible") on();
    else set();
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || !host) return;
    const t = topLayer();
    if (!t || t.kind === "sheet" || t.kind === "dialog") return; // those trap their own keys
    e.preventDefault();
    e.stopPropagation();
    closeTopLayer();
  }, [host]);

  return (
    <div
      ref={root}
      className={"nx" + (className ? " " + className : "")}
      data-os={OS}
      data-frame={DRAWS_FRAME ? "drawn" : "native"}
      data-bars={bars}
      data-standin={standin ? "" : undefined}
      data-wide={query("wide") ? "" : undefined}
      data-contrast={query("contrast") ?? undefined}
      onKeyDown={onKeyDown}
    >
      <PortalContext.Provider value={portal}>
        {children}
        {host && portal && (
          <>
            <FloatHost />
            <TooltipHost root={root} />
          </>
        )}
      </PortalContext.Provider>
      <div ref={setPortal} className="nx-portal" />
      {host && <div className="nx-sr nx-live" role="status" aria-live="polite" />}
    </div>
  );
}

/** Say the result of the person's own act to a screen reader. Never on scrub or remote changes. */
export function announce(text: string): void {
  const all = document.querySelectorAll(".nx-live");
  const el = all[all.length - 1];
  if (!el) return;
  el.textContent = "";
  setTimeout(() => {
    el.textContent = text;
  }, 30);
}
