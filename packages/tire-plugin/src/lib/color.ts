// Colour maths shared by the charts, swatches and the colour picker. A series
// colour is a CSS colour, a theme token ("--nx-tr-speed"), or a shade of either
// ("shade(--nx-tr-speed|s=60|l=45)") resolved against the theme when drawn.

export type Hsl = { h: number; s: number; l: number };

export function hslHex({ h, s, l }: Hsl): string {
  const S = s / 100;
  const L = l / 100;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Parse #rgb / #rrggbb / rgb(…) into HSL; null for anything else. */
export function toHsl(c: string): Hsl | null {
  let r: number, g: number, b: number;
  const hex = c.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  const rgb = c.trim().match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (hex) {
    const v = hex[1].length === 3 ? hex[1].split("").map((x) => x + x).join("") : hex[1];
    [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
  } else if (rgb) [r, g, b] = [rgb[1], rgb[2], rgb[3]].map(Number);
  else return null;
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/** `base` at another saturation and / or luminosity (0–100). */
export function shade(base: string, m: { s?: number; l?: number }): string {
  if (m.s === undefined && m.l === undefined) return base;
  return `shade(${base}${m.s !== undefined ? `|s=${m.s}` : ""}${m.l !== undefined ? `|l=${m.l}` : ""})`;
}

function parseShade(c: string): { base: string; s?: number; l?: number } | null {
  if (!c.startsWith("shade(")) return null;
  const [base, ...rest] = c.slice(6, -1).split("|");
  const out: { base: string; s?: number; l?: number } = { base };
  for (const r of rest) out[r[0] as "s" | "l"] = Number(r.slice(2));
  return out;
}

/** A canvas-ready colour; `token` looks a theme token up. */
export function resolveWith(c: string, token: (name: string) => string): string {
  const sh = parseShade(c);
  const base = sh ? sh.base : c;
  const plain = base.startsWith("--") ? token(base) : base;
  if (!sh) return plain;
  const hsl = toHsl(plain);
  return hsl ? hslHex({ h: hsl.h, s: sh.s ?? hsl.s, l: sh.l ?? hsl.l }) : plain;
}

/** The same colour as a CSS value, for swatches. */
export function cssColor(c: string): string {
  const sh = parseShade(c);
  const base = sh ? sh.base : c;
  const css = base.startsWith("--") ? `var(${base})` : base;
  return sh ? `hsl(from ${css} h ${sh.s !== undefined ? `${sh.s}%` : "s"} ${sh.l !== undefined ? `${sh.l}%` : "l"})` : css;
}
