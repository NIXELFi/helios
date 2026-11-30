import "../../modules/games/games.css";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import type { SupabaseClient } from "@helios/auth";
import { isMoney, type GameId } from "../../modules/games/api";
import type { GameProps } from "../../modules/games/games/types";
import { Blackjack } from "./Blackjack";
import { Plinko } from "./Plinko";
import { useLeaderboardData, type Tab } from "../../modules/games/components/standings";
import type { GameSession } from "../../modules/games/useGameSession";
import { Button, Command, ConfirmDialog, ErrorBlock, Inspector, Mark, Section, count, plural } from "../kit";
import { Keys } from "../system/Panel";
import { People, Moved } from "./Boards";
import { useLedger } from "./data";
import { GAME_KEYS, runFact, standing } from "./model";
import { hudStore, publishHud } from "../../modules/games/lib/skin";
import { registerSkins } from "./skins";

registerSkins();

export interface TableProps {
  client: SupabaseClient;
  g: GameSession;
  paused: boolean;
  held: boolean;
  onResume: () => void;
  tab: Tab;
  me: string | null;
  live: boolean;
  details: boolean;
  /** The person wants to leave and chips are on the table. */
  asking: boolean;
  onStay: () => void;
  onLeave: () => void;
  /** A key was pressed for the game: the frame must not take it. */
  onAll: () => void;
}

/** The numbers of the run, over the board. */
function Hud({ best, label }: { best: number | null; label: string }) {
  const items = useSyncExternalStore(hudStore.sub, hudStore.get);
  return (
    <div className="nx-gm-hud" aria-hidden>
      {items.map((x) => <span key={x.label}><span className="nx-q">{x.label}</span> <b className="nx-num">{count(x.value)}</b></span>)}
      {best !== null && <span className="nx-gm-hudbest"><span className="nx-q">{label}</span> <b className="nx-num">{count(best)}</b></span>}
    </div>
  );
}

const GROW = 1.9;
/** The game at its own size times what the room allows. It lays itself out as ever; only the picture is larger. */
function Fit({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [s, set] = useState({ k: 1, w: 0, h: 0 });
  useLayoutEffect(() => {
    const read = () => {
      const o = outer.current?.parentElement;
      const i = inner.current;
      if (!o || !i || !i.offsetWidth) return;
      const k = Math.max(0.6, Math.min(GROW, (o.clientWidth - 40) / i.offsetWidth, (o.clientHeight - 40) / i.offsetHeight));
      const next = { k: Math.round(k * 100) / 100, w: i.offsetWidth, h: i.offsetHeight };
      set((was) => (was.k === next.k && was.w === next.w && was.h === next.h ? was : next));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    if (inner.current) ro.observe(inner.current);
    if (outer.current?.parentElement) ro.observe(outer.current.parentElement);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="games-root nx-gm-root" style={s.w ? { width: s.w * s.k, height: s.h * s.k } : undefined}>
      <div ref={inner} className="nx-gm-scale" style={{ transform: s.k === 1 ? undefined : `scale(${s.k})` }}>{children}</div>
    </div>
  );
}

const OWN: Partial<Record<GameId, ComponentType<GameProps>>> = { blackjack: Blackjack, plinko: Plinko };
const Frame = ({ plain, children }: { plain: boolean; children: ReactNode }) => (plain ? <div className="nx-gm-own">{children}</div> : <Fit>{children}</Fit>);

/** The game as it is, in a calm frame: who leads beside it, its keys under that. */
export function Table({ client, g, paused, held, onResume, tab, me, live, details, asking, onStay, onLeave, onAll }: TableProps) {
  const game = g.active!;
  const money = isMoney(game.id);
  const board = useLeaderboardData(client, tab, game.id, g.refreshToken);
  const own = OWN[game.id];
  const Game = own ?? game.component;
  const mine = board.entries?.find((e) => e.userId === me)?.best ?? null;
  // The last game's numbers are not this one's.
  useLayoutEffect(() => publishHud([]), [game.id, g.run]);
  const box = useRef<HTMLDivElement>(null);
  // Keys go to the game: the button that opened it must not keep the focus.
  useEffect(() => {
    if (!g.over && !asking && !held) box.current?.focus({ preventScroll: true });
  }, [g.run, g.over, asking, held, g.gate]);
  const veil: ReactNode = g.over ? <Over g={g} fact={runFact(g.over.score, board.entries, me)} onAll={onAll} /> : held && !asking ? <Paused title={game.title} onResume={onResume} onAll={onAll} /> : null;
  return (
    <div className={details ? "nx-gm-tbl" : "nx-gm-tbl nx-gm-nodet"}>
      <div className="nx-gm-tblmain">
        <div ref={box} className="nx-stage nx-gm-floor" tabIndex={-1} data-pane aria-label={game.title}>
          <Frame plain={!!own || !!g.gate}>
            <div className="games-screen nx-gm-scr">
              {g.gate ? (
                <div className="nx-gm-gate">
                  {g.gate === "budget" && g.budgetError ? (
                    <ErrorBlock detail={g.budgetError} onRetry={g.retryBudget}>The subteam's chips did not load, so no bet can be made.</ErrorBlock>
                  ) : (
                    <span role="status"><Mark name="ask" title="Working" /> {g.gate === "budget" ? "Reading the subteam's chips" : "Reading your rating"}</span>
                  )}
                </div>
              ) : (
                <>
                {!own && <Hud best={mine} label={tab === "weekly" ? "Your best this week" : "Your best"} />}
                <Game key={g.run} onGameOver={g.onGameOver} paused={paused} rating={g.carried ?? undefined} money={g.money} />
                </>
              )}
            </div>
          </Frame>
          {veil}
        </div>
        {asking && (
          <ConfirmDialog title="Leave this hand?" confirm={`Leave and lose ${plural(g.hand?.stake ?? 0, "chip")}`} cancel="Stay" destructive busy={g.hand?.pending} onConfirm={onLeave} onClose={onStay}>
            {g.hand?.pending ? "A card is on its way. " : ""}The chips left {g.budget?.subteam ?? "your subteam"} when the hand was dealt. Leaving forfeits them, and nothing can bring them back.
          </ConfirmDialog>
        )}
      </div>
      {details && (
        <Inspector label="Standings">
          {money && g.budget && (
            <div className="nx-gm-purse2">
              <div className="nx-h-big nx-num">{count(g.budget.balance)}</div>
              <div className="nx-q">chips, {g.budget.subteam}. One bet is {count(g.budget.maxBet)} at most.</div>
            </div>
          )}
          {money ? <TableMoved client={client} token={g.refreshToken} me={me} live={live} /> : null}
          <Section title={money ? "Won and lost" : "Standings"} command={!money && <span className="nx-q">{standing(board.entries, me)}</span>}>
            <People entries={board.entries} loading={board.loading} error={board.error} retry={board.retry} me={me} money={money} narrow limit={money ? 10 : undefined} />
          </Section>
          <Section title="Keys">
            <ul className="nx-gm-keys">
              {GAME_KEYS[game.id].map((k, i) => <li key={i}><Keys text={k.keys.join(" ")} /><span className="nx-q">{k.act}</span></li>)}
              <li><Keys text="Esc" /><span className="nx-q">{money ? "All games" : "Pause"}</span></li>
            </ul>
          </Section>
        </Inspector>
      )}
    </div>
  );
}

function TableMoved({ client, token, me, live }: { client: SupabaseClient; token: number; me: string | null; live: boolean }) {
  const q = useLedger(client, token, live);
  const short = q.load.state === "data" ? { ...q.load, data: q.load.data.slice(0, 6) } : q.load;
  return <Section title="What moved"><Moved load={short} retry={q.retry} me={me} /></Section>;
}

function Veil({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true }), []);
  return <div ref={ref} className="nx-gm-veil">{children}</div>;
}

function Paused({ title, onResume, onAll }: { title: string; onResume: () => void; onAll: () => void }) {
  return (
    <Veil>
      <div className="nx-h-obj">Paused</div>
      <Button kind="filled" data-autofocus onClick={onResume}>Go on</Button>
      <Command data-tip={`Leaves ${title}. This run is not saved`} onClick={onAll}>All games, without this run</Command>
    </Veil>
  );
}

function Over({ g, fact, onAll }: { g: GameSession; fact: string | null; onAll: () => void }) {
  const o = g.over!;
  return (
    <Veil>
      <div className="nx-h-big nx-num">{count(o.score)}</div>
      {o.rated && o.delta !== undefined && <div className="nx-num">{`${o.delta >= 0 ? "+" : "-"}${Math.abs(o.delta).toFixed(1)} this time`}</div>}
      {fact && <div>{fact}</div>}
      <div className="nx-q" role="status">{o.status === "submitting" ? "Sending" : o.status === "submitted" ? "Saved." : ""}</div>
      {o.status === "error" && (
        <div className="nx-gm-err" role="alert">
          <span>It was not sent. Going on now loses it.</span>
          {o.error && <span className="nx-q nx-s12 nx-seltext">{o.error}</span>}
          <Button data-autofocus onClick={g.retrySubmit}>Send it again</Button>
        </div>
      )}
      <Button kind={o.status === "error" ? "plain" : "filled"} data-autofocus={o.status !== "error" || undefined} why={o.status === "submitting" ? "Your score is being sent" : null} onClick={g.restart}>Play again</Button>
      <Command why={o.status === "submitting" ? "Your score is being sent" : null} onClick={onAll}>All games</Command>
    </Veil>
  );
}
