import { useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { translate } from "../i18n";
import {
  SEATS,
  STRAINS,
  LABEL,
  SYMBOL,
  type Board,
  type Card,
  type Position,
  type Seat,
} from "../core/types";
import { parseHand, handText, next, validate } from "../core/cards";
import { boardMetadata, boardName } from "../core/board-number";
import type { Recognition } from "../vision/recognize";
import CardPicker from "./CardPicker";
import ImageReview from "./ImageReview";

export default function Editor({
  board,
  imageURL,
  recognition,
  onClose,
  onSave,
}: {
  board: Board;
  imageURL: string;
  recognition: Recognition | null;
  onClose: () => void;
  onSave: (b: Board) => void;
}) {
  const [focus, setFocus] = useState<{ seat: Seat; card: Card } | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [b, setB] = useState(() => structuredClone(board)),
    [hands, setHands] = useState(() => SEATS.map((s) => handText(board.position.hands[s]))),
    [err, setErr] = useState(""),
    [inputMode, setInputMode] = useState<"cards" | "text">("cards"),
    [current, setCurrent] = useState(() => board.position.current.map((c) => c.card).join(" "));
  const patch = (fn: (b: Board) => void) =>
    setB((old) => {
      const q = structuredClone(old);
      fn(q);
      return q;
    });
  function save() {
    try {
      const q = structuredClone(b);
      SEATS.forEach((s, i) => (q.position.hands[s] = parseHand(hands[i])));
      q.position.current = current.trim()
        ? current
            .toUpperCase()
            .replace(/10/g, "T")
            .split(/\s+/)
            .map((card, i) => ({
              seat: next(q.position.leader, i),
              card: card as Card,
            }))
        : [];
      const e = validate(q.position, false);
      if (e.length) throw Error(e.join("；"));
      q.warnings = [];
      onSave(q);
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <div className="modal-backdrop">
      <section className={`modal editor ${imageURL ? "with-image" : ""}`}>
        <button className="close" onClick={onClose} aria-label={translate("关闭")}>
          <X />
        </button>
        <div className="editor-content">
          <div className="eyebrow">{translate(imageURL ? "RECOGNITION REVIEW" : "DEAL EDITOR")}</div>
          <h2>{translate(imageURL ? "核对识别结果" : "编辑牌局")}</h2>
          <p>
            {translate(
              imageURL
                ? "先确认牌张与方位，再开始分析。标为未知的信息不会自动猜填。"
                : "手牌依次为 ♠ ♥ ♦ ♣，以点分隔。缺门用 -，未知整手用 ?。",
            )}
          </p>
          {recognition && <div className="notice">{translate(recognition.warnings.join("；"))}</div>}
          {err && (
            <div role="alert" className="notice error">
              {translate(err)}
            </div>
          )}
          <div className="editor-number">
            <label>
              {translate("第几副牌")}
              <input
                type="number"
                min="1"
                max="99"
                value={b.number ?? 1}
                onChange={(e) => {
                  try {
                    const n = Number(e.target.value);
                    const meta = boardMetadata(n);
                    patch((q) => {
                      if (q.number && q.name === boardName(q.number)) q.name = boardName(n);
                      Object.assign(q, meta);
                    });
                    setErr("");
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                }}
              />
            </label>
            <span>
              {translate("按编号自动设置发牌人和局况")}
              <br />
              {translate("可在下方单独调整")}
            </span>
          </div>
          <label>
            {translate("牌局名称")}
            <input value={b.name} onChange={(e) => patch((q) => (q.name = e.target.value))} />
          </label>
          <div className="editor-input-tabs">
            <button aria-pressed={inputMode === "cards"} onClick={() => setInputMode("cards")}>
              {translate("点击选牌")}
            </button>
            <button aria-pressed={inputMode === "text"} onClick={() => setInputMode("text")}>
              {translate("文本输入")}
            </button>
          </div>
          {inputMode === "cards" && (
            <div ref={picker}>
              <CardPicker focus={focus} hands={hands} onChange={setHands} />
            </div>
          )}
          <div className="hand-inputs" hidden={inputMode !== "text"}>
            {SEATS.map((s, i) => (
              <label key={s}>
                <span>
                  {s} · {translate(LABEL[s])}
                  {translate("家")}
                </span>
                <input
                  value={hands[i]}
                  onChange={(e) => setHands((old) => old.map((v, j) => (i === j ? e.target.value : v)))}
                  spellCheck={false}
                />
                <small>
                  {(() => {
                    try {
                      return parseHand(hands[i])?.length ?? "?";
                    } catch {
                      return "!";
                    }
                  })()}{" "}
                  {translate("张")}
                </small>
              </label>
            ))}
          </div>
          <div className="editor-fields">
            <label>
              {translate("定约")}
              <select
                value={b.position.contract.level}
                onChange={(e) => patch((q) => (q.position.contract.level = Number(e.target.value)))}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              {translate("将牌")}
              <select
                value={b.position.contract.strain}
                onChange={(e) =>
                  patch(
                    (q) =>
                      (q.position.contract.strain = e.target.value as Position["contract"]["strain"]),
                  )
                }
              >
                {STRAINS.map((s) => (
                  <option key={s} value={s}>
                    {s === "NT" ? "NT" : SYMBOL[s]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {translate("庄家")}
              <select
                value={b.position.contract.declarer}
                onChange={(e) =>
                  patch((q) => {
                    q.position.contract.declarer = e.target.value as Seat;
                    q.position.leader = next(e.target.value as Seat);
                  })
                }
              >
                {SEATS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              {translate("加倍")}
              <select
                value={b.position.contract.doubled}
                onChange={(e) =>
                  patch((q) => (q.position.contract.doubled = Number(e.target.value) as 0 | 1 | 2))
                }
              >
                <option value={0}>{translate("无")}</option>
                <option value={1}>X</option>
                <option value={2}>XX</option>
              </select>
            </label>
            <label>
              {translate("发牌")}
              <select
                value={b.dealer}
                onChange={(e) => patch((q) => (q.dealer = e.target.value as Seat))}
              >
                {SEATS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              {translate("局况")}
              <select
                value={b.vulnerability}
                onChange={(e) =>
                  patch((q) => (q.vulnerability = e.target.value as Board["vulnerability"]))
                }
              >
                {["None", "NS", "EW", "All"].map((v) => (
                  <option key={v}>{translate(v)}</option>
                ))}
              </select>
            </label>
          </div>
          <details open={!!current}>
            <summary>{translate("残局／当前墩设置")}</summary>
            <div className="editor-fields">
              <label>
                {translate("本墩引牌方")}
                <select
                  value={b.position.leader}
                  onChange={(e) => patch((q) => (q.position.leader = e.target.value as Seat))}
                >
                  {SEATS.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                {translate("NS 已得墩")}
                <input
                  type="number"
                  min="0"
                  max="13"
                  value={b.position.won[0]}
                  onChange={(e) => patch((q) => (q.position.won[0] = Number(e.target.value)))}
                />
              </label>
              <label>
                {translate("EW 已得墩")}
                <input
                  type="number"
                  min="0"
                  max="13"
                  value={b.position.won[1]}
                  onChange={(e) => patch((q) => (q.position.won[1] = Number(e.target.value)))}
                />
              </label>
            </div>
            <label>
              {translate("当前墩已出牌，按顺序空格分隔")}
              <input
                placeholder={translate("如 SJ S2")}
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </label>
            <p>
              {translate(
                "当前墩中的牌不应再次出现在剩余手牌中。两家牌残局需要完整历史才能确定未知牌池。",
              )}
            </p>
          </details>
          <div className="modal-actions">
            <button onClick={onClose}>{translate("取消")}</button>
            <button className="primary" onClick={save}>
              <Check size={16} />
              {translate(" 确认并分析")}
            </button>
          </div>
        </div>
        {imageURL && (
          <ImageReview
            url={imageURL}
            recognition={recognition}
            onPick={(c) => {
              setFocus({ seat: c.seat, card: c.card });
              setInputMode("cards");
              requestAnimationFrame(() => picker.current?.scrollIntoView({ block: "nearest" }));
            }}
          />
        )}
      </section>
    </div>
  );
}
