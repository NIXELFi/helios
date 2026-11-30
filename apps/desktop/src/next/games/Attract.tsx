import type { GameId } from "../../modules/games/api";

/* One frame of each game, in the game's own colors, for the cabinet's screen. 100 by 74. */

const snake = [[12, 5], [11, 5], [10, 5], [9, 5], [9, 6], [9, 7], [8, 7], [7, 7], [6, 7], [6, 6], [6, 5], [5, 5]] as const;
const bricks = ["#9D3350", "#AE4430", "#BD4D00", "#D8831A", "#F4B928"];
const tiles: readonly (readonly [number, number, number, string, string])[] = [[0, 0, 2, "#3A3D45", "#D8DCE2"], [1, 0, 8, "#6B5730", "#fff"], [3, 0, 4, "#4A4534", "#E8E2D4"], [0, 1, 16, "#8A6A22", "#fff"], [1, 1, 64, "#B0395C", "#fff"], [2, 1, 2, "#3A3D45", "#D8DCE2"], [1, 2, 256, "#C9A227", "#17181C"], [2, 2, 32, "#A8472E", "#fff"], [3, 3, 1024, "#FFC627", "#17181C"], [0, 3, 4, "#4A4534", "#E8E2D4"]];
const stack: readonly (readonly [number, number, string])[] = [[0, 11, "#5066DE"], [1, 11, "#5066DE"], [2, 11, "#E06A1A"], [3, 11, "#E06A1A"], [4, 11, "#E06A1A"], [6, 11, "#2FA887"], [7, 11, "#2FA887"], [8, 11, "#9D3350"], [9, 11, "#9D3350"], [0, 10, "#5066DE"], [1, 10, "#E5C43A"], [2, 10, "#E5C43A"], [4, 10, "#E06A1A"], [7, 10, "#2FA887"], [8, 10, "#2FA887"], [9, 10, "#9D3350"], [1, 9, "#E5C43A"], [2, 9, "#E5C43A"], [9, 9, "#9D3350"], [4, 3, "#4FB9D8"], [4, 4, "#4FB9D8"], [4, 5, "#4FB9D8"], [4, 6, "#4FB9D8"]];

export function Attract({ game }: { game: GameId }) {
  return (
    <svg viewBox="0 0 100 74" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="100" height="74" fill="#1F1D1C" />
      {game === "snake" && (
        <>
          <path d={Array.from({ length: 16 }, (_, i) => `M${(i + 1) * 6} 0V74`).join("") + Array.from({ length: 12 }, (_, i) => `M0 ${(i + 1) * 6}H100`).join("")} stroke="#2A2725" />
          {snake.map(([x, y], i) => <rect key={i} x={x * 6 + 0.6} y={y * 6 + 0.6} width="4.8" height="4.8" rx="1.2" fill={i === 0 ? "#B0395C" : `rgb(${157 - i * 5} ${51 - i * 1} ${80 - i * 3})`} />)}
          <circle cx="87" cy="33" r="2.8" fill="#FFC627" /><circle cx="87" cy="33" r="5" fill="#FFC627" opacity=".2" />
        </>
      )}
      {game === "breakout" && (
        <>
          {bricks.map((c, r) => Array.from({ length: 10 }, (_, k) => ((r * 10 + k) % 13 === 7 || (r > 3 && k > 5 && k < 9) ? null : <rect key={`${r}${k}`} x={k * 10 + 0.8} y={8 + r * 6} width="8.4" height="4.6" rx="1" fill={c} />)))}
          <circle cx="62" cy="50" r="1.8" fill="#D8DCE2" /><circle cx="59" cy="54" r="1.3" fill="#D8DCE2" opacity=".4" /><circle cx="56" cy="58" r="1" fill="#D8DCE2" opacity=".2" />
          <rect x="40" y="66" width="20" height="3" rx="1.5" fill="#F1EDEA" />
        </>
      )}
      {game === "flappy" && (
        <>
          <path d="M0 52L14 44 26 50 44 38 60 48 76 40 100 50V74H0Z" fill="#17181D" />
          {[[34, 24, 48], [70, 34, 58]].map(([x, a, b]) => <g key={x}><rect x={x} y="0" width="11" height={a} fill="#5A534D" /><rect x={x! - 1.5} y={a! - 4} width="14" height="4" fill="#9D3350" /><rect x={x} y={b} width="11" height={74 - b!} fill="#5A534D" /><rect x={x! - 1.5} y={b} width="14" height="4" fill="#8C1D40" /></g>)}
          <path d="M18 35l-9-3v6z" fill="#D89E10" /><circle cx="20" cy="35" r="4.6" fill="#FFC627" /><circle cx="21.8" cy="33.6" r=".9" fill="#16171B" />
          <path d="M0 72H100" stroke="#FFC627" strokeWidth="2" strokeDasharray="5 5" opacity=".6" />
        </>
      )}
      {game === "2048" && (
        <g transform="translate(16 3)">
          {Array.from({ length: 16 }, (_, i) => <rect key={i} x={(i % 4) * 17} y={Math.floor(i / 4) * 17} width="15.4" height="15.4" rx="2" fill="#191A1F" />)}
          {tiles.map(([x, y, n, bg, ink]) => <g key={`${x}${y}`}><rect x={x * 17} y={y * 17} width="15.4" height="15.4" rx="2" fill={bg} /><text x={x * 17 + 7.7} y={y * 17 + 10.4} textAnchor="middle" fontSize={n > 99 ? 6 : 7.4} fontWeight="700" fill={ink}>{n}</text></g>)}
        </g>
      )}
      {game === "tetris" && (
        <g transform="translate(20 1)">
          <rect width="60" height="72" fill="#2A2725" />
          <path d={Array.from({ length: 9 }, (_, i) => `M${(i + 1) * 6} 0V72`).join("") + Array.from({ length: 11 }, (_, i) => `M0 ${(i + 1) * 6}H60`).join("")} stroke="#1A1B20" strokeWidth=".6" />
          {stack.map(([x, y, c]) => <rect key={`${x}-${y}`} x={x * 6 + 0.3} y={y * 6 + 0.3} width="5.4" height="5.4" rx=".6" fill={c} />)}
        </g>
      )}
      {game === "plinko" && (
        <>
          {Array.from({ length: 8 }, (_, r) => Array.from({ length: r + 3 }, (_, k) => <circle key={`${r}${k}`} cx={50 + (k - (r + 2) / 2) * 9} cy={8 + r * 6.4} r="1" fill="#8D857E" />))}
          {["#B0395C", "#A87B2C", "#6B5730", "#3B3734", "#3B3734", "#3B3734", "#6B5730", "#A87B2C", "#B0395C"].map((c, k) => <rect key={k} x={9.5 + k * 9} y="60" width="8" height="8" rx="1" fill={c} />)}
          <circle cx="58" cy="36" r="2.4" fill="#F4B928" />
        </>
      )}
    </svg>
  );
}
