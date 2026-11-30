import type { CursorEmitter, ViewStateEmitter } from "@helios/lib";

export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 4, 8] as const;

export interface PlaybackClock {
  now: () => number;
  frame: (cb: () => void) => number;
  cancel: (id: number) => void;
}
const realClock: PlaybackClock = {
  now: () => performance.now(),
  frame: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

interface Range { startUs: number; endUs: number }

/**
 * Runs the cursor along in real time, inside the zoom or the given extent, and
 * loops at its end. Scrubbing re-bases it. With nothing to play it stays off.
 */
export class Playback {
  #playing = false;
  #speed = 1;
  #subs = new Set<() => void>();
  #raf = 0;

  constructor(
    private cursor: CursorEmitter,
    private view: ViewStateEmitter,
    private extent: () => Range | null,
    private clock: PlaybackClock = realClock,
  ) {}

  get playing(): boolean { return this.#playing; }
  get speed(): number { return this.#speed; }
  subscribe = (cb: () => void): (() => void) => {
    this.#subs.add(cb);
    return () => void this.#subs.delete(cb);
  };
  #emit() { for (const s of [...this.#subs]) s(); }

  setSpeed(v: number): void {
    if (v === this.#speed || !(PLAYBACK_SPEEDS as readonly number[]).includes(v)) return;
    this.#speed = v;
    this.#emit();
  }

  /** Narrower than the run: the lap on screen. Null for the run. */
  window: (() => Range | null) | null = null;

  bounds(): Range | null {
    const own = this.window?.();
    if (own) return own.endUs - own.startUs > 1000 ? own : null;
    const ext = this.extent();
    const b = this.view.get().zoomRange ?? ext;
    return b && b.endUs - b.startUs > 1000 ? b : null;
  }

  toggle(): void { if (this.#playing) this.pause(); else this.play(); }

  pause(): void {
    if (!this.#playing) return;
    this.#playing = false;
    this.clock.cancel(this.#raf);
    this.#emit();
  }

  play(): void {
    if (this.#playing) return;
    const b0 = this.bounds();
    if (!b0) return;
    const inside = (us: number, b: Range) => us >= b.startUs && us < b.endUs;
    let wall = this.clock.now();
    let from = this.cursor.get();
    if (from >= b0.endUs - 1000 || from < b0.startUs) {
      from = Math.round(b0.startUs);
      this.cursor.emit(from);
    }
    let written = from;
    let was = inside(from, b0);
    this.#playing = true;
    this.#emit();
    const tick = () => {
      if (!this.#playing) return;
      const b = this.bounds();
      if (!b) return this.pause();
      const cur = this.cursor.get();
      if (cur !== written) {
        wall = this.clock.now();
        from = cur;
        was = inside(cur, b);
      }
      let next = Math.round(from + (this.clock.now() - wall) * 1000 * this.#speed);
      // Only running off the end from inside loops. A fresh zoom elsewhere does not yank the cursor.
      if (!inside(next, b) && was) {
        next = Math.round(b.startUs);
        wall = this.clock.now();
        from = next;
      }
      was = inside(next, b);
      written = next;
      this.cursor.emit(next);
      this.#raf = this.clock.frame(tick);
    };
    this.#raf = this.clock.frame(tick);
  }
}
