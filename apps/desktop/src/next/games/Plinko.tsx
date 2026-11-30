import { useMemo } from "react";
import type { GameProps } from "../../modules/games/games/types";
import { BOARD_H, CHIPS, W, signed, usePlinko, xLabel, type PlinkoLook } from "../../modules/games/games/plinko";
import { RISKS, ROW_OPTIONS, rtp } from "../../modules/games/games/plinko/logic";
import { Button, Segmented, count, useIsDark } from "../kit";

const K = 2;
const FONT = '-apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const buckets = (dark: boolean) => (c: number): string => (c < 100 ? (dark ? "#3A3633" : "#E8E4DF") : c < 200 ? (dark ? "#6B5730" : "#E3C78B") : c < 600 ? (dark ? "#A0711F" : "#F4B928") : "#A52A4C");
const texts = (dark: boolean) => (c: number): string => (c >= 600 ? "#FFFFFF" : dark ? (c < 100 ? "#C6BEB6" : "#FFFFFF") : "#3A2C10");
const RISK = { low: "Low", med: "Medium", high: "High" } as const;

export function Plinko(props: GameProps) {
  const { paused, money } = props;
  const dark = useIsDark();
  const bucket = useMemo(() => buckets(dark), [dark]);
  const text = useMemo(() => texts(dark), [dark]);
  const look = useMemo<PlinkoLook>(() => ({ peg: dark ? "#8D857E" : "#A79D94", ball: dark ? "#F4B928" : "#8C1D40", bucket, text, font: (px) => `600 ${px}px ${FONT}`, glow: false, k: K }), [dark]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = usePlinko(props, look);
  if (!money) return <div className="nx-pk nx-q" role="status">Reading the subteam's chips</div>;
  return (
    <div className="nx-pk">
      <div className="nx-pk-board">
        <canvas ref={p.canvasRef} width={W * K} height={(BOARD_H + 34) * K} role="img" aria-label={`Board of ${p.rows} rows`} />
        <div className="nx-pk-last" role="group" aria-label="Last balls">
          {p.history.map((h) => <span key={h.id} className="nx-num" style={{ background: bucket(h.cents), color: text(h.cents) }} data-tip={`${signed(h.net)} chips`}>{xLabel(h.cents)}</span>)}
        </div>
      </div>
      <div className="nx-pk-row">
        <span className="nx-q">Risk</span>
        <Segmented label="Risk" value={p.risk} items={RISKS.map((id) => ({ id, label: RISK[id] }))} onChange={(r) => !paused && p.setRisk(r)} />
        <span className="nx-q nx-pk-gap">Rows</span>
        <Segmented label="Rows" value={String(p.rows)} items={ROW_OPTIONS.map((r) => ({ id: String(r), label: String(r) }))} onChange={(r) => !paused && p.setRows(Number(r) as (typeof ROW_OPTIONS)[number])} />
      </div>
      <div className="nx-pk-row">
        <span className="nx-q">Bet</span>
        <span className="nx-bj-chips" role="radiogroup" aria-label="Bet">
          {CHIPS.map((v) => <button key={v} type="button" role="radio" aria-checked={p.stake === v} className={`nx-bj-chip nx-c${v}`} disabled={paused || v > p.maxBet} aria-label={`${v} chips`} onClick={() => p.setStake(v)}><span className="nx-num">{v}</span></button>)}
        </span>
        <Button aria-pressed={p.stake === p.maxBet && p.maxBet > 0} why={p.maxBet <= 0 ? "No chips to bet" : paused ? "Paused" : null} data-tip="5 percent of the chips" onClick={() => p.setStake(p.maxBet)}>Most, {count(p.maxBet)}</Button>
        <Button className="nx-bj-main" testId="plinko-drop" why={p.maxBet <= 0 ? "No chips to bet" : paused ? "Paused" : p.stake > p.maxBet ? "More than one bet may be" : null} onClick={() => void p.drop()}>Drop {count(p.stake)}</Button>
      </div>
      <p className={p.error ? "nx-danger nx-s12 nx-bj-foot" : "nx-q nx-s12 nx-bj-foot"} role={p.error ? "alert" : undefined}>
        {p.error ? `Not dropped. ${p.error}` : `${p.inFlight > 0 ? "Dropping. " : ""}${(rtp(p.rows, p.risk) * 100).toFixed(1)} percent comes back over time, ${(p.centreChance * 100).toFixed(1)} percent of balls land in the middle. These are ${money.subteam}'s chips. The server drops every ball.`}
      </p>
    </div>
  );
}
