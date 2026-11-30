import type { ReactNode } from "react";
import type { BudgetStanding, LeaderboardEntry, LedgerEntry, SubteamRanking } from "../../modules/games/api";
import { GAMES } from "../../modules/games/registry";
import { Button, Empty, ErrorBlock, Face, LoadingRows, SubteamGlyph, count, cx, staleText, subteamColor, type Load } from "../kit";
import { teamCode } from "../system/teams";
import { agoText, signed } from "./model";

/** A bar's length against the longest, so the list shows its own shape. */
const share = (v: number, max: number) => `${max > 0 ? Math.max(1.5, (Math.abs(v) / max) * 100) : 0}%`;
const hue = (team: string | null) => {
  const c = teamCode(team);
  return c ? subteamColor(c, "solid") : "var(--nx-glyph)";
};

export function BoardHead({ title, fact, children }: { title: string; fact?: ReactNode; children?: ReactNode }) {
  return (
    <div className="nx-gm-h">
      <h2 className="nx-h-pane">{title}</h2>
      {fact && <span className="nx-q nx-cut">{fact}</span>}
      {children && <span className="nx-gm-hcmd">{children}</span>}
    </div>
  );
}

/** People on one game. Chips can be lost, so a money board is signed and its bars are in gain and loss. */
export function People({ entries, loading, error, retry, me, money, narrow, limit }: { entries: readonly LeaderboardEntry[] | null; loading: boolean; error: string | null; retry: () => void; me: string | null; money?: boolean; narrow?: boolean; limit?: number }) {
  if (!entries) return error ? <ErrorBlock detail={error} onRetry={retry} busy={loading}>The standings did not load.</ErrorBlock> : <LoadingRows rows={8} />;
  if (entries.length === 0) return <Empty>No scores yet.</Empty>;
  const max = Math.max(...entries.map((e) => Math.abs(e.best)));
  return (
    <ol className={cx("nx-gm-rows", narrow && "nx-gm-narrow")}>
      {entries.slice(0, limit ?? entries.length).map((e) => {
        const mine = e.userId === me;
        return (
          <li key={e.userId} className={cx("nx-gm-r", mine && "nx-me")} aria-current={mine ? "true" : undefined}>
            <span className="nx-gm-n nx-q nx-num">{e.rank}</span>
            <Face name={e.displayName} size={18} />
            <span className="nx-cut nx-gm-who">{e.displayName}{mine && <span className="nx-q">, you</span>}</span>
            {!narrow && <span className="nx-gm-team">{teamCode(e.subteam) && <SubteamGlyph code={teamCode(e.subteam)} />}<span className="nx-q nx-cut">{e.subteam}</span></span>}
            {!narrow && <span className="nx-gm-bar" aria-hidden><i style={{ width: share(e.best, max), background: money ? (e.best < 0 ? "var(--nx-loss)" : "var(--nx-gain)") : hue(e.subteam) }} /></span>}
            <span className={cx("nx-gm-v nx-num", money && e.best < 0 && "nx-q")}>{money ? signed(e.best) : count(e.best)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Subteams in the arcade: placement points, game by game. */
export function Teams({ list, loading, error, retry, myTeam }: { list: readonly SubteamRanking[] | null; loading: boolean; error: string | null; retry: () => void; myTeam: string | null }) {
  if (!list) return error ? <ErrorBlock detail={error} onRetry={retry} busy={loading}>The subteams did not load.</ErrorBlock> : <LoadingRows rows={8} />;
  if (list.length === 0) return <Empty>No scores yet.</Empty>;
  const max = Math.max(...list.map((s) => s.total));
  let rank = 0;
  return (
    <ol className="nx-gm-rows nx-gm-teams">
      {list.map((s, i) => {
        if (i === 0 || s.total !== list[i - 1]!.total) rank = i + 1;
        const mine = myTeam !== null && s.subteam === myTeam;
        const why = GAMES.filter((g) => s.perGame[g.id] !== undefined).map((g) => `${g.title} ${s.perGame[g.id]}`).join(", ");
        return (
          <li key={s.subteam} className={cx("nx-gm-r", mine && "nx-me")} data-tip={why || undefined}>
            <span className="nx-gm-n nx-q nx-num">{rank}</span>
            {teamCode(s.subteam) ? <SubteamGlyph code={teamCode(s.subteam)} /> : <span className="nx-gm-nog" />}
            <span className="nx-cut nx-gm-who">{s.subteam}</span>
            <span className="nx-gm-bar" aria-hidden><i style={{ width: share(s.total, max), background: hue(s.subteam) }} /></span>
            <span className="nx-gm-v nx-num">{count(s.total)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Chips each subteam holds, and what its members won or lost getting there. */
export function Chips({ load, retry, myTeam }: { load: Load<BudgetStanding[]>; retry: () => void; myTeam: string | null }) {
  if (load.state === "failed") return <ErrorBlock detail={load.error} onRetry={retry}>The chips did not load.</ErrorBlock>;
  if (load.state === "loading") return <LoadingRows rows={8} />;
  if (load.state === "empty") return <Empty>No subteam has chips yet.</Empty>;
  const max = Math.max(...load.data.map((b) => b.balance));
  return (
    <ol className="nx-gm-rows nx-gm-chips">
      {load.data.map((b) => {
        const mine = b.subteam === myTeam;
        const net = b.returned - b.staked;
        return (
          <li key={b.subteam} className={cx("nx-gm-r", mine && "nx-me")} data-tip={b.bets ? `${count(b.bets)} bets, ${count(b.staked)} staked, ${count(b.returned)} back` : "Nothing bet yet"}>
            <span className="nx-gm-n nx-q nx-num">{b.rank}</span>
            {teamCode(b.subteam) ? <SubteamGlyph code={teamCode(b.subteam)} /> : <span className="nx-gm-nog" />}
            <span className="nx-cut nx-gm-who">{b.subteam}</span>
            <span className="nx-gm-bar" aria-hidden><i style={{ width: share(b.balance, max), background: hue(b.subteam) }} /></span>
            <span className="nx-gm-v nx-num">{count(b.balance)}</span>
            <span className={cx("nx-gm-d nx-num", net > 0 ? "nx-gm-gain" : "nx-q")}>{b.bets ? signed(net) : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The last bets of everyone, newest first, as the server recorded them. */
export function Moved({ load, retry, me, team }: { load: Load<LedgerEntry[]>; retry: () => void; me: string | null; team?: string | null }) {
  if (load.state === "failed") return <ErrorBlock detail={load.error} onRetry={retry}>The bets did not load.</ErrorBlock>;
  if (load.state === "loading") return <LoadingRows rows={6} rowHeight={44} />;
  const rows = load.state === "data" ? load.data.filter((r) => !team || r.subteam === team) : [];
  if (rows.length === 0) return <Empty>No bets yet.</Empty>;
  const game = (id: string) => GAMES.find((g) => g.id === id)?.title ?? id;
  return (
    <>
      {load.state === "data" && load.stale && <p className="nx-q nx-s12 nx-gm-stale">{staleText(load.stale)} <Button small onClick={retry}>Try again</Button></p>}
      <ul className="nx-gm-moved">
        {rows.map((r) => (
          <li key={r.id}>
            <Face name={r.displayName} size={24} />
            <span>
              <span className="nx-cut nx-block">{r.userId === me ? "You" : r.displayName}</span>
              <span className="nx-q nx-s12 nx-cut nx-block">{game(r.gameId)}, bet {count(r.stake)}, {agoText(r.createdAt)}</span>
            </span>
            <span className={cx("nx-num", r.net > 0 ? "nx-gm-gain" : r.net < 0 ? undefined : "nx-q")}>{signed(r.net)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
