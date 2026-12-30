import type { CSSProperties } from "react";
import { Check } from "lucide-react";
import { translate } from "../i18n";
import { LABEL, type Position, type Board, type Evaluation, type Card } from "../core/types";
import { score, side, suit, turn } from "../core/cards";
import { classifyPlay, PLAY_KNOWLEDGE } from "../core/play-knowledge";
import { fmt } from "./format";

interface Props {
  board: Board;
  position: Position;
  evaluation: Evaluation | null;
  busy: boolean;
  full: boolean;
  playCard: (card: Card) => void;
}

export default function MovesPanel({ board, position, evaluation, busy, full, playCard }: Props) {
  const currentSeat = turn(position);
  const tricks = evaluation?.tricks,
    target = position.contract.level + 6,
    vulnerable =
      board.vulnerability === "All" ||
      board.vulnerability === (side(position.contract.declarer) === 0 ? "NS" : "EW");
  const { level, strain, doubled } = position.contract;
  const points = tricks === undefined ? 0 : score(level, strain, doubled, vulnerable, tricks);
  return (
    <>
      <div className="result-hero">
        <div className="eyebrow">{translate("庄家最终墩数")}</div>
        <div
          className="trick-total"
          style={{ "--fill": ((tricks ?? 0) / 13) * 360 + "deg" } as CSSProperties}
        >
          {tricks ?? "—"}
          <span>/ 13</span>
        </div>
        <p>
          {tricks === undefined
            ? translate("选择定约后查看四明手结果")
            : translate("最佳攻防下{0}{1}", [
                translate(tricks >= target ? "可完成定约" : "无法完成定约"),
                tricks === target ? "" : ` · ${tricks >= target ? "+" : ""}${tricks - target}`,
              ])}
        </p>
        {tricks !== undefined && (
          <small>
            {translate("定约得分")} {points > 0 ? "+" : ""}
            {points}
          </small>
        )}
      </div>
      <div className="moves-heading">
        <strong>
          {translate(LABEL[currentSeat])}
          {translate("家可选出牌 ·")} {translate(PLAY_KNOWLEDGE[classifyPlay(position)].label)}
        </strong>
        <span>{translate("预计墩数")}</span>
      </div>
      <div className="move-list">
        {evaluation?.moves.map((m) => (
          <button
            disabled={!!busy}
            key={m.card}
            onClick={() => playCard(m.card)}
            className={m.optimal ? "optimal" : ""}
          >
            <span className={["H", "D"].includes(suit(m.card)) ? "red" : ""}>{fmt(m.card)}</span>
            <small>
              {translate(PLAY_KNOWLEDGE[classifyPlay(position, m.card)].label)} ·{" "}
              {translate(m.optimal ? "最优选择" : `损失 ${m.loss} 墩`)}
            </small>
            <b>{m.tricks}</b>
            {m.optimal ? <Check size={14} /> : <span />}
          </button>
        ))}
        {!evaluation && !busy && (
          <div className="empty-small">
            {translate(full ? "等待求解" : "只知道两家牌时，请使用实验分析。")}
          </div>
        )}
      </div>
      <p className="result-note">
        {translate("绿色标记表示当前行动方的最优牌。多张牌可以同样最优；每出一张，重新评估。")}
      </p>
      <details className="play-knowledge">
        <summary>{translate("基本出牌库")}</summary>
        {Object.values(PLAY_KNOWLEDGE).map((item) => (
          <p key={item.label}>
            <strong>{translate(item.label)}</strong>
            <span>{translate(item.short)}</span>
            <small>{translate(item.principle)}</small>
          </p>
        ))}
        <footer>{translate("规则只解释出牌角色；具体选择仍须通过 DDS，不覆盖会损失墩数的结果。")}</footer>
      </details>
    </>
  );
}
