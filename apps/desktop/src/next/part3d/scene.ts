import { fit, easeOut, mix, screenBox, turn, turned, turnAbout, upAxis, fromView, zoomAt, VIEWS, type Camera, type Pad, type Quat, type Vec3, type ViewName } from "./math";
import { createContext, PartRenderer, samplePoints, type Quality } from "./renderer";
import type { PartModel } from "./mesh";

/**
 * One canvas, its WebGL context and its camera, without React. Draws only when
 * something changed, and never while hidden.
 */

export interface SceneEvents {
  /** First picture is up. */
  painted?: () => void;
  /** WebGL is gone and did not come back: show the poster. */
  failed?: (why: "nowebgl" | "slow" | "lost" | "error") => void;
  /** Zoomed in far enough that a finer mesh would show. */
  wantsFine?: () => void;
  moved?: () => void;
}

const MS_MOVE = 264;
/** Hidden longer than this gives the graphics memory back. */
export const PARK_MS = 20_000;
const LOST_MS = 4000;
/** Frames slower than this while turning cost a quality step. */
const SLOW_MS = 30;
/** The same while it turns by itself, at half the screen's rate. */
const DRIFT_SLOW_MS = 60;
const FINE_ZOOM = 2.2;
/** More than this is not drawn by the processor; the poster stays. */
const SOFTWARE_TRIANGLES = 150_000;

export class Scene {
  readonly canvas: HTMLCanvasElement;
  private renderer: PartRenderer | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private software = false;
  private model: PartModel | null = null;
  /** What `model` replaced, while `model` is the fine one. */
  private coarse: PartModel | null = null;
  private noFine = false;
  private points: Float32Array = new Float32Array(0);
  /** Framed so that all of it stays in the picture while it turns. Set before the model. */
  turns = false;
  private round: Float32Array | null = null;
  private get framed(): Float32Array {
    return this.turns ? (this.round ??= turned(this.points, this.up, this.pivot)) : this.points;
  }
  private cam: Camera = { q: [0, 0, 0, 1], x: 0, y: 0, scale: 1 };
  private home: Camera = this.cam;
  private up: Vec3 = [0, 1, 0];
  private pivot: Vec3 = [0, 0, 0];
  private w = 0;
  private h = 0;
  private frame = 0;
  private anim: { from: Camera; to: Camera; start: number } | null = null;
  private fitted = true;
  private moving = 0;
  /** The next frame is one of turning by itself. */
  private drifting = false;
  private lastFrame = 0;
  private slow = 0;
  private tier = 0;
  private hidden = false;
  private parked = false;
  private parkTimer: ReturnType<typeof setTimeout> | undefined;
  private lostTimer: ReturnType<typeof setTimeout> | undefined;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  private painted = false;
  private disposed = false;
  private dark = false;
  pad: Pad = 16;
  reduced = false;

  constructor(private host: HTMLElement, private events: SceneEvents = {}) {
    this.canvas = this.makeCanvas();
  }

  // ---- context

  private makeCanvas(): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.className = "nx-p3d-canvas";
    c.setAttribute("aria-hidden", "true");
    c.addEventListener("webglcontextlost", this.onLost);
    c.addEventListener("webglcontextrestored", this.onRestored);
    this.host.append(c);
    return c;
  }

  private start(): boolean {
    if (this.renderer) return true;
    try {
      if (!this.gl) {
        const s = createContext(this.canvas);
        if (!s) {
          this.events.failed?.("nowebgl");
          return false;
        }
        this.gl = s.gl;
        this.software = s.software;
        if (s.software) this.tier = 2;
      }
      if (this.gl.isContextLost()) {
        // Lost while parked: nobody is waiting for it yet.
        this.lostTimer ??= setTimeout(this.giveUp, LOST_MS);
        return false;
      }
      if (this.software && (this.model?.triangles ?? 0) > SOFTWARE_TRIANGLES) {
        this.events.failed?.("slow");
        return false;
      }
      this.renderer = new PartRenderer(this.gl);
      this.renderer.dark = this.dark;
      if (this.model) this.renderer.setModel(this.model);
      return true;
    } catch (e) {
      console.warn("part3d:", e);
      this.renderer = null;
      this.events.failed?.("error");
      return false;
    }
  }

  private giveUp = () => this.events.failed?.("lost");

  private onLost = (e: Event) => {
    e.preventDefault(); // or it never comes back
    this.renderer = null;
    this.stopFrame();
    this.painted = false;
    if (this.parked || this.disposed) return;
    clearTimeout(this.lostTimer);
    this.lostTimer = setTimeout(this.giveUp, LOST_MS);
  };

  private onRestored = () => {
    clearTimeout(this.lostTimer);
    this.lostTimer = undefined;
    if (this.disposed || this.parked) return;
    this.invalidate();
  };

  // ---- content

  /** A new object, or the same one finer (`keep`: the view stays). */
  setModel(m: PartModel | null, keep = false) {
    if (keep && this.noFine) return;
    this.coarse = keep && m ? (this.coarse ?? this.model) : null;
    if (!keep) this.noFine = false;
    this.model = m;
    if (!m) {
      this.renderer?.dispose();
      this.renderer = null;
      return;
    }
    if (!keep || !this.points.length) {
      this.points = samplePoints(m);
      this.round = null;
      const b = m.focus;
      this.pivot = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
      const q = fromView(m.view);
      this.up = upAxis(q);
      this.anim = null;
      this.painted = false;
      this.home = fit(this.framed, q, this.w || 1, this.h || 1, this.pad);
      this.cam = this.home;
      this.fitted = true;
    }
    if (this.renderer) {
      try {
        this.renderer.setModel(m);
      } catch (e) {
        console.warn("part3d:", e);
        this.events.failed?.("error");
        return;
      }
    }
    this.invalidate();
  }

  setDark(d: boolean) {
    this.dark = d;
    if (this.renderer) this.renderer.dark = d;
    this.invalidate();
  }

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    if (!this.model || !w || !h) return;
    const ratio = this.cam.scale / this.home.scale;
    this.home = fit(this.framed, this.home.q, w, h, this.pad);
    // A fitted view stays fitted; a chosen one keeps its zoom relative to it.
    this.cam = this.fitted ? fit(this.framed, this.cam.q, w, h, this.pad) : { ...this.cam, scale: this.home.scale * ratio };
    this.draw();
  }

  // ---- camera

  private get limits(): [number, number] {
    return [this.home.scale * 0.4, this.home.scale * 80];
  }

  private go(to: Camera) {
    if (this.reduced) {
      this.anim = null;
      this.cam = to;
      this.events.moved?.();
    } else this.anim = { from: this.cam, to, start: performance.now() };
    this.invalidate();
  }

  private goal(): Camera {
    return this.anim?.to ?? this.cam;
  }

  private act() {
    this.anim = null;
    this.moving = performance.now();
    this.invalidate();
    this.events.moved?.();
  }

  /** `round` is for one axis. */
  private setUp(up: Vec3) {
    this.up = up;
    this.round = null;
  }

  fit() {
    this.fitted = true;
    this.go(fit(this.framed, this.goal().q, this.w, this.h, this.pad));
  }

  /** The view it opened with. */
  reset() {
    this.fitted = true;
    this.setUp(upAxis(this.home.q));
    this.go(this.home);
  }

  view(name: ViewName) {
    this.fitted = true;
    const q = VIEWS[name];
    this.setUp([0, 1, 0]);
    this.go(fit(this.framed, q, this.w, this.h, this.pad));
  }

  /** Look from where another one looks. Same object, so the same place in it. */
  follow(o: Scene) {
    if (!this.model || !o.model) return;
    this.anim = null;
    this.setUp(o.up);
    this.cam = { q: o.cam.q, x: o.cam.x, y: o.cam.y, scale: this.home.scale * (o.cam.scale / (o.home.scale || 1)) };
    this.fitted = false;
    this.moving = performance.now();
    this.invalidate();
  }

  /** Radians, straight from the pointer. */
  turnBy(yaw: number, pitch: number) {
    this.cam = turnAbout(this.cam, turn(this.cam.q, this.up, yaw, pitch), this.pivot);
    this.fitted = false;
    this.act();
  }

  /** Turning by itself: nobody's hand, so it neither counts as moving (what is shown
   *  stays at its best, unless it is too slow) nor as a view somebody chose. */
  drift(yaw: number) {
    if (this.anim || this.hidden || this.disposed || !this.model) return;
    this.cam = turnAbout(this.cam, turn(this.cam.q, this.up, yaw, 0), this.pivot);
    this.drifting = true;
    // The fine mesh is for a hand that looks closely.
    if (this.coarse) this.dropFine();
    this.invalidate();
  }

  /** The same from a key or a button: eased. */
  stepTurn(yaw: number, pitch: number) {
    const g = this.goal();
    const q: Quat = turn(g.q, this.up, yaw, pitch);
    const refit = this.fitted;
    this.go(refit ? fit(this.framed, q, this.w, this.h, this.pad) : turnAbout(g, q, this.pivot));
  }

  panBy(dx: number, dy: number) {
    this.cam = { ...this.cam, x: this.cam.x - dx / this.cam.scale, y: this.cam.y + dy / this.cam.scale };
    this.fitted = false;
    this.act();
  }

  zoomBy(k: number, px = 0, py = 0) {
    this.cam = zoomAt(this.cam, k, px, py, ...this.limits);
    this.fitted = false;
    this.act();
  }

  stepZoom(k: number) {
    this.fitted = false;
    this.go(zoomAt(this.goal(), k, 0, 0, ...this.limits));
  }

  get zoom(): number {
    return this.cam.scale / (this.home.scale || 1);
  }

  /** For tests and the harness. */
  get state() {
    return { cam: this.cam, up: this.up, tier: this.tier, software: this.software, parked: this.parked, painted: this.painted, running: this.frame !== 0, box: screenBox(this.points, this.cam.q) };
  }

  // ---- visibility

  setHidden(hidden: boolean) {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    clearTimeout(this.parkTimer);
    if (hidden) {
      this.stopFrame();
      this.parkTimer = setTimeout(() => this.park(), PARK_MS);
    } else {
      this.parked = false;
      this.invalidate();
    }
  }

  /** Give the graphics memory back; the next frame uploads again. */
  private park() {
    this.parked = true;
    this.renderer?.dispose();
    this.renderer = null;
  }

  // ---- frames

  private stopFrame() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  invalidate() {
    if (this.frame || this.hidden || this.disposed || !this.model) return;
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    if (this.hidden || this.disposed || !this.model) return;
    if (this.anim) {
      const t = Math.min(1, (now - this.anim.start) / MS_MOVE);
      this.cam = t >= 1 ? this.anim.to : mix(this.anim.from, this.anim.to, easeOut(Math.max(0, t)));
      if (t >= 1) this.anim = null;
      this.moving = performance.now();
      this.events.moved?.();
    }
    this.measure(now);
    this.draw();
    this.drifting = false;
    if (this.anim) this.invalidate();
  };

  /** Slow frames while something moves lower the bar; it never goes back up, so it does not flicker. */
  private measure(now: number) {
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    const hand = performance.now() - this.moving <= 100;
    if (!hand && !this.drifting) return;
    // Longer is a pause, not a frame.
    if (dt > (hand ? 200 : 400)) return;
    this.slow = dt > (hand ? SLOW_MS : DRIFT_SLOW_MS) ? this.slow + 1 : Math.max(0, this.slow - 1);
    if (this.slow >= 8 && this.tier < 2) {
      this.tier++;
      this.slow = 0;
      if (this.coarse) {
        // The fine mesh is what is slow: back to the fast one, and stay there.
        this.noFine = true;
        this.dropFine();
      }
    }
  }

  private dropFine() {
    this.model = this.coarse!;
    this.coarse = null;
    this.renderer?.setModel(this.model);
  }

  private quality(): Quality {
    const full = Math.min(window.devicePixelRatio || 1, 2);
    const still = performance.now() - this.moving > 140 && !this.anim && !this.drifting;
    if (this.software) return { dpr: still ? Math.min(full, 1.5) : Math.min(full, 1), ao: false, lines: true };
    if (still || this.tier === 0) return { dpr: full, ao: true, lines: true };
    if (this.tier === 1) return { dpr: Math.min(full, 1.25), ao: false, lines: true };
    return { dpr: 1, ao: false, lines: (this.model?.triangles ?? 0) < 150_000 };
  }

  private draw() {
    if (this.hidden || this.disposed || !this.model || !this.w || !this.h || !this.start() || !this.renderer) return;
    this.renderer.render(this.cam, this.w, this.h, this.quality());
    // Once it stands still, again at full quality.
    clearTimeout(this.restTimer);
    const since = performance.now() - this.moving;
    if (this.tier > 0 && (this.drifting || since <= 140)) this.restTimer = setTimeout(() => this.invalidate(), this.drifting ? 600 : 160);
    if (this.model.hasFine && !this.coarse && !this.noFine && !this.software && since < 1000 && !this.drifting && this.zoom > FINE_ZOOM) this.events.wantsFine?.();
    if (!this.painted) {
      this.painted = true;
      this.events.painted?.();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFrame();
    for (const t of [this.parkTimer, this.lostTimer, this.restTimer]) clearTimeout(t);
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    // Browsers allow about 16 contexts; collection is too late to count on.
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl = null;
    this.canvas.remove();
    this.model = null;
  }
}
