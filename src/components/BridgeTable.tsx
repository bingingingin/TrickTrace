import type { CSSProperties } from "react";
import { translate } from "../i18n";
import {
  SEATS,
  SUITS,
  SYMBOL,
  LABEL,
  type Position,
  type Card,
  type Seat,
  type Evaluation,
} from "../core/types";
import { next, turn, suit, rank, legalCards, remainingTricks } from "../core/cards";
import { fmt } from "./format";

interface Props {
  position: Position;
  evaluation: Evaluation | null;
  rotation: number;
  disabled: boolean;
  playCard: (card: Card) => void;
}

export default function BridgeTable({ position, evaluation, rotation: rot, disabled, playCard }: Props) {
  const currentSeat = turn(position);
  const available = disabled || !remainingTricks(position) ? [] : legalCards(position);
  const shownCards = position.current.length ? position.current : (position.history.at(-1)?.cards ?? []);
  const completedVisible = position.current.length === 0 && position.history.length > 0;
  const shownTrickNumber = position.won[0] + position.won[1] + (completedVisible ? 0 : 1);
  const played = position.history.flatMap((trick) => trick.cards).concat(position.current);

  const suitCards = (s: Seat, t: string) =>
    (position.hands[s] ?? []).filter((c) => suit(c) === t).sort((a, b) => rank(b) - rank(a));
  function hand(s: Seat) {
    const active = s === currentSeat && remainingTricks(position) > 0;
    return (
      <div className={`hand hand-${s} ${active ? "active" : ""}`} key={s}>
        <div className="hand-heading">
          <span>
            <b>{s}</b> {translate(LABEL[s])}
            {translate("家")}{" "}
            {s === position.contract.declarer ? (
              <em>{translate("庄家")}</em>
            ) : s === next(position.contract.declarer, 2) ? (
              <em>{translate("明手")}</em>
            ) : null}
          </span>
          <small>
            <span>{position.hands[s]?.length ?? "?"}</span>
            {translate(" 张")}
          </small>
        </div>
        {position.hands[s] === null ? (
          <div className="unknown-hand">
            {translate("未知手牌 ")}
            <span>{translate("保留信息边界")}</span>
          </div>
        ) : (
          SUITS.map((t) => {
            const cards = suitCards(s, t);
            const removed = played.filter(({ seat, card }) => seat === s && suit(card) === t);
            return (
              <div className={`suit-row ${t === "H" || t === "D" ? "red" : ""}`} key={t}>
                <span className="suit-symbol">{SYMBOL[t]}</span>
                <div>
                  {cards.map((c) => {
                    const m = evaluation?.moves.find((x) => x.card === c),
                      enabled = active && available.includes(c) && !disabled;
                    const label = m
                      ? translate("{0}：庄家 {1} 墩{2}", [
                          fmt(c),
                          m.tricks,
                          m.optimal ? translate(" · 最优") : translate(" · 损失 {0} 墩", [m.loss]),
                        ])
                      : fmt(c);
                    return (
                      <button
                        key={c}
                        className={`card-rank ${m?.optimal ? "best" : ""}`}
                        disabled={!enabled}
                        onClick={() => playCard(c)}
                        title={label}
                        aria-label={label}
                      >
                        {c[1] === "T" ? <span className="ten">10</span> : c[1]}
                        {m && <i>{m.tricks}</i>}
                      </button>
                    );
                  })}
                  {!cards.length && <span className="void">—</span>}
                  {/* Keep the original wrap count. A void marker already fills the first slot. */}
                  {removed.slice(cards.length ? 0 : 1).map(({ card }) => (
                    <span key={card} aria-hidden="true" />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  }
  const displaySeats = [SEATS[rot % 4], SEATS[(rot + 1) % 4], SEATS[(rot + 2) % 4], SEATS[(rot + 3) % 4]];
  return (
    <div className="bridge-table">
      <div className="felt-label" aria-hidden="true">
        ♠ <span>TRICKTRACE</span>
      </div>
      <div className="north">{hand(displaySeats[0])}</div>
      <div className="east">{hand(displaySeats[1])}</div>
      <div className="south">{hand(displaySeats[2])}</div>
      <div className="west">{hand(displaySeats[3])}</div>
      <div className="trick-center">
        <div className="trick-caption">{translate("第 {0} 墩", [Math.min(13, shownTrickNumber)])}</div>
        <div className={`played-cards ${completedVisible ? "completed-trick" : ""}`}>
          {shownCards.length ? (
            shownCards.map((c) => (
              <div
                className={`played-card played-position-${displaySeats.indexOf(c.seat)} ${suit(c.card) === "H" || suit(c.card) === "D" ? "red" : ""}`}
                key={c.seat}
              >
                <small>{translate(c.seat)}</small>
                {fmt(c.card)}
              </div>
            ))
          ) : (
            <div className="lead-placeholder">
              <span
                className="compass"
                style={{ "--direction": `${displaySeats.indexOf(currentSeat) * 90}deg` } as CSSProperties}
              >
                {translate(currentSeat)}
              </span>
              {translate(remainingTricks(position) ? `${LABEL[currentSeat]}家引牌` : "牌局结束")}
            </div>
          )}
        </div>
        <div className="trick-winner">
          {translate(completedVisible ? `${LABEL[position.history.at(-1)!.winner]}家赢墩` : "")}
        </div>
        <div className="trick-score">
          <span>
            NS <b>{position.won[0]}</b>
          </span>
          <i>:</i>
          <span>
            EW <b>{position.won[1]}</b>
          </span>
        </div>
      </div>
    </div>
  );
}
