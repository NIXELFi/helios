// Colour swatch + popover: theme colours, a row of hues, and hue / saturation /
// lightness sliders with a hex field, so any shade can be picked; "Default"
// returns to the plot's own colour. Values are stored as hex.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { resolveColor } from "../charts/theme";
import { cssColor, hslHex, toHsl, type Hsl } from "../lib/color";
import { LOAD_COLORS } from "../lib/looks";
import { MODEL_COLORS } from "../project/actions";
import { cx } from "./kit";

const TOKENS = [...new Set([...LOAD_COLORS, ...MODEL_COLORS])].slice(0, 8);
/** Starting hues of the swatch row (degrees). */
const HUES = [0, 25, 45, 60, 90, 130, 165, 190, 210, 235, 270, 300, 330];

export { cssColor };

const W = 236;
const H = 268;

export function ColorPicker({ value, defaultColor, onChange, label = "Colour" }: { value?: string; defaultColor: string; onChange: (c: string | undefined) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [hsl, setHsl] = useState<Hsl>({ h: 210, s: 70, l: 50 });
  const [hexText, setHexText] = useState("");
  const dirty = useRef(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const cur = value ?? defaultColor;

  // Open at the current colour (tokens resolved through the theme).
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(window.innerWidth - W - 8, r.left)),
      top: r.bottom + 4 + H > window.innerHeight ? Math.max(8, r.top - H - 4) : r.bottom + 4,
    });
    const start = toHsl(resolveColor(cur, btn.current)) ?? { h: 210, s: 70, l: 50 };
    setHsl(start);
    setHexText(hslHex(start));
    dirty.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Re-place once the popover's real height is known: below the swatch, else above, always on screen.
  useLayoutEffect(() => {
    if (!open || !pos || !btn.current || !pop.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = pop.current.offsetHeight;
    const below = r.bottom + 4;
    const top = below + h <= window.innerHeight - 8 ? below : Math.max(8, Math.min(r.top - h - 4, window.innerHeight - h - 8));
    if (Math.abs(top - pos.top) > 1) setPos({ ...pos, top });
  }, [open, pos]);

  const commit = (next: Hsl = hsl) => {
    dirty.current = false;
    onChange(hslHex(next));
  };
  const close = () => {
    if (dirty.current) commit();
    setOpen(false);
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) closeRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeRef.current();
        btn.current?.focus();
      }
    };
    const shut = (e: Event) => {
      if (e.target instanceof Node && pop.current?.contains(e.target)) return;
      closeRef.current();
    };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", shut);
    document.addEventListener("scroll", shut, true);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", shut);
      document.removeEventListener("scroll", shut, true);
    };
  }, [open]);

  // Sliders preview live and save when released.
  const slide = (patch: Partial<Hsl>) => {
    const next = { ...hsl, ...patch };
    setHsl(next);
    setHexText(hslHex(next));
    dirty.current = true;
  };
  const pickHue = (h: number, grey = false) => {
    // Keep the chosen lightness; lift a washed-out saturation so the hue shows.
    const next = { h, s: grey ? 0 : hsl.s < 25 ? 70 : hsl.s, l: hsl.l };
    setHsl(next);
    setHexText(hslHex(next));
    commit(next);
  };
  const typedHex = () => {
    const t = hexText.trim();
    const h = toHsl(t.startsWith("#") ? t : `#${t}`);
    if (h) {
      setHsl(h);
      commit(h);
    } else setHexText(hslHex(hsl));
  };

  // Swatches show each hue at the current saturation and a readable lightness.
  const sw = { s: Math.max(hsl.s, 35), l: Math.min(70, Math.max(30, hsl.l)) };
  const now = hslHex(hsl);
  const release = { onPointerUp: () => dirty.current && commit(), onKeyUp: () => dirty.current && commit() };
  const track = (stops: string) => ({ background: `linear-gradient(to right, ${stops})` });

  return (
    <>
      <button ref={btn} type="button" className="tl-cp-sw" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <i style={{ background: cssColor(open ? now : cur) }} />
      </button>
      {open && pos && (
        <div ref={pop} className="tl-cp-pop" role="dialog" aria-label={label} style={{ left: pos.left, top: pos.top, width: W }}>
          <div className="tl-cp-lab">Theme</div>
          <div className="tl-cp-row tl-cp-row8">
            {TOKENS.map((t, i) => (
              <button key={t} type="button" className={cx("tl-cp-cell", t === cur && "tl-cp-on")} style={{ background: cssColor(t) }} aria-label={`Theme colour ${i + 1}`} title={`Theme colour ${i + 1}`} onClick={() => { onChange(t); setOpen(false); }} />
            ))}
          </div>
          <div className="tl-cp-lab">Hue</div>
          <div className="tl-cp-row">
            {HUES.map((h) => (
              <button key={h} type="button" className={cx("tl-cp-cell", hsl.s > 0 && Math.abs(hsl.h - h) < 1 && "tl-cp-on")} style={{ background: hslHex({ h, ...sw }) }} aria-label={`Hue ${h}°`} title={`Hue ${h}°`} onClick={() => pickHue(h)} />
            ))}
            <button type="button" className={cx("tl-cp-cell", hsl.s === 0 && "tl-cp-on")} style={{ background: hslHex({ h: 0, s: 0, l: sw.l }) }} aria-label="Grey" title="Grey" onClick={() => pickHue(hsl.h, true)} />
          </div>
          <label className="tl-cp-sl">
            <span>Hue</span>
            <input type="range" min={0} max={359} value={hsl.h} aria-label="Hue" style={track(`${[0, 60, 120, 180, 240, 300, 359].map((h) => hslHex({ h, s: Math.max(hsl.s, 35), l: 50 })).join(",")}`)} onChange={(e) => slide({ h: Number(e.target.value) })} {...release} />
          </label>
          <label className="tl-cp-sl">
            <span>Saturation</span>
            <input type="range" min={0} max={100} value={hsl.s} aria-label="Saturation" style={track(`${hslHex({ ...hsl, s: 0 })}, ${hslHex({ ...hsl, s: 100 })}`)} onChange={(e) => slide({ s: Number(e.target.value) })} {...release} />
          </label>
          <label className="tl-cp-sl">
            <span>Lightness</span>
            <input type="range" min={5} max={95} value={hsl.l} aria-label="Lightness" style={track(`${hslHex({ ...hsl, l: 5 })}, ${hslHex({ ...hsl, l: 50 })}, ${hslHex({ ...hsl, l: 95 })}`)} onChange={(e) => slide({ l: Number(e.target.value) })} {...release} />
          </label>
          <div className="tl-cp-foot">
            <i className="tl-cp-prev" style={{ background: now }} />
            <input
              className="tl-cp-hex nx-num"
              aria-label="Hex colour"
              value={hexText}
              spellCheck={false}
              onChange={(e) => setHexText(e.target.value)}
              onBlur={typedHex}
              onKeyDown={(e) => e.key === "Enter" && typedHex()}
            />
            <button type="button" className="nx-cmd" onClick={() => { dirty.current = false; onChange(undefined); setOpen(false); }} disabled={value === undefined}>
              Default
            </button>
          </div>
        </div>
      )}
    </>
  );
}
