/**
 * How dark a picture really is. A mean says little (one black bolt, one white
 * face): what matters is whether even the bright part of the thing sinks into
 * the dark ground. A colored part is never touched: its color is a fact.
 */
import { useEffect, useState } from "react";

export interface Tone {
  /** 90th percentile of luma over the pixels of the thing, 0 to 255. */
  high: number;
  /** Mean saturation over them, 0 to 1. */
  sat: number;
}

export const DIM_HIGH = 124;
export const SATURATED = 0.28;
export const isDimTone = (t: Tone): boolean => t.high < DIM_HIGH && t.sat < SATURATED;

/** RGBA pixels, the background transparent. Null when there is nothing in it. Pure. */
export function toneOf(px: Uint8ClampedArray): Tone | null {
  const bins = new Uint32Array(256);
  let n = 0;
  let sat = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 200) continue;
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    bins[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]!++;
    const hi = Math.max(r, g, b);
    if (hi > 24) sat += (hi - Math.min(r, g, b)) / hi;
    n++;
  }
  if (!n) return null;
  let left = n * 0.1;
  let high = 255;
  while (high > 0 && left > bins[high]!) left -= bins[high--]!;
  return { high, sat: sat / n };
}

const W = 48;
const H = 36;
const known = new Map<string, Tone | null>();
const asked = new Map<string, Promise<Tone | null>>();

function read(url: string): Promise<Tone | null> {
  let p = asked.get(url);
  if (!p) {
    p = new Promise<Tone | null>((done) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = W;
          c.height = H;
          const g = c.getContext("2d", { willReadFrequently: true });
          if (!g) return done(null);
          g.drawImage(img, 0, 0, W, H);
          done(toneOf(g.getImageData(0, 0, W, H).data));
        } catch {
          done(null); // a picture that cannot be read back is drawn as it is
        }
      };
      img.onerror = () => done(null);
      img.src = url;
    }).then((t) => {
      asked.delete(url);
      known.set(url, t);
      if (known.size > 900) known.delete(known.keys().next().value as string);
      return t;
    });
    asked.set(url, p);
  }
  return p;
}

/** Does even the bright part of it sink into the dark ground? False until it is known. */
export function useDimPicture(url: string | null | undefined, enabled: boolean): boolean {
  const key = enabled && url ? url : null;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!key || known.has(key)) return;
    let live = true;
    void read(key).then(() => live && redraw((n) => n + 1));
    return () => {
      live = false;
    };
  }, [key]);
  const t = key ? known.get(key) : null;
  return !!t && isDimTone(t);
}
