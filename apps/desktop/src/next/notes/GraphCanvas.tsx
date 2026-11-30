import { useEffect, useRef, useState } from "react";
import { IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react";
import { nodeRadius } from "../../modules/amethyst/data/graph";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { ToolButton, cx, reducedMotion, subteamHue, tokens, useThemeTick } from "../kit";
import { useModuleLive } from "../shell";
import { teamCode } from "../system/teams";
import { graphOf, settle } from "./store";

interface Props {
  vault: KbVault;
  active: string | null;
  /** Picks a note. Twice, or Enter in the list, reads it. */
  onPick?: (id: string) => void;
  onRead?: (id: string) => void;
  /** Subteams left out. */
  hidden?: ReadonlySet<string>;
  /** A picture only: no pointer, no buttons. Anchored to the right. */
  still?: boolean;
  className?: string;
}

const HUES = ["AED", "AEM", "BAT", "BRK", "CHA", "DAQ", "DRI", "DRV", "ENG", "HV", "LV", "OPS", "PER", "SUS"] as const;
const isPlain = (n: KbNote) => typeof n.frontmatter.subteam !== "string";

/** Every note a dot, every link a line. The layout rests as soon as it can; nothing moves after that but the hand. */
export function GraphCanvas({ vault, active, onPick, onRead, hidden, still, className }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useModuleLive();
  const tick = useThemeTick();
  const [hover, setHover] = useState<string | null>(null);
  const st = useRef({ active, hidden, hover: null as number | null, onPick, onRead, kick: () => {}, zoom: (_: number) => {}, fit: () => {}, center: (_: string) => {} });
  st.current.active = active;
  st.current.hidden = hidden;
  st.current.onPick = onPick;
  st.current.onRead = onRead;

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    const ctx = el?.getContext("2d");
    if (!el || !box || !ctx) return;
    const s = graphOf(vault);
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
    const isHidden = (i: number) => st.current.hidden?.has(nodes[i]!.subteam) ?? false;

    // Opened at a note: it and what it links to fill the stage, until the hand moves it or asks for all of it.
    let entry = still || st.current.active === null ? undefined : index.get(st.current.active);
    const few = nodes.length <= 60;
    const least = few ? (still ? 4.5 : 6) : nodes.length <= 240 ? 3.2 : 1.8;
    const radius = (i: number) => Math.max(least, nodeRadius(nodes[i]!) * Math.max(0.6, Math.min(1.9, Math.sqrt(view.k || 1) * 1.25)));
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
      const named = !still && (on.length <= 40 || entry !== undefined);
      const pad = still ? 14 : 22;
      // The legend and the tools stand along the foot.
      const foot = still ? pad : 52;
      const box2 = (k: number) => {
        let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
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
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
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
        for (const i of names) {
          if (isHidden(i)) continue;
          label(textOf(i), X(i), Y(i) + radius(i) + 5, i === focus || i === act);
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
        if (d < Math.max(8, nodeRadius(n) * 2) && d < d0) {
          d0 = d;
          best = i;
        }
      });
      return best;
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
      if (i === st.current.hover) return;
      st.current.hover = i;
      setHover(i === null ? null : nodes[i]!.title);
      kick();
    };
    const onUp = (e: PointerEvent) => {
      const p = pan;
      pan = null;
      if (!p || p.moved) return;
      const i = at(e);
      if (i === null) return;
      // What was picked stays under the pointer.
      touched = true;
      st.current.onPick?.(nodes[i]!.id);
    };
    const onLeave = () => {
      if (st.current.hover === null) return;
      st.current.hover = null;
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
