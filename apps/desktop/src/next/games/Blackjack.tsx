import type { GameProps } from "../../modules/games/games/types";
import { CHIP_VALUES, totalLabel, useBlackjack } from "../../modules/games/games/blackjack";
import { handValue, type Card } from "../../modules/games/games/blackjack/logic";
import type { Action } from "../../modules/games/games/blackjack/ev";
import { Button, count, cx, plural } from "../kit";

/*
 * Blackjack on this app's own table. The hand, the chips and every rule come
 * from the shipped hook; the server deals and settles. Dealing spends the
 * subteam's chips, so no button here is filled.
 */

const SUIT: Record<Card["suit"], string> = {
  S: "M8 1C6 4 2 6 2 9.4A3 3 0 0 0 7.2 11.3L6.2 14.6H9.8L8.8 11.3A3 3 0 0 0 14 9.4C14 6 10 4 8 1Z",
  H: "M8 14.4C4.6 11.4 1.6 8.9 1.6 5.7A3.4 3.4 0 0 1 8 4.1 3.4 3.4 0 0 1 14.4 5.7C14.4 8.9 11.4 11.4 8 14.4Z",
  D: "M8 1.2L13.4 8 8 14.8 2.6 8Z",
  C: "M8 1.4A3.1 3.1 0 0 1 10.6 6.2 3.1 3.1 0 1 1 8.9 11.1L9.8 14.6H6.2L7.1 11.1A3.1 3.1 0 1 1 5.4 6.2 3.1 3.1 0 0 1 8 1.4Z",
};
const SUIT_WORD: Record<Card["suit"], string> = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" };
const Suit = ({ s, size }: { s: Card["suit"]; size: number }) => <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden><path d={SUIT[s]} fill="currentColor" /></svg>;

function Face({ card }: { card: Card }) {
  const corner = <span className="nx-bj-corner"><b>{card.rank}</b><Suit s={card.suit} size={11} /></span>;
  return (
    <span className={cx("nx-bj-card nx-bj-in", (card.suit === "H" || card.suit === "D") && "nx-bj-red")} role="img" aria-label={`${card.rank} of ${SUIT_WORD[card.suit]}`}>
      {corner}
      <Suit s={card.suit} size={30} />
      <span className="nx-bj-corner nx-bj-turn" aria-hidden><b>{card.rank}</b><Suit s={card.suit} size={11} /></span>
    </span>
  );
}
const Back = ({ deal }: { deal?: boolean }) => <span className={cx("nx-bj-card nx-bj-back", deal && "nx-bj-in")} aria-label="Face down" role="img" />;
const Spot = () => <span className="nx-bj-card nx-bj-spot" aria-hidden />;

const WORD: Record<Action, string> = { hit: "Hit", stand: "Stand", double: "Double" };
const words = (t: string): string => (t === "BUST" ? "Bust" : t.charAt(0).toUpperCase() + t.slice(1));

export function Blackjack(props: GameProps) {
  const { paused, money } = props;
  const t = useBlackjack(props);
  const { phase, bet, player, dealer, holeShown, outcome, session, live, maxBet, broke, busy } = t;
  const hidden = phase === "player" && dealer.length === 1;
  const dealt = dealer.length === 0 ? "" : words(dealer.length === 1 || !holeShown ? totalLabel([dealer[0]!]) : totalLabel(dealer));
  const said =
    t.tableError ? { text: t.tableError, bad: true }
    : busy ? { text: "The house is dealing" }
    : phase === "bet" ? { text: maxBet <= 0 ? "No bet is possible. An admin can add chips." : bet ? `Bet ${count(bet)}` : "Place your bet" }
    : phase === "player" ? { text: "Hit, stand or double" }
    : phase === "dealer" ? { text: "The dealer draws" }
    : outcome === "blackjack" ? { text: "Blackjack, pays 3 to 2", big: true }
    : outcome === "win" ? { text: "You win", big: true }
    : outcome === "push" ? { text: "Push, the bet comes back", big: true }
    : outcome === "lose" ? { text: handValue(player).total > 21 ? "Bust" : "The dealer wins", big: true }
    : { text: "" };
  const off = paused || busy;
  return (
    <div className="nx-bj">
      <div className="nx-bj-felt">
        <svg className="nx-bj-arc" viewBox="0 0 640 130" preserveAspectRatio="xMidYMid meet" aria-hidden>
          <path id="nx-bj-arcp" d="M60 20Q320 120 580 20" fill="none" />
          <path d="M40 8Q320 116 600 8M72 34Q320 134 568 34" className="nx-bj-rail" />
          <text><textPath href="#nx-bj-arcp" startOffset="50%" textAnchor="middle">Dealer stands on 17. Blackjack pays 3 to 2.</textPath></text>
        </svg>
        <div className="nx-bj-shoe" aria-hidden><span className="nx-bj-card nx-bj-back" /><span className="nx-bj-card nx-bj-back" /><span className="nx-bj-card nx-bj-back" /></div>
        {t.table.cardsLeft !== null && <div className="nx-bj-left nx-num">{plural(t.table.cardsLeft, "card")} left</div>}
        <div className="nx-bj-hand nx-bj-dealer" aria-label="Dealer" role="group">
          <span className="nx-bj-who">Dealer{dealt && <b className="nx-num">{dealt}</b>}</span>
          <span className="nx-bj-cards">
            {dealer.length === 0 && <><Spot /><Spot /></>}
            {dealer.map((c, i) => (i === 1 && !holeShown ? <Back key="1d" deal /> : <Face key={i === 1 ? "1u" : i} card={c} />))}
            {hidden && <Back deal />}
          </span>
        </div>
        <div className={cx("nx-bj-say", said.big && "nx-bj-big", said.bad && "nx-bj-bad")} role="status">{said.text}</div>
        <div className="nx-bj-hand nx-bj-you" aria-label="You" role="group">
          <span className="nx-bj-cards">
            {player.length === 0 && <><Spot /><Spot /></>}
            {player.map((c, i) => <Face key={i} card={c} />)}
          </span>
          <span className="nx-bj-who">You{player.length > 0 && <b className="nx-num">{words(totalLabel(player))}</b>}</span>
        </div>
        <div className={cx("nx-bj-bet", bet > 0 && "nx-on")} role="group" aria-label={`Bet ${bet}`}>{bet > 0 && <><Chips n={bet} /><b className="nx-num">{count(bet)}</b></>}</div>
      </div>
      <div className="nx-bj-acts">
        {phase === "bet" && (
          <>
            <span className="nx-bj-chips" role="group" aria-label="Add to the bet">
              {CHIP_VALUES.map((v) => (
                <button key={v} type="button" className={`nx-bj-chip nx-c${v}`} aria-label={`Add ${v}`} disabled={paused || bet + v > maxBet} onClick={() => t.addChip(v)}><span className="nx-num">{v}</span></button>
              ))}
            </span>
            <Button why={maxBet <= 0 ? "No chips to bet" : bet === maxBet ? "It is the most already" : paused || busy ? "Wait" : null} data-tip={`One bet is ${count(maxBet)} at most, 5 percent of the chips`} onClick={() => t.setBet(maxBet)}>Most, {count(maxBet)}</Button>
            <Button why={bet === 0 ? "Nothing is bet" : off ? "Wait" : null} onClick={() => t.setBet(0)}>Clear</Button>
            <Button keys="Enter" className="nx-bj-main" why={bet === 0 ? "Place a bet first" : off ? "Wait" : null} testId="bj-deal" onClick={t.deal}>Deal</Button>
          </>
        )}
        {phase === "player" && (
          <>
            <Button keys="h" className="nx-bj-main" why={off ? "Wait" : null} onClick={t.hit}>Hit</Button>
            <Button keys="s" className="nx-bj-main" why={off ? "Wait" : null} onClick={t.stand}>Stand</Button>
            <Button keys="d" className="nx-bj-main" why={off ? "Wait" : player.length !== 2 ? "Only on the first two cards" : maxBet < bet ? "The chips do not cover a second bet of this size" : null} onClick={t.doubleDown}>Double</Button>
          </>
        )}
        {phase === "settled" && (broke ? <Button className="nx-bj-main" onClick={t.cashOut}>Leave the table</Button> : <><Button keys="Enter" className="nx-bj-main" why={paused ? "Paused" : null} onClick={t.nextHand}>Next hand</Button><Button why={paused ? "Paused" : null} onClick={t.cashOut}>Leave the table</Button></>)}
        {phase === "bet" && <Button className="nx-bj-out" why={paused ? "Paused" : null} onClick={t.cashOut}>Leave the table</Button>}
      </div>
      <p className="nx-q nx-s12 nx-bj-foot">
        {phase === "settled" && live?.worst ? `${WORD[live.worst.chosen]} cost ${live.worst.cost.toFixed(2)} of a bet. The chart says ${WORD[live.worst.best].toLowerCase()}. ` : ""}
        {session.hands > 0 ? `${plural(session.hands, "hand")}, ${session.clean} by the book. Won ${t.table.wins}, lost ${t.table.losses}${t.table.pushes ? `, ${t.table.pushes} pushed` : ""}. ` : ""}
        These are {money ? `${money.subteam}'s` : "the subteam's"} chips. The server deals and settles every hand.
      </p>
    </div>
  );
}

/** A stack for a bet, the fewest chips that make it, eight at most. */
function Chips({ n }: { n: number }) {
  const out: number[] = [];
  let left = n;
  for (const v of [100, 25, 5]) while (left >= v && out.length < 8) { out.push(v); left -= v; }
  return <span className="nx-bj-stack" aria-hidden>{out.map((v, i) => <i key={i} className={`nx-c${v}`} style={{ bottom: i * 4 }} />)}</span>;
}
