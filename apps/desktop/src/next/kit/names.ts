import { nameTail, splitName } from "./format";

/**
 * How wide a name is in the list's own face. Cached: names repeat, faces do not
 * change. The canvas does not know tabular figures, which the app prints: their
 * width, and that of a hyphen between them, is read from the page once.
 */
const cache = new Map<string, number>();
let face = "";
let spacing = 0;
let digit = 0;
let hyphen = 0;
let ctx: CanvasRenderingContext2D | null | undefined;

function onPage(host: Element, text: string): number {
  const el = document.createElement("span");
  el.textContent = text;
  el.style.cssText = "position:absolute;visibility:hidden;white-space:pre;left:0;top:0";
  el.setAttribute("aria-hidden", "true");
  host.append(el);
  const w = el.getBoundingClientRect().width;
  el.remove();
  return w;
}

function readFace(): void {
  ctx = null;
  try {
    ctx = document.createElement("canvas").getContext("2d");
    const el = document.querySelector(".nx");
    if (!ctx || !el) return;
    const cs = getComputedStyle(el);
    face = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    spacing = parseFloat(cs.letterSpacing) || 0;
    const figures = () => {
      digit = onPage(el, "0".repeat(20)) / 20;
      hyphen = (onPage(el, "0-".repeat(20)) - 20 * digit) / 20;
    };
    figures();
    // Widths taken before the face arrived are of another face.
    void document.fonts?.load?.(face).then(() => { cache.clear(); figures(); }, () => {});
  } catch { /* no canvas: estimate */ }
}

export function nameWidth(text: string): number {
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  if (ctx === undefined) readFace();
  let w = text.length * 7.4;
  if (ctx && face) {
    ctx.font = face;
    w = 0;
    for (const part of text.split(/([0-9-]+)/)) {
      if (!part) continue;
      if (digit > 0 && /^[0-9-]/.test(part)) for (const c of part) w += c === "-" ? hyphen : digit;
      else w += ctx.measureText(part).width + spacing * part.length;
    }
  }
  if (cache.size > 20_000) cache.clear();
  cache.set(text, w);
  return w;
}

/** Lines of a name, broken where people break one. A word longer than a line is broken where its case changes, then anywhere. */
function wrapName(text: string, fits: (t: string) => boolean): string[] {
  const bits = text.split(/(?<=[_ -])/).flatMap((w) => {
    if (fits(w.trimEnd())) return [w];
    return w.split(/(?<=[a-z0-9])(?=[A-Z])/).flatMap((x) => {
      const out: string[] = [];
      let rest = x;
      while (rest && !fits(rest.trimEnd())) {
        let n = rest.length - 1;
        while (n > 1 && !fits(rest.slice(0, n))) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      return rest ? [...out, rest] : out;
    });
  });
  const lines: string[] = [];
  let cur = "";
  for (const b of bits) {
    if (cur && !fits((cur + b).trimEnd())) {
      lines.push(cur.trimEnd());
      cur = b;
    } else cur += b;
  }
  if (cur) lines.push(cur.trimEnd());
  return lines;
}

/**
 * A name under its picture. Parts never print the extension. A name that is too
 * long for two lines drops the extension of an assembly or drawing (`bare`: the
 * line below says which it is), then takes up to `max` lines, and only then loses its
 * middle, with its last word whole.
 */
export function nameLines(full: string, room: number, width: (t: string) => number = (t) => t.length, max = 3): { lines: string[]; bare: boolean; cut: boolean } {
  const fits = (t: string) => width(t) <= room;
  const name = full.replace(/\.sldprt$/i, "");
  const stem = name.replace(/\.(sldasm|slddrw)$/i, "");
  const whole = wrapName(name, fits);
  const short = wrapName(stem, fits);
  const bare = stem !== name;
  if (whole.length <= 2) return { lines: whole, bare: false, cut: false };
  if (short.length <= max) return { lines: short, bare, cut: false };
  const [st, ext] = splitName(stem);
  const word = nameTail(st);
  const head = short.slice(0, max - 1);
  // What the third line starts from: the name after the two that are whole.
  let at = 0;
  for (const l of head) at = stem.indexOf(l, at) + l.length;
  const rest = st.slice(at).trimStart();
  let end = word + ext;
  if (!end || !fits(`...${end}`)) end = st.slice(-5) + ext;
  let k = Math.max(0, rest.length - word.length);
  while (k > 0 && !fits(`${rest.slice(0, k).trimEnd()}...${end}`)) k--;
  // Whole words in front of the dots, where there is one.
  const sep = rest.slice(0, k).search(/[_ -][^_ -]*$/);
  if (sep > 0) k = sep;
  return { lines: [...head, `${rest.slice(0, k).trimEnd()}...${end}`], bare, cut: true };
}
