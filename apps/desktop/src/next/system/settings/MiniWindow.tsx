import { useId } from "react";
import carLight from "../../art/car-light.webp";
import carDark from "../../art/car-dark.webp";

/** A drawing of a screen, in the colors it would have. Never a picture of real data. */
export type MiniKind = "today" | "projects" | "logs" | "vault" | "last";
export type MiniTheme = "light" | "dark";

const C = {
  light: { page: "#FFFFFF", side: "#F5F2EE", stage: "#EFEBE6", ink: "#211D1A", soft: "#CFC8C0", well: "#E8E4DF", line: "#E7E2DC", accent: "#8C1D40", sus: "#05896C", sus2: "#A2D4C2", cha: "#5066DE", cha2: "#B3C5FE", brk: "#C2337B", tr: ["#1F6FD0", "#B43A75", "#1B8A57"] },
  dark: { page: "#1F1D1C", side: "#292624", stage: "#35302D", ink: "#F1EDEA", soft: "#4A4541", well: "#3A3633", line: "#35312E", accent: "#9D3350", sus: "#3BA889", sus2: "#265B4B", cha: "#6D87FB", cha2: "#3C4B87", brk: "#E25A99", tr: ["#6FB0FF", "#F388BC", "#5FCF96"] },
} as const;

const W = 288;
const H = 178;

function wave(seed: number, y: number, amp: number): string {
  let d = "";
  for (let i = 0; i <= 44; i++) {
    const x = 66 + i * 4.8;
    const v = Math.sin(i * 0.42 + seed) * 0.6 + Math.sin(i * 0.97 + seed * 2.3) * 0.4;
    d += `${i ? "L" : "M"}${x.toFixed(1)} ${(y + v * amp).toFixed(1)}`;
  }
  return d;
}

function Body({ kind, t }: { kind: MiniKind; t: MiniTheme }) {
  const c = C[t];
  const bar = (x: number, y: number, w: number, h: number, fill: string, r = 2) => <rect key={`${x}-${y}-${w}`} x={x} y={y} width={w} height={h} rx={r} fill={fill} />;
  if (kind === "projects")
    return (
      <>
        {[0, 1, 2, 3, 4, 5, 6].map((i) => bar(64, 32 + i * 20, [44, 60, 38, 52, 40, 56, 30][i]!, 4, i === 2 ? c.ink : c.soft))}
        {bar(140, 29, 44, 10, c.sus)}{bar(158, 49, 40, 10, c.cha)}{bar(176, 69, 58, 10, c.sus)}{bar(196, 89, 36, 10, c.brk)}{bar(210, 109, 60, 10, c.cha2)}{bar(224, 129, 46, 10, c.sus2)}
        <path d="M202 22V166" stroke={c.accent} strokeWidth="2" />
      </>
    );
  if (kind === "logs")
    return (
      <>
        {[0, 1, 2].map((i) => <path key={i} d={wave(i * 1.7 + 0.4, 46 + i * 44, 13)} fill="none" stroke={c.tr[i]} strokeWidth="1.8" strokeLinejoin="round" />)}
        {[0, 1].map((i) => <path key={i} d={`M58 ${68 + i * 44}H288`} stroke={c.line} />)}
        <path d="M188 22V170" stroke={c.ink} strokeWidth="1.2" />
      </>
    );
  if (kind === "vault")
    return (
      <>
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <g key={i}>
            {i === 3 && <rect x={60} y={29 + i * 17 - 5} width={138} height={14} rx={3} fill={c.accent} />}
            {bar(66, 29 + i * 17 - 1, 8, 6, i === 3 ? "#ffffff" : c.well)}
            {bar(80, 29 + i * 17, [74, 52, 84, 68, 46, 78, 60, 40][i]!, 4, i === 3 ? "#ffffff" : c.ink)}
          </g>
        ))}
        <rect x={204} y={18} width={84} height={160} fill={t === "light" ? "#FAF8F6" : "#252321"} />
        <rect x={204} y={18} width={84} height={58} fill={c.stage} />
        <image href={t === "light" ? carLight : carDark} x={208} y={24} width={76} height={46} preserveAspectRatio="xMidYMid meet" />
        {bar(212, 86, 54, 5, c.ink)}{bar(212, 97, 38, 4, c.soft)}{bar(212, 112, 26, 11, c.accent, 3)}
      </>
    );
  return (
    <>
      <rect x={54} y={22} width={176} height={78} fill={c.stage} />
      <image href={t === "light" ? carLight : carDark} x={112} y={26} width={116} height={70} preserveAspectRatio="xMidYMid meet" />
      {bar(64, 32, 54, 6, c.ink)}{bar(64, 84, 26, 9, c.accent, 3)}
      {[0, 1, 2, 3].map((i) => bar(64 + i * 41, 107, 35, 22, c.well, 3))}
      {bar(64, 138, 84, 8, c.sus, 3)}{bar(110, 153, 96, 8, c.sus2, 3)}
      {[0, 1, 2, 3, 4, 5].map((i) => bar(240, 32 + i * 15, 38 - (i % 3) * 6, 4, i ? c.soft : c.ink))}
    </>
  );
}

function Screen({ kind, t }: { kind: MiniKind; t: MiniTheme }) {
  const c = C[t];
  return (
    <>
      <rect width={W} height={H} fill={c.page} />
      <rect width={54} height={H} fill={c.side} />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => <rect key={i} x={12} y={25 + i * 12} width={i === 0 ? 30 : 26 + ((i * 7) % 9)} height={i === 0 ? 4 : 3} rx={1.5} fill={i === 0 ? c.ink : c.soft} />)}
      <rect x={64} y={10} width={40} height={5} rx={2} fill={c.ink} />
      <Body kind={kind === "last" ? "vault" : kind} t={t} />
    </>
  );
}

export function MiniWindow({ kind, theme }: { kind: MiniKind; theme: MiniTheme | "both" }) {
  const id = useId();
  return (
    <svg className="nx-sys-mini" viewBox={`0 0 ${W} ${H}`} aria-hidden>
      {kind === "last" ? (
        <>
          <rect width={W} height={H} fill={C[theme === "both" ? "light" : theme].stage} />
          <g transform="translate(0 0) scale(.82)"><Screen kind="logs" t={theme === "both" ? "light" : theme} /><rect width={W} height={H} fill="none" stroke={C[theme === "both" ? "light" : theme].line} strokeWidth="1.4" /></g>
          <g transform={`translate(${W * 0.18} ${H * 0.18}) scale(.82)`}><Screen kind="vault" t={theme === "both" ? "light" : theme} /><rect width={W} height={H} fill="none" stroke={C[theme === "both" ? "light" : theme].soft} strokeWidth="1.4" /></g>
        </>
      ) : theme === "both" ? (
        <>
          <defs><clipPath id={id}><path d={`M166 0H${W}V${H}H122z`} /></clipPath></defs>
          <Screen kind={kind} t="light" />
          <g clipPath={`url(#${id})`}><Screen kind={kind} t="dark" /></g>
        </>
      ) : (
        <Screen kind={kind} t={theme} />
      )}
    </svg>
  );
}
