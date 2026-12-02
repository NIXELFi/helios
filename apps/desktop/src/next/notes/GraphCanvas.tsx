import { useEffect, useRef, useState } from "react";
import { IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react";
import { nodeRadius } from "../../modules/amethyst/data/graph";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { ToolButton, cx, reducedMotion, subteamHue, tokens, useThemeTick } from "../kit";
import { useModuleLive } from "../shell";
import { teamCode } from "../system/teams";
import { placer, STEP } from "./graphLayout";
import { graphOf, settle } from "./store";

interface Props {
  vault: KbVault;
  active: string | null;
  /** Picks a note. Twice, or Enter in the list, reads it. */
  onPick?: (id: string) => void;
  onRead?: (id: string) => void;
  onClear?: () => void;
  /** Subteams, or islands when there are many notes, left out. */
  hidden?: ReadonlySet<string>;
  /** A picture only: no pointer, no buttons. Anchored to the right. */
  still?: boolean;
  className?: string;
}

const HUES = ["AED", "AEM", "BAT", "BRK", "CHA", "DAQ", "DRI", "DRV", "ENG", "HV", "LV", "OPS", "PER", "SUS"] as const;
const isPlain = (n: KbNote) => typeof n.frontmatter.subteam !== "string";

/** Every note a dot, every link a line. The layout rests as soon as it can; nothing moves after that but the hand. */
export function GraphCanvas({ vault, active, onPick, onRead, onClear, hidden, still, className }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useModuleLive();
  const tick = useThemeTick();
  const [hover, setHover] = useState<string | null>(null);
  const st = useRef({ active, hidden, hover: null as number | null, over: null as number | null, onPick, onRead, onClear, kick: () => {}, zoom: (_: number) => {}, fit: () => {}, center: (_: string) => {} });
  st.current.active = active;
  st.current.hidden = hidden;
  st.current.onPick = onPick;
  st.current.onRead = onRead;
  st.current.onClear = onClear;

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    const ctx = el?.getContext("2d");
    if (!el || !box || !ctx) return;
    const s = graphOf(vault);
    const isl = s.islands;
    const { nodes, edges, index, adjacency } = s.model;
    const t = tokens(el, ["ink", "ink2", "glyph", "line2", "content", "ring", "stage-flat", "font"]);
    const hue = Object.fromEntries(HUES.map((h) => [h, getComputedStyle(el).getPropertyValue(`--nx-t-${h}`).trim()]));
    const noteAt = vault.notes;
    const colors = noteAt.map((n) => {
      const code = teamCode(typeof n.frontmatter.subteam === "string" ? n.frontmatter.subteam : null);
      return code ? (hue[subteamHue(code)] ?? t.glyph) : isPlain(n) ? t.ink : t.glyph;
    });
    const dpr = window.devicePixelRatio || 1;
    const view = { k: 0, x: 0, y: 0 };
    let W = 0;
    let H = 0;
    let raf = 0;
    let touched = false;
    const isHidden = (i: number) => st.current.hidden?.has(isl ? isl.list[isl.of[i]!]!.key : nodes[i]!.subteam) ?? false;
    const islandHue = isl?.list.map((g) => {
      const code = teamCode(g.label);
      return code ? (hue[subteamHue(code)] ?? t.glyph) : t.glyph;
    });
    const most = Math.max(1, ...nodes.map((n) => n.deg));

    // Opened at a note: it and what it links to fill the stage, until the hand moves it or asks for all of it.
    let entry = still || st.current.active === null ? undefined : index.get(st.current.active);
    const few = nodes.length <= 60;
    const least = few ? (still ? 4.5 : 6) : nodes.length <= 240 ? 3.2 : 1.8;
    // Many notes: the dot says how much a note is leaned on, and grows with the picture up to a point.
    const radius = (i: number) => isl ? Math.max(still ? 1.1 : 1.6, Math.min(1.9, view.k) * (2.6 + 4.6 * Math.sqrt(nodes[i]!.deg / most))) : Math.max(least, nodeRadius(nodes[i]!) * Math.max(0.6, Math.min(1.9, Math.sqrt(view.k || 1) * 1.25)));
    const textOf = (i: number) => (nodes[i]!.title.length > 34 ? `${nodes[i]!.title.slice(0, 32)}...` : nodes[i]!.title);
    const widths = new Map<number, number>();
    const half = (i: number) => {
      let w = widths.get(i);
      if (w === undefined) {
        ctx.font = `600 12px ${t.font}`;
        w = ctx.measureText(textOf(i)).width / 2 + 4;
        widths.set(i, w);
      }
      return w;
    };
    /** The largest scale at which every dot AND the name under it stays on the stage. */
    const fit = () => {
      if (!W || !H) return;
      let on = nodes.map((_, i) => i).filter((i) => !isHidden(i));
      if (entry !== undefined && !isHidden(entry)) {
        const near = adjacency.get(entry);
        if (near?.size) on = on.filter((i) => i === entry || near.has(i));
      }
      if (!on.length) return;
      const named = !still && !isl && (on.length <= 40 || entry !== undefined);
      const pad = still ? 14 : 22;
      // The legend and the tools stand along the foot.
      const foot = still ? pad : 52;
      const box2 = (k: number) => {
        let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
        if (isl && entry === undefined) {
          for (const g of isl.list) {
            if (st.current.hidden?.has(g.key)) continue;
            a = Math.min(a, (g.x - g.r) * k); b = Math.max(b, (g.x + g.r) * k); c = Math.min(c, (g.y - g.r) * k - (still ? 0 : 22)); d = Math.max(d, (g.y + g.r) * k);
          }
          return { a, b, c, d };
        }
        for (const i of on) {
          const n = nodes[i]!;
          const w = named ? Math.max(12, half(i)) : 10;
          a = Math.min(a, n.x * k - w); b = Math.max(b, n.x * k + w); c = Math.min(c, n.y * k - 12); d = Math.max(d, n.y * k + (named ? 32 : 12));
        }
        return { a, b, c, d };
      };
      let lo = 0.02, hi = still ? 3 : 2.4;
      for (let s2 = 0; s2 < 18; s2++) {
        const k = (lo + hi) / 2;
        const q = box2(k);
        if (q.b - q.a <= W - pad * 2 && q.d - q.c <= H - pad - foot) lo = k;
        else hi = k;
      }
      const q = box2(lo);
      view.k = lo;
      view.x = W / 2 - (q.a + q.b) / 2;
      view.y = pad + (H - pad - foot) / 2 - (q.c + q.d) / 2;
    };
    const label = (text: string, x: number, y: number, bold: boolean) => {
      ctx.font = `${bold ? 600 : 400} 12px ${t.font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineJoin = "round";
      ctx.lineWidth = 4;
      ctx.strokeStyle = t["stage-flat"];
      ctx.strokeText(text, x, y);
      ctx.fillStyle = t.ink;
      ctx.fillText(text, x, y);
    };
    /** Many notes. At rest: islands and their names. Closer, or with one in hand: notes by name. */
    const drawIslands = (g: NonNullable<typeof isl>) => {
      const act = st.current.active !== null ? index.get(st.current.active) : undefined;
      const focus = st.current.hover ?? act;
      const near = focus !== undefined ? adjacency.get(focus) : undefined;
      const over = focus === undefined ? st.current.over : null;
      const X = (i: number) => nodes[i]!.x * view.k + view.x;
      const Y = (i: number) => nodes[i]!.y * view.k + view.y;
      const off = (j: number) => st.current.hidden?.has(g.list[j]!.key) ?? false;
      const lit = new Set<number>();
      if (focus !== undefined) { lit.add(g.of[focus]!); near?.forEach((i) => lit.add(g.of[i]!)); }
      if (over !== null) { lit.add(over); for (const p of g.between) { if (p.a === over) lit.add(p.b); if (p.b === over) lit.add(p.a); } }
      const dim = lit.size > 0;
      // Between islands: only those of the one under the hand. The thicker, the more links.
      if (over !== null) {
        const rows = g.between.filter((p) => p.a === over || p.b === over);
        ctx.strokeStyle = t.ink2;
        ctx.lineCap = "round";
        for (const p of rows) {
          if (off(p.a) || off(p.b)) continue;
          const A = g.list[p.a]!, B = g.list[p.b]!;
          const d = Math.hypot(B.x - A.x, B.y - A.y) || 1;
          const ux = (B.x - A.x) / d, uy = (B.y - A.y) / d;
          ctx.globalAlpha = 0.8;
          ctx.lineWidth = Math.min(5, 1 + Math.log2(p.n));
          ctx.beginPath();
          ctx.moveTo((A.x + ux * (A.r + 4)) * view.k + view.x, (A.y + uy * (A.r + 4)) * view.k + view.y);
          ctx.lineTo((B.x - ux * (B.r + 4)) * view.k + view.x, (B.y - uy * (B.r + 4)) * view.k + view.y);
          ctx.stroke();
        }
      }
      g.list.forEach((x, j) => {
        if (off(j)) return;
        ctx.globalAlpha = (dim && !lit.has(j) ? 0.04 : over === j ? 0.2 : 0.11) * (islandHue![j] === t.glyph ? 0.8 : 1);
        ctx.fillStyle = islandHue![j]!;
        ctx.beginPath();
        ctx.arc(x.x * view.k + view.x, x.y * view.k + view.y, x.r * view.k, 0, Math.PI * 2);
        ctx.fill();
      });
      if (focus !== undefined) {
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = t.ink2;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        near?.forEach((i) => { if (!isHidden(i) && !isHidden(focus)) { ctx.moveTo(X(focus), Y(focus)); ctx.lineTo(X(i), Y(i)); } });
        ctx.stroke();
      }
      nodes.forEach((_, i) => {
        if (isHidden(i)) return;
        const x = X(i), y = Y(i);
        if (x < -20 || y < -20 || x > W + 20 || y > H + 20) return;
        const r = radius(i);
        const on = i === focus || near?.has(i);
        ctx.globalAlpha = focus !== undefined ? (on ? 1 : 0.16) : dim && !lit.has(g.of[i]!) ? 0.18 : 0.9;
        ctx.fillStyle = islandHue![g.of[i]!]!;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        if (i === act) {
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2;
          ctx.strokeStyle = t.ring;
          ctx.beginPath();
          ctx.arc(x, y, r + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
      if (still) { ctx.globalAlpha = 1; return; }
      const room = placer();
      // Island names first: they are what the eye looks for.
      g.list.forEach((x, j) => {
        if (off(j)) return;
        const cx0 = x.x * view.k + view.x;
        const top = (x.y - x.r) * view.k + view.y;
        const foot = (x.y + x.r) * view.k + view.y;
        if (foot < 0 || top > H) return;
        ctx.font = `600 13px ${t.font}`;
        const w = ctx.measureText(x.label).width;
        ctx.font = `400 12px ${t.font}`;
        const c = String(x.ids.length);
        const cw = ctx.measureText(c).width;
        const full = w + 6 + cw;
        // Larger than the window: its name stays in sight at the edge.
        const ny = Math.max(8, top - 20);
        const nx = Math.max(10 + full / 2, Math.min(W - 10 - full / 2, cx0));
        if (cx0 + x.r * view.k < 0 || cx0 - x.r * view.k > W) return;
        if (!room.take({ x0: nx - full / 2 - 4, y0: ny - 2, x1: nx + full / 2 + 4, y1: ny + 17 })) return;
        ctx.globalAlpha = dim && !lit.has(j) ? 0.45 : 1;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.lineJoin = "round";
        ctx.lineWidth = 4;
        ctx.strokeStyle = t["stage-flat"];
        ctx.font = `600 13px ${t.font}`;
        ctx.strokeText(x.label, nx - full / 2, ny);
        ctx.fillStyle = t.ink;
        ctx.fillText(x.label, nx - full / 2, ny);
        ctx.font = `400 12px ${t.font}`;
        ctx.strokeText(c, nx - full / 2 + w + 6, ny + 0.5);
        ctx.fillStyle = t.ink2;
        ctx.fillText(c, nx - full / 2 + w + 6, ny + 0.5);
      });
      ctx.globalAlpha = 1;
      const order: number[] = [];
      if (focus !== undefined) {
        order.push(focus);
        if (near) order.push(...[...near].sort((a, b) => nodes[b]!.deg - nodes[a]!.deg).slice(0, 24));
      } else if (view.k > 1.15) order.push(...nodes.map((_, i) => i).sort((a, b) => nodes[b]!.deg - nodes[a]!.deg));
      for (const i of order) {
        if (isHidden(i)) continue;
        const x = X(i), y = Y(i), r = radius(i);
        if (x < -40 || y < -20 || x > W + 40 || y > H + 10) continue;
        const h2 = half(i);
        const nx = Math.max(h2 + 4, Math.min(W - h2 - 4, x));
        if (!room.take({ x0: nx - h2, y0: y + r + 3, x1: nx + h2, y1: y + r + 19 }) && i !== focus) continue;
        label(textOf(i), nx, y + r + 4, i === focus || i === act);
      }
    };
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (isl) return drawIslands(isl);
      const act = st.current.active !== null ? index.get(st.current.active) : undefined;
      const focus = st.current.hover ?? act;
      const near = focus !== undefined ? adjacency.get(focus) : undefined;
      const X = (i: number) => nodes[i]!.x * view.k + view.x;
      const Y = (i: number) => nodes[i]!.y * view.k + view.y;
      ctx.lineWidth = few ? 1.25 : 1;
      ctx.strokeStyle = t.glyph;
      ctx.globalAlpha = focus !== undefined ? (few ? 0.28 : 0.12) : few ? 0.8 : nodes.length <= 240 ? 0.5 : 0.3;
      ctx.beginPath();
      for (const e of edges) {
        if (isHidden(e.a) || isHidden(e.b)) continue;
        ctx.moveTo(X(e.a), Y(e.a));
        ctx.lineTo(X(e.b), Y(e.b));
      }
      ctx.stroke();
      if (focus !== undefined) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = t.ink2;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const e of edges) {
          if (e.a !== focus && e.b !== focus) continue;
          ctx.moveTo(X(e.a), Y(e.a));
          ctx.lineTo(X(e.b), Y(e.b));
        }
        ctx.stroke();
      }
      nodes.forEach((_, i) => {
        if (isHidden(i)) return;
        const r = radius(i);
        const on = i === focus || near?.has(i);
        ctx.globalAlpha = focus === undefined || on ? 1 : 0.22;
        ctx.fillStyle = colors[i]!;
        ctx.beginPath();
        if (isPlain(noteAt[i]!)) ctx.rect(X(i) - r * 0.85, Y(i) - r * 0.85, r * 1.7, r * 1.7);
        else ctx.arc(X(i), Y(i), r, 0, Math.PI * 2);
        ctx.fill();
        if (i === act) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = t.ring;
          ctx.beginPath();
          ctx.arc(X(i), Y(i), r + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
      ctx.globalAlpha = 1;
      if (!still) {
        // Names of what is in hand; every name when there is room for them.
        const names = new Set<number>();
        if (focus !== undefined) {
          names.add(focus);
          if (near && near.size <= 14) near.forEach((i) => names.add(i));
        } else if (nodes.length <= 40 || view.k > 1.5) nodes.forEach((_, i) => names.add(i));
        if (act !== undefined) names.add(act);
        // No name runs over another or over a dot: below it, else above, else not.
        const room = placer();
        nodes.forEach((_, i) => { if (!isHidden(i)) { const r = radius(i); room.block({ x0: X(i) - r, y0: Y(i) - r, x1: X(i) + r, y1: Y(i) + r }); } });
        for (const i of [...names].sort((a, b) => Number(b === focus) - Number(a === focus) || nodes[b]!.deg - nodes[a]!.deg)) {
          if (isHidden(i)) continue;
          const r = radius(i), h2 = half(i), x = X(i);
          const tops = [Y(i) + r + 5, Y(i) - r - 20];
          const y = tops.find((v) => room.take({ x0: x - h2, y0: v, x1: x + h2, y1: v + 15 })) ?? (i === focus || i === act ? tops[0]! : null);
          if (y !== null) label(textOf(i), x, y, i === focus || i === act);
        }
      }
    };
    const loop = () => {
      raf = 0;
      const rest = settle(s, reducedMotion() ? 40 : 9);
      if (!touched) fit();
      if (rest || !reducedMotion()) draw();
      if (!rest && liveRef) raf = requestAnimationFrame(loop);
    };
    let liveRef = live;
    const kick = () => {
      if (!raf && liveRef) raf = requestAnimationFrame(loop);
    };
    const size = () => {
      W = box.clientWidth;
      H = box.clientHeight;
      el.width = Math.max(1, Math.round(W * dpr));
      el.height = Math.max(1, Math.round(H * dpr));
      if (!touched || view.k === 0) fit();
      draw();
      kick();
    };
    st.current.kick = kick;
    const zoomAt = (f: number, mx: number, my: number) => {
      touched = true;
      const k = Math.min(5, Math.max(0.05, view.k * f));
      view.x = mx - ((mx - view.x) / view.k) * k;
      view.y = my - ((my - view.y) / view.k) * k;
      view.k = k;
      kick();
    };
    st.current.zoom = (f) => zoomAt(f, W / 2, H / 2);
    st.current.fit = () => {
      touched = false;
      entry = undefined;
      fit();
      kick();
    };
    st.current.center = (id) => {
      const i = index.get(id);
      if (i === undefined) return;
      touched = true;
      view.x = W / 2 - nodes[i]!.x * view.k;
      view.y = H / 2 - nodes[i]!.y * view.k;
      kick();
    };
    const at = (e: MouseEvent): number | null => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      let best: number | null = null;
      let d0 = 14;
      nodes.forEach((n, i) => {
        if (isHidden(i)) return;
        const d = Math.hypot(n.x * view.k + view.x - x, n.y * view.k + view.y - y);
        if (d < (isl ? Math.max(radius(i) + 2.5, view.k > 1.15 ? Math.min(9, STEP * 0.45 * view.k) : 0) : Math.max(8, nodeRadius(n) * 2)) && d < d0) {
          d0 = d;
          best = i;
        }
      });
      return best;
    };
    const islandAt = (e: MouseEvent): number | null => {
      if (!isl) return null;
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left - view.x) / view.k;
      const y = (e.clientY - r.top - view.y) / view.k;
      // Its name counts as it.
      const j = isl.list.findIndex((g) => !st.current.hidden?.has(g.key) && (Math.hypot(g.x - x, g.y - y) < g.r || (Math.abs(g.x - x) < 60 / view.k && y < g.y - g.r && y > g.y - g.r - 22 / view.k)));
      return j < 0 ? null : j;
    };
    /** One island fills the stage. */
    const showIsland = (j: number) => {
      const g = isl!.list[j]!;
      touched = true;
      view.k = Math.min(4, Math.min(W, H - 60) / (g.r * 2 + 16));
      view.x = W / 2 - g.x * view.k;
      view.y = H / 2 + 4 - g.y * view.k;
      kick();
    };
    let pan: { x: number; y: number; moved: boolean } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      pan = { x: e.clientX, y: e.clientY, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      if (pan) {
        const dx = e.clientX - pan.x;
        const dy = e.clientY - pan.y;
        if (!pan.moved && Math.hypot(dx, dy) < 4) return;
        pan = { x: e.clientX, y: e.clientY, moved: true };
        touched = true;
        view.x += dx;
        view.y += dy;
        return kick();
      }
      const i = at(e);
      const g = i === null ? islandAt(e) : null;
      if (i === st.current.hover && g === st.current.over) return;
      st.current.hover = i;
      st.current.over = g;
      setHover(i !== null ? nodes[i]!.title : g !== null ? isl!.list[g]!.label : null);
      kick();
    };
    const onUp = (e: PointerEvent) => {
      const p = pan;
      pan = null;
      if (!p || p.moved) return;
      const i = at(e);
      if (i === null) {
        // Closer than the whole picture, an island is the ground under the hand.
        const g = islandAt(e);
        if (g !== null && isl!.list[g]!.r * 2 * view.k < Math.min(W, H) * 0.6) showIsland(g);
        else if (g === null && isl) {
          // Beside every island: back to the whole picture, nothing picked.
          st.current.onClear?.();
          st.current.fit();
        }
        return;
      }
      // What was picked stays under the pointer.
      touched = true;
      st.current.onPick?.(nodes[i]!.id);
    };
    const onLeave = () => {
      if (st.current.hover === null && st.current.over === null) return;
      st.current.hover = null;
      st.current.over = null;
      setHover(null);
      kick();
    };
    const onDbl = (e: MouseEvent) => {
      const i = at(e);
      if (i !== null) st.current.onRead?.(nodes[i]!.id);
      else st.current.fit();
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0022)), e.clientX - r.left, e.clientY - r.top);
    };
    if (!still) {
      el.addEventListener("pointerdown", onDown);
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
      el.addEventListener("pointerleave", onLeave);
      el.addEventListener("dblclick", onDbl);
      el.addEventListener("wheel", onWheel, { passive: false });
    }
    size();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(size);
    ro?.observe(box);
    return () => {
      liveRef = false;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      st.current.kick = () => {};
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("dblclick", onDbl);
      el.removeEventListener("wheel", onWheel);
    };
  }, [vault, tick, live, still]);
  useEffect(() => st.current.kick(), [active, hidden]);

  return (
    <div ref={wrap} className={cx("nx-nt-graph", className)}>
      <canvas ref={canvas} role="img" aria-label={`${vault.notes.length} notes and how they link`} style={{ cursor: hover ? "pointer" : still ? "default" : "grab" }} />
      {!still && (
        <div className="nx-nt-gtools">
          <ToolButton icon={IconPlus} label="Closer" onClick={() => st.current.zoom(1.35)} />
          <ToolButton icon={IconMinus} label="Further" onClick={() => st.current.zoom(1 / 1.35)} />
          <ToolButton icon={IconFocusCentered} label="Show all" onClick={() => st.current.fit()} />
        </div>
      )}
    </div>
  );
}

/** One note and what it touches, set around it. Nothing moves. */
export function NearGraph({ vault, note, onPick }: { vault: KbVault; note: KbNote; onPick: (id: string) => void }) {
  const ids = [...new Set([...note.links, ...(vault.backlinks.get(note.id) ?? [])])].filter((id) => id !== note.id).slice(0, 8);
  const near = ids.map((id) => vault.resolve.get(id.toLowerCase())).filter((n): n is KbNote => !!n);
  if (near.length === 0) return null;
  const W = 318;
  const H = 176;
  const pos = near.map((_, i) => {
    const a = -Math.PI / 2 + 0.35 + (i / near.length) * Math.PI * 2;
    return { x: W / 2 + Math.cos(a) * 104, y: H / 2 - 4 + Math.sin(a) * 58 };
  });
  const fill = (n: KbNote) => {
    const c = teamCode(typeof n.frontmatter.subteam === "string" ? n.frontmatter.subteam : null);
    return c ? `var(--nx-t-${subteamHue(c)})` : "var(--nx-ink)";
  };
  const short = (s: string) => (s.length > 20 ? `${s.slice(0, 18)}...` : s);
  return (
    <svg className="nx-nt-near" viewBox={`0 0 ${W} ${H}`} aria-label={`Notes next to ${note.title}`}>
      {pos.map((p, i) => <line key={i} x1={W / 2} y1={H / 2 - 4} x2={p.x} y2={p.y} stroke="var(--nx-glyph)" strokeOpacity=".5" />)}
      <circle cx={W / 2} cy={H / 2 - 4} r={8} fill={fill(note)} stroke="var(--nx-stage-flat)" strokeWidth="3" />
      {near.map((n, i) => {
        const p = pos[i]!;
        return (
          <g key={n.id} role="link" tabIndex={-1} aria-label={n.title} className="nx-nt-neardot" onClick={() => onPick(n.id)}>
            <rect x={p.x - 50} y={p.y - 12} width={100} height={34} fill="transparent" />
            {isPlain(n) ? <rect x={p.x - 5} y={p.y - 5} width={10} height={10} fill={fill(n)} /> : <circle cx={p.x} cy={p.y} r={5.5} fill={fill(n)} />}
            <text x={Math.max(48, Math.min(W - 48, p.x))} y={p.y + (p.y < H / 2 - 4 ? -10 : 18)} textAnchor="middle">{short(n.title)}</text>
          </g>
        );
      })}
    </svg>
  );
}
