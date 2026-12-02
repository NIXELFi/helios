import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, type Ref } from "react";
import { IconDragDrop, IconRotate3d, IconArrowsMaximize, IconFocusCentered, IconPhoto, IconRotate2, IconZoomIn, IconZoomOut } from "@tabler/icons-react";
import { cx } from "../kit/cx";
import { ToolButton } from "../kit/Button";
import { Icon } from "../kit/Icon";
import { Stage } from "../kit/Stage";
import { KindTile, useIsDark, useNeedsLight } from "../kit/Picture";
import { reducedMotion } from "../kit/motion";
import { windowFocused } from "../../shell/windowFocus";
import { usePartPreview } from "../../modules/vault/data/usePartPreview";
import { meshNote, type PartModel } from "./mesh";
import { VIEW_ORDER, type Pad, type ViewName } from "./math";
import type { CamLink } from "./link";
import { Scene } from "./scene";
import { usePartMesh, type PartMeshStatus } from "./usePartMesh";
import "./part3d.css";

export interface PartHandle {
  fit: () => void;
  /** The view it opened with. */
  reset: () => void;
  view: (name: ViewName) => void;
  turn: (degrees: number) => void;
  zoom: (factor: number) => void;
  focus: () => void;
  /** The model instead of the picture, or back. */
  turnOn: (on: boolean) => void;
}

/** What is on the stage right now. `tile` is the kind icon. */
export type Showing = "model" | "poster" | "tile";

export interface PartViewState {
  showing: Showing;
  status: PartMeshStatus;
  model: PartModel | null;
  /** One line of fact for under the title, or null. */
  note: string | null;
  /** The picture is up and a model is there to turn. */
  canTurn: boolean;
}

export interface PartViewProps {
  /** What makes the picture draggable out of Helios. */
  dragOut?: { draggable?: true; onDragStart?: (e: React.DragEvent) => void };
  /** Local file and the LOCAL sha, or null and a version's sha. See `usePartPreview`. */
  path: string | null | undefined;
  sha: string | null | undefined;
  name: string;
  /** false keeps the poster: lists of candidates, a drag in progress. */
  live?: boolean;
  /**
   * `always` zooms with the wheel (a viewer). `focus` zooms only after a click
   * or with Ctrl or Cmd held, so a page under it still scrolls (Today).
   */
  wheel?: "always" | "focus";
  /** Clear pixels around the object when fitted: one number, or top, right, bottom, left (room for a title). Keep it stable. */
  pad?: Pad;
  className?: string;
  onState?: (s: PartViewState) => void;
  /** Tests and the gallery: draw this instead of reading a file. */
  model?: PartModel | null;
  /** Views that share one camera. */
  link?: CamLink;
  /**
   * The picture stays until a hand turns it: SolidWorks' camera and light are
   * not ours, and nobody asked for another picture. false: the model as soon as
   * it is there (two models under one camera, in Compare).
   */
  rest?: boolean;
  /** The model by itself as soon as it is there, slowly turning. A hand stops it for
   *  a while; the picture button, reduced motion and another window for good. */
  spin?: boolean;
  /** Draws the 3D button on the view itself. `PartStage` has it among its tools. */
  turnButton?: boolean;
}

/** Radians a second: once round in about 45 s. */
const SPIN = (Math.PI * 2) / 45;
/** Left alone for this long after a hand. */
const SPIN_REST_MS = 6000;
/** Nobody has touched the window for this long: it rests until somebody does. */
export const SPIN_IDLE_MS = 10 * 60_000;
/** New canvases for one object after its context was lost for good. */
const LOST_TRIES = 3;
/** Pixels of drag for a half turn. */
const TURN = Math.PI / 360;
const STEP = Math.PI / 12;

/**
 * The object itself: poster at once, then the model in its place. Fills its
 * parent. Use `PartStage` unless you lay out the stage yourself.
 */
export const PartView = forwardRef(function PartView(
  { path, sha, name, live = true, wheel = "always", pad = 16, className, onState, model: given, link, rest = true, spin = false, turnButton, dragOut }: PartViewProps,
  ref: Ref<PartHandle>,
) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const dark = useIsDark();
  const [webgl, setWebgl] = useState(true);
  const [up, setUp] = useState(false);
  const [fine, setFine] = useState<string | null>(null);

  const key = `${path ?? ""}|${sha ?? ""}|${name}`;
  const poster = usePartPreview(path, sha, { size: "full", name, enabled: given === undefined, remote: true });
  const read = usePartMesh(path, sha, { name, enabled: live && webgl && given === undefined });
  const finer = usePartMesh(path, sha, { name, detail: "fine", enabled: live && webgl && fine === key && read.status === "ready" });
  const model = given !== undefined ? given : read.model && read.status === "ready" ? read.model : null;
  const status: PartMeshStatus = given !== undefined ? (given ? "ready" : "empty") : read.status;

  const wantFine = useRef(() => {});
  wantFine.current = () => {
    if (given !== undefined) return;
    if (fine !== key) setFine(key);
    else if (finer.status === "ready" && finer.model) scene.current?.setModel(finer.model, true);
  };

  // Asked for by a drag, the button or a key, for this object only.
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const picture = given === undefined && poster.status === "ready" ? poster.preview : null;
  // "Back to the picture" is about this object, and stays.
  const [still, setStill] = useState<string | null>(null);
  const spins = spin && still !== key && !reducedMotion();
  const wanted = !rest || spins || askedFor === key || (!picture && (given !== undefined || poster.status !== "loading"));

  // Lost or too slow for that object says nothing about the next.
  const lost = useRef({ gone: false, tries: 0 });
  useEffect(() => {
    lost.current = { gone: false, tries: 0 };
    setWebgl(true);
  }, [key]);
  // A lost context often comes with sleep or a driver reset: try again when it is looked at again.
  useEffect(() => {
    if (!live) return;
    const again = () => {
      const l = lost.current;
      if (document.hidden || !l.gone || l.tries >= LOST_TRIES) return;
      l.gone = false;
      l.tries++;
      setWebgl(true);
    };
    again();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [live]);

  // ---- the scene lives as long as there is something to draw

  const need = live && webgl && !!model && wanted;
  useEffect(() => {
    const el = host.current;
    if (!need || !el) return;
    const s = new Scene(el, {
      painted: () => setUp(true),
      failed: (why) => {
        lost.current.gone = why === "lost";
        setUp(false);
        setWebgl(false);
      },
      wantsFine: () => wantFine.current(),
      moved: () => link?.moved(s),
    });
    const leave = link?.join(s);
    scene.current = s;
    s.reduced = reducedMotion();
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onMotion = () => (s.reduced = reducedMotion());
    mq?.addEventListener?.("change", onMotion);

    const size = () => s.resize(el.clientWidth, el.clientHeight);
    size();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(size);
    ro?.observe(el);
    let shown = true;
    const hide = () => s.setHidden(!shown || document.hidden);
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((e) => {
      shown = e[e.length - 1]!.isIntersecting;
      hide();
    });
    io?.observe(el);
    document.addEventListener("visibilitychange", hide);
    // Moved to a screen of another scale, or the zoom of the window changed.
    const redraw = () => s.invalidate();
    window.addEventListener("resize", redraw);
    return () => {
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("resize", redraw);
      mq?.removeEventListener?.("change", onMotion);
      leave?.();
      s.dispose();
      scene.current = null;
      setUp(false);
      // The next one starts with the fast mesh, and its zoom asks again.
      setFine(null);
    };
  }, [need, link]);

  const shownKey = useRef("");
  const padKey = typeof pad === "number" ? String(pad) : pad.join();
  useEffect(() => {
    const s = scene.current;
    if (!s || !model) return;
    s.pad = pad;
    s.turns = spins;
    const same = shownKey.current === key;
    shownKey.current = key;
    if (!same) setUp(false);
    s.setModel(model, false);
    link?.placed(s);
    // `need` is here so that a new scene gets its model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, need, key, padKey]);
  useEffect(() => {
    if (scene.current && model && finer.status === "ready" && finer.model && fine === key) scene.current.setModel(finer.model, true);
  }, [finer, fine, key, model]);
  useEffect(() => scene.current?.setDark(dark), [dark, need]);

  const touched = useRef(0);
  useEffect(() => {
    if (!spins || !up) return;
    let frame = 0;
    let last = 0;
    let input = performance.now();
    const onInput = () => (input = performance.now());
    const inputs = ["pointermove", "pointerdown", "keydown", "wheel"];
    for (const n of inputs) window.addEventListener(n, onInput, { capture: true, passive: true });
    const step = (t: number) => {
      frame = requestAnimationFrame(step);
      const dt = Math.min(0.1, (t - last) / 1000);
      // Behind another window (SolidWorks needs the graphics card) it rests.
      const idle = !drag.current && performance.now() - touched.current > SPIN_REST_MS && performance.now() - input < SPIN_IDLE_MS && !document.hidden && windowFocused();
      // Half the screen's rate is smooth enough for a slow turn.
      if (t - last < 30) return;
      last = t;
      if (idle && !scene.current?.reduced) scene.current?.drift(SPIN * dt);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      for (const n of inputs) window.removeEventListener(n, onInput, { capture: true });
    };
  }, [spins, up]);

  // ---- hands

  useImperativeHandle(ref, () => ({
    fit: () => scene.current?.fit(),
    reset: () => scene.current?.reset(),
    view: (n) => scene.current?.view(n),
    turn: (d) => scene.current?.stepTurn((d * Math.PI) / 180, 0),
    zoom: (k) => scene.current?.stepZoom(k),
    focus: () => host.current?.focus(),
    turnOn: (on) => setAskedFor(on ? key : null),
  }), [key]);

  const canTurn = live && webgl && !!model && !wanted;
  const drag = useRef<{ id: number; x: number; y: number; pan: boolean } | null>(null);
  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    if ((!up && !canTurn) || e.button === 2 || drag.current || (e.target as Element).closest("button")) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, pan: e.shiftKey || (e.button === 1 && e.ctrlKey) };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.dataset.drag = drag.current.pan ? "pan" : "turn";
    // The middle button is scrolling on Windows otherwise.
    e.preventDefault();
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    // A press is not a turn: the picture goes only when it is dragged.
    if (!up) {
      if (Math.hypot(dx, dy) < 4 || !canTurn) return;
      setAskedFor(key);
    }
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.pan) scene.current?.panBy(dx, dy);
    else scene.current?.turnBy(dx * TURN, dy * TURN);
  };
  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    touched.current = performance.now();
    delete e.currentTarget.dataset.drag;
  };

  useEffect(() => {
    const el = host.current;
    if (!el || !up) return;
    // React's wheel listener is passive and cannot stop the page.
    const onWheel = (e: WheelEvent) => {
      const pinch = e.ctrlKey || e.metaKey;
      if (wheel === "focus" && !pinch && document.activeElement !== el) return;
      e.preventDefault();
      touched.current = performance.now();
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
      const dy = Math.max(-240, Math.min(240, e.deltaY * unit));
      const b = el.getBoundingClientRect();
      // Rolling toward you comes closer is SolidWorks' way; away from you is
      // everyone else's, and what Helios does everywhere.
      scene.current?.zoomBy(Math.exp(-dy * (pinch ? 0.01 : 0.0018)), e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [up, wheel]);

  const onKey = useCallback((e: KeyboardEvent) => {
    const s = scene.current;
    if (!s || e.ctrlKey || e.metaKey || e.altKey) return;
    touched.current = performance.now();
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const a = arrows[e.key];
    if (a && e.shiftKey) s.panBy(a[0] * 40, a[1] * 40);
    else if (a) s.stepTurn(a[0] * STEP, a[1] * STEP);
    else if (e.key === "+" || e.key === "=") s.stepZoom(1.25);
    else if (e.key === "-" || e.key === "_") s.stepZoom(0.8);
    else if (e.key === "0" || e.key === "f" || e.key === "F") s.fit();
    else if (e.key === "Home") s.reset();
    else if (VIEW_ORDER[Number(e.key) - 1]) s.view(VIEW_ORDER[Number(e.key) - 1]!);
    else return;
    // Arrows must not also move the list behind.
    e.preventDefault();
    e.stopPropagation();
  }, []);

  // ---- what is showing

  const pic = picture;
  const light = useNeedsLight(pic, dark);
  const showing: Showing = up && model && wanted ? "model" : pic ? "poster" : "tile";
  const note = meshNote(model ?? read.model, given === undefined ? status : undefined);
  const told = useRef("");
  useEffect(() => {
    const t = `${showing}|${status}|${note ?? ""}|${key}|${canTurn}`;
    if (told.current === t) return;
    told.current = t;
    onState?.({ showing, status, model, note, canTurn });
  }, [showing, status, note, key, model, canTurn, onState]);

  return (
    <div
      ref={host}
      className={cx("nx-p3d", className)}
      data-showing={showing}
      data-status={status}
      data-turn={canTurn ? "" : undefined}
      tabIndex={up ? 0 : -1}
      role={up ? "application" : "img"}
      aria-roledescription={up ? "3D model" : undefined}
      aria-label={up ? `${name}, 3D. Arrow keys turn, plus and minus zoom, 0 fits.` : name}
      aria-busy={status === "loading" || undefined}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
      // A part that can be turned is turned by dragging it: then only the tool drags the file.
      {...(up || canTurn ? {} : dragOut ?? {})}
      onDoubleClick={up ? () => scene.current?.fit() : undefined}
      onKeyDown={up ? onKey : undefined}
    >
      {pic ? (
        <img
          className={cx("nx-p3d-poster", `nx-is-${pic.kind}`, light && "nx-p3d-light")}
          src={pic.url}
          alt=""
          draggable={false}
          decoding="async"
          style={{ maxWidth: `min(100%, ${Math.round(pic.width * 1.5)}px)`, maxHeight: `min(100%, ${Math.round(pic.height * 1.5)}px)` }}
        />
      ) : poster.status === "loading" && given === undefined ? null : (
        <span className="nx-p3d-tile">
          <KindTile name={name} />
        </span>
      )}
      {turnButton && (canTurn || (up && rest && picture)) && (
        <span className="nx-p3d-turn">
          {canTurn
            ? <ToolButton icon={IconRotate3d} label="Turn in 3D" onClick={() => { setStill(null); setAskedFor(key); host.current?.focus({ preventScroll: true }); }} />
            : <ToolButton icon={IconPhoto} label="Back to the picture" onClick={() => { setStill(key); setAskedFor(null); }} />}
        </span>
      )}
    </div>
  );
});

export interface PartStageProps extends PartViewProps {
  title?: ReactNode;
  height?: number | string;
  /** Adds the Full window button. */
  onFullWindow?: () => void;
  /** More tools, before the standard ones. */
  tools?: ReactNode;
  children?: ReactNode;
  stageClassName?: string;
}

/** The kit's stage with a part on it and its tools. */
export const PartStage = forwardRef(function PartStage(
  { title, height, onFullWindow, tools, children, stageClassName, onState, ...view }: PartStageProps,
  ref: Ref<PartHandle>,
) {
  const inner = useRef<PartHandle>(null);
  useImperativeHandle(ref, () => inner.current!, []);
  const [on, setOn] = useState(false);
  const [can, setCan] = useState(false);
  const [posted, setPosted] = useState(false);
  const state = useCallback((s: PartViewState) => {
    setOn(s.showing === "model");
    setCan(s.canTurn);
    if (s.showing === "poster") setPosted(true);
    else if (s.showing === "tile") setPosted(false);
    onState?.(s);
  }, [onState]);
  return (
    <Stage
      height={height}
      label={view.name}
      className={cx("nx-p3d-stage", stageClassName)}
      title={title}
      tools={
        on || can || tools || onFullWindow ? (
          <>
            {tools}
            {/* Only for a pointer that drags: nothing happens when it is pressed. */}
            {(on || can) && view.dragOut?.draggable && <span className="nx-tb" role="img" aria-label="Drag into SolidWorks" data-tip="Drag into SolidWorks" data-t="stage-drag" {...view.dragOut}><Icon as={IconDragDrop} /></span>}
            {can && <ToolButton icon={IconRotate3d} label="Turn in 3D" testId="stage-3d" onClick={() => { inner.current?.turnOn(true); inner.current?.focus(); }} />}
            {on && posted && view.rest !== false && <ToolButton icon={IconPhoto} label="Back to the picture" onClick={() => inner.current?.turnOn(false)} />}
            {on && (
              <>
                <ToolButton icon={IconRotate2} label="Turn" onClick={() => inner.current?.turn(30)} />
                <ToolButton icon={IconZoomOut} label="Zoom out" onClick={() => inner.current?.zoom(0.75)} />
                <ToolButton icon={IconZoomIn} label="Zoom in" onClick={() => inner.current?.zoom(1.34)} />
                <ToolButton icon={IconFocusCentered} label="Fit" onClick={() => inner.current?.fit()} />
              </>
            )}
            {onFullWindow && <ToolButton icon={IconArrowsMaximize} label="Full window" keys=" " onClick={onFullWindow} />}
          </>
        ) : undefined
      }
    >
      <PartView ref={inner} {...view} onState={state} />
      {children}
    </Stage>
  );
});
