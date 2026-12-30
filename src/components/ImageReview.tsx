import { translate } from "../i18n";
import { useState } from "react";
import type { Candidate, Recognition } from "../vision/recognize";
import { SYMBOL, type Suit } from "../core/types";

export default function ImageReview({
  url,
  onPick,
  recognition,
}: {
  url: string;
  onPick: (candidate: Candidate) => void;
  recognition: Recognition | null;
}) {
  const [show, setShow] = useState(true),
    [selected, setSelected] = useState<number | null>(null);
  const candidate = selected === null ? null : recognition?.candidates[selected];
  const uncertain =
    recognition?.candidates
      .map((c, index) => ({ ...c, index }))
      .filter((c) => c.confidence < 0.85)
      .sort((a, b) => a.confidence - b.confidence) ?? [];
  function pick(c: Candidate, index: number) {
    setSelected(index);
    setShow(true);
    onPick(c);
  }
  const name = (card: string) => SYMBOL[card[0] as Suit] + card.slice(1).replace("T", "10");
  return (
    <div className="image-review">
      {recognition && (
        <label className="ocr-overlay-toggle">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          {translate("显示识别位置")}
        </label>
      )}
      {uncertain.length > 0 && (
        <div className="review-queue">
          <strong>{translate("优先核对 {0} 张", [uncertain.length])}</strong>
          {uncertain.map((c) => (
            <button key={c.index} aria-pressed={selected === c.index} onClick={() => pick(c, c.index)}>
              {c.seat} {name(c.card)}
            </button>
          ))}
        </div>
      )}
      <div className="ocr-image">
        <img src={url} alt={translate("识别原图，供对照校验")} />
        {show &&
          recognition?.candidates.map((c, i) => (
            <button
              key={i}
              type="button"
              data-uncertain={c.confidence < 0.85 || undefined}
              className={`ocr-box ${selected === i ? "selected" : ""}`}
              style={{
                left: `${c.box[0] * 100}%`,
                top: `${c.box[1] * 100}%`,
                width: `${c.box[2] * 100}%`,
                height: `${c.box[3] * 100}%`,
              }}
              onClick={() => pick(c, i)}
              aria-label={translate(
                `候选 ${c.seat} ${name(c.card)}，置信度 ${Math.round(c.confidence * 100)}%`,
              )}
              title={translate(`${c.seat} ${name(c.card)}`)}
            />
          ))}
      </div>
      {candidate && (
        <p className="ocr-selection">
          {translate("画面方位 ")}
          {translate(candidate.seat)} · {name(candidate.card)}
          {translate(" · 识别置信度")} {Math.round(candidate.confidence * 100)}%
        </p>
      )}
      {recognition && (
        <p>
          {translate("共 ")}
          {recognition.candidates.length}{" "}
          {translate(
            "个候选。点击框查看识别内容；方框不代表正确性已验证。请在选牌面板修正牌张，并核对实际方位、定约和当前墩。",
          )}
        </p>
      )}
    </div>
  );
}
