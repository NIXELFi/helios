/**
 * What two pictures of a part do not share. Both are SolidWorks' own pictures,
 * cropped to the part: they are laid over each other at one scale, centred, and
 * every pixel that moved is marked. Nothing is claimed about what is not seen.
 */
import { useEffect, useState } from "react";
import { usePartPreview, type PartPreview } from "../../modules/vault/data/usePartPreview";

export interface PictureDiff {
  /** Share of the part's pixels that moved, 0 to 1. */
  share: number;
  /** Nothing a person would see. */
  same: boolean;
  /** Where, in parts of the frame: left, top, width, height. */
  box: [number, number, number, number] | null;
  /** The two pictures in one frame, and the marks over it. Data urls. */
  a: string;
  b: string;
  mask: string;
}

/** Under this much nobody sees it: edges move by a pixel in every rebuild. */
export const SAME_SHARE = 0.006;
const STEP = 38;

/** Marks per pixel, and how many of the part's pixels are marked. Pure. A lone pixel is noise. */
export function diffPixels(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, h: number): { mask: Uint8Array; changed: number; part: number; box: [number, number, number, number] | null } {
  const raw = new Uint8Array(w * h);
  let part = 0;
  for (let i = 0; i < w * h; i++) {
    const k = i * 4;
    const pa = a[k + 3]! > 90;
    const pb = b[k + 3]! > 90;
    if (pa || pb) part++;
    if (pa !== pb) raw[i] = 1;
    else if (pa) {
      const d = Math.abs(a[k]! - b[k]!) * 0.3 + Math.abs(a[k + 1]! - b[k + 1]!) * 0.59 + Math.abs(a[k + 2]! - b[k + 2]!) * 0.11;
      if (d > STEP) raw[i] = 1;
    }
  }
  const mask = new Uint8Array(w * h);
  let changed = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!raw[i]) continue;
      // Part of something at least a few pixels thick, or an outline that shifted by one.
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += raw[i + dy * w + dx]!;
      if (n < 6) continue;
      mask[i] = 1;
      changed++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return { mask, changed, part, box: x1 < 0 ? null : [x0 / w, y0 / h, (x1 - x0 + 1) / w, (y1 - y0 + 1) / h] };
}

const load = (url: string): Promise<HTMLImageElement> =>
  new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(new Error("picture"));
    i.src = url;
  });

const W = 480;
const H = 360;
const cache = new Map<string, Promise<PictureDiff | null>>();

async function compare(a: PartPreview, b: PartPreview): Promise<PictureDiff | null> {
  if (a.kind !== b.kind) return null;
  try {
    const [ia, ib] = await Promise.all([load(a.url), load(b.url)]);
    const s = Math.min((W - 16) / Math.max(ia.naturalWidth, ib.naturalWidth), (H - 16) / Math.max(ia.naturalHeight, ib.naturalHeight));
    const wa = ia.naturalWidth * s;
    const ha = ia.naturalHeight * s;
    const wb = ib.naturalWidth * s;
    const hb = ib.naturalHeight * s;
    const draw = (i: HTMLImageElement, x: number, y: number, w: number, h: number, k = 1) => {
      const c = document.createElement("canvas");
      c.width = Math.round(W * k);
      c.height = Math.round(H * k);
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g) throw new Error("canvas");
      g.drawImage(i, x * k, y * k, w * k, h * k);
      return { c, px: g.getImageData(0, 0, c.width, c.height).data };
    };
    // A new ear makes the crop wider on its side only: try where the edges meet, and the middle.
    const uw = Math.max(wa, wb);
    const uh = Math.max(ha, hb);
    const ox = (W - uw) / 2;
    const oy = (H - uh) / 2;
    const spots = [0, 0.5, 1].flatMap((fx) => [0, 0.5, 1].map((fy) => ({ ax: ox + (uw - wa) * fx, ay: oy + (uh - ha) * fy, bx: ox + (uw - wb) * fx, by: oy + (uh - hb) * fy })));
    const uniq = spots.filter((p, i) => spots.findIndex((q) => Math.abs(q.ax - p.ax) < 1 && Math.abs(q.ay - p.ay) < 1 && Math.abs(q.bx - p.bx) < 1 && Math.abs(q.by - p.by) < 1) === i);
    const K = 1 / 3;
    let best = uniq[0]!;
    if (uniq.length > 1) {
      let least = Infinity;
      for (const p of uniq) {
        const x = draw(ia, p.ax, p.ay, wa, ha, K);
        const y = draw(ib, p.bx, p.by, wb, hb, K);
        const n = diffPixels(x.px, y.px, x.c.width, x.c.height).changed;
        if (n < least) {
          least = n;
          best = p;
        }
      }
    }
    const da = draw(ia, best.ax, best.ay, wa, ha);
    const db = draw(ib, best.bx, best.by, wb, hb);
    const { mask, changed, part, box } = diffPixels(da.px, db.px, W, H);
    const m = document.createElement("canvas");
    m.width = W;
    m.height = H;
    const g = m.getContext("2d")!;
    const out = g.createImageData(W, H);
    for (let i = 0; i < mask.length; i++) if (mask[i]) out.data.set([0, 98, 190, 190], i * 4);
    g.putImageData(out, 0, 0);
    const share = part ? changed / part : 0;
    return { share, same: share < SAME_SHARE, box, a: da.c.toDataURL(), b: db.c.toDataURL(), mask: m.toDataURL() };
  } catch {
    return null; // a picture that cannot be read back is only shown, never judged
  }
}

/** Null: not known (one has no picture here, or it is still being read). */
export function usePictureDiff(a: { path: string | null; sha: string | null } | null, b: { path: string | null; sha: string | null } | null, name: string, size: "thumb" | "full", enabled = true): PictureDiff | null {
  const pa = usePartPreview(a?.path, a?.sha, { size, name, enabled: enabled && !!a, remote: true });
  const pb = usePartPreview(b?.path, b?.sha, { size, name, enabled: enabled && !!b, remote: true });
  const x = pa.status === "ready" ? pa.preview : null;
  const y = pb.status === "ready" ? pb.preview : null;
  const key = enabled && x && y && a?.sha && b?.sha ? `${a.sha}|${b.sha}|${size}` : null;
  const [got, setGot] = useState<{ key: string; d: PictureDiff | null } | null>(null);
  useEffect(() => {
    if (!key || !x || !y) return;
    let live = true;
    let p = cache.get(key);
    if (!p) {
      p = compare(x, y);
      cache.set(key, p);
      if (cache.size > 60) cache.delete(cache.keys().next().value as string);
    }
    void p.then((d) => live && setGot({ key, d }));
    return () => {
      live = false;
    };
    // The pictures are content addressed: the key is them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return got && got.key === key ? got.d : null;
}
