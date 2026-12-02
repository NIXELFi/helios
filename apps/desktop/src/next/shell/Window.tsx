import { useEffect, useState, type MouseEvent as RMouseEvent } from "react";
import { handleWindowDragMouseDown, tauriWindow } from "../../shell/windowDrag";
import heliosIcon from "../../assets/helios-icon.png";
import { DRAWS_FRAME, OS, openContextMenu } from "../kit";

type Win = NonNullable<ReturnType<typeof tauriWindow>>;

function control(label: string, act: (w: Win) => Promise<void>): void {
  const w = tauriWindow();
  if (!w) return;
  Promise.resolve()
    .then(() => act(w))
    .catch((e) => console.error(`[window] ${label} failed:`, e));
}

/** Maximized and full screen, as the window reports them. */
export function useWindowState(): { maximized: boolean; fullscreen: boolean } {
  const [st, set] = useState({ maximized: false, fullscreen: false });
  useEffect(() => {
    const w = tauriWindow();
    if (!w) return;
    let off = false;
    let un: (() => void) | null = null;
    const read = () => {
      Promise.all([w.isMaximized(), OS === "mac" ? w.isFullscreen() : Promise.resolve(false)])
        .then(([maximized, fullscreen]) => !off && set((s) => (s.maximized === maximized && s.fullscreen === fullscreen ? s : { maximized, fullscreen })))
        .catch(() => {});
    };
    read();
    w.onResized(read)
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
  return st;
}

/** Empty parts of the toolbar and the sidebar head move the window. */
export const dragProps = {
  onMouseDown: handleWindowDragMouseDown,
};

/** Right click on the empty toolbar of a frameless window. */
export function windowMenu(e: RMouseEvent, maximized: boolean): void {
  if (!DRAWS_FRAME) return;
  if ((e.target as Element).closest("button, input, label, a")) return;
  openContextMenu(e, [
    { label: maximized ? "Restore" : "Maximize", run: () => control("maximize", (w) => w.toggleMaximize()) },
    { label: "Minimize", run: () => control("minimize", (w) => w.minimize()) },
    "-",
    { label: "Close", keys: "Alt+F4", run: () => control("close", (w) => w.close()) },
  ]);
}

/** Windows caption buttons, 46 wide, as high as the toolbar. Not in the tab order: the system has its own keys. */
export function CaptionButtons({ maximized }: { maximized: boolean }) {
  if (!DRAWS_FRAME) return null;
  return (
    <div className="nx-caps">
      <button type="button" tabIndex={-1} aria-label="Minimize" onClick={() => control("minimize", (w) => w.minimize())}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M0 5.5h10" stroke="currentColor" /></svg>
      </button>
      <button type="button" tabIndex={-1} aria-label={maximized ? "Restore" : "Maximize"} onClick={() => control("maximize", (w) => w.toggleMaximize())}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden fill="none" stroke="currentColor">
          {maximized ? <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" /> : <rect x=".5" y=".5" width="9" height="9" />}
        </svg>
      </button>
      <button type="button" tabIndex={-1} aria-label="Close" className="nx-capclose" onClick={() => control("close", (w) => w.close())}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M.5 .5l9 9M9.5 .5l-9 9" stroke="currentColor" /></svg>
      </button>
    </div>
  );
}

/** The Helios mark, for the Windows sidebar head (the Mac keeps that corner for the traffic lights). */
export const HeliosMark = () => <img src={heliosIcon} alt="" draggable={false} data-boot-logo />;
