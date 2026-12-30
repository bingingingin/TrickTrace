import {useEffect, useRef, useState} from 'react';
import {LABEL, type Card} from '../core/types';
import {leadEvidence, type LeadResult} from '../engine/lead-results';
import type {TwoHandLineResult} from '../engine/two-hand-line';
import {translate as t} from '../i18n';
import {fmt} from './format';

const percent = (rate:number) => (100 * rate).toFixed(1) + '%';
const color = (card:Card) => /[HD]/.test(card[0]) ? 'red' : '';
const metric = (n:number, exact:boolean) =>
  exact ? t("全枚举 · {0} 种",[n]) : t("采样 · {0} 副",[n]);

export function Route({line}: {line:TwoHandLineResult}) {
  return <div className="route-review">
    <h4>{t("条件路线")}<span>{t("庄家共 {0} 墩",[line.declarerTricks])}</span></h4>
    <p className="caption">{t("防守来自一副模拟牌。每次防守出牌后重新评估剩余分布。")}</p>
    <ol className="two-hand-route" start={line.startTrick}>
      {line.tricks.map((trick,i) => <li key={i}>
        <details open={i===0}>
          <summary>
            <small>{line.startTrick+i}</small>
            {trick.cards.map(c => <b key={c.card} className={color(c.card)}>
              <small>{t(LABEL[c.seat])}</small>{fmt(c.card)}
            </b>)}
            <strong title={t("赢墩")}>{t(LABEL[trick.winner])} ✓</strong>
          </summary>
          {trick.cards.map(c => {
            const d = line.decisions.find(x => x.seat===c.seat && x.card===c.card);
            return d && <div key={c.card} className="decision">
              <b>{t(LABEL[d.seat])} {fmt(d.card)}</b> · {metric(d.samples,d.exhaustive)}
              <p>{t("做成率 {0} · 期望 {1} 墩",[percent(d.success),d.expected.toFixed(2)])}</p>
              {d.moves.length > 1 && <div className="alternative-cards">
                {d.moves.slice(1).map(m => <span key={m.card}>{fmt(m.card)} {percent(m.success)} · {m.expected.toFixed(2)}</span>)}
              </div>}
            </div>;
          })}
        </details>
      </li>)}
    </ol>
  </div>;
}

interface Props {
  result: LeadResult | null;
  line: TwoHandLineResult | null;
  amount: number;
  objective: string;
  lead: boolean;
  playCard: (c:Card) => void;
  busy: boolean;
  pending?: boolean;
}
export function SimulationResults({result,line,amount,objective,lead,playCard,busy,pending}:Props) {
  const anchor=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const target=anchor.current;
    const panel=target?.closest<HTMLElement>('.results');
    if (!target || !panel || panel.scrollHeight<=panel.clientHeight) return;
    // Reveal the answer inside the inspector, never scroll the table itself.
    panel.scrollTop += target.getBoundingClientRect().top-panel.getBoundingClientRect().top-64;
  },[result,line]);
  const [compared,setCompared] = useState<Card>();
  const evidence = lead && result ? leadEvidence(result,objective) : undefined;
  const decision = line?.decisions[0];
  const moves = evidence?.moves ?? result?.moves ?? decision?.moves;
  if (!moves?.length) return null;
  const first = moves[0], samples = result?.samples ?? decision!.samples;
  const exact = result?.exhaustive ?? decision!.exhaustive;
  const leaders = evidence?.leaders ?? moves.filter(m => m.success===first.success && m.expected===first.expected);
  const other = moves.find(m=>m.card===compared && m.card!==first.card) ??
    moves.find(m=>!leaders.includes(m)) ?? moves[1];
  const a = result?.wins[first.card], b = other && result?.wins[other.card];
  const wins = other ? a?.[other.card] ?? 0 : 0, losses = b?.[first.card] ?? 0;
  const title = pending ? t("初步排序 · 仍在计算") : leaders.length>1 ? t("并列第一") : evidence?.confirmed ? t("可靠领先")
    : lead ? t("样本第一") : t("推荐出牌");
  const byMean = objective==='tricks' && first.expected!==null;
  return <div className="lead-ranking" data-preview={pending || undefined} ref={anchor}>
    <div className="ranking-summary">
      <small>{title}</small>
      <div>{leaders.map(m => <strong className={color(m.card)} key={m.card}>{fmt(m.card)}</strong>)}</div>
      <b>{byMean ? t("{0} 墩",[first.expected!.toFixed(2)]) : percent(first.success)}</b>
    </div>
    <div className="lead-ranking-head">
      <span>{exact ? metric(samples,true) :
        t("{0} 个有效分布 / 目标 {1}",[samples,amount])}
        {pending ? t(" · 排名可能变化") : result?.early ? t(" · 已提前收敛") : !exact && samples<amount ? t(" · 未达到目标，约束接受率较低") : ''}</span>
      {result && <small>{result.reused===samples ? t("已复用全部结果") :
        t("复用 {0} 副 · 采样 {1} 秒 / 求解 {2} 秒",[result.reused,(result.samplingMs/1000).toFixed(2),(result.solveMs/1000).toFixed(2)])}</small>}
      <small>{t("种子 {0} · 尝试 {1} 次",[result?.seed ?? line!.seed,result?.attempts ?? line!.attempts])}
        {result && result.workers>0 && t(" · {0} 个线程",[result.workers])}</small>
    </div>
    {result && other && <div className="pair-review">
      <label>{fmt(first.card)} {t("对比")}<select aria-label={t("选择对比牌")} value={other.card}
        onChange={e=>setCompared(e.target.value as Card)}>
        {moves.slice(1).map(m=><option value={m.card} key={m.card}>{fmt(m.card)}</option>)}
      </select></label>
      <p>{t("仅前者成功 {0} · 仅后者成功 {1} · 持平 {2}",[wins,losses,samples-wins-losses])}</p>
    </div>}
    <div className="rank-columns">
      <span>{lead?t("首攻"):t("出牌")}</span><span>{lead?t("击败率"):t("做成率")}</span>
      <span>{first.expected===null?t("95% 区间"):t("庄家平均墩数")}</span>
    </div>
    {moves.map(m => {
      const best = leaders.includes(m);
      const interval = m.interval.map(p=>(p*100).toFixed(0)).join('–')+'%';
      return <div className={best?'sample-move best-lead':'sample-move'} key={m.card}>
        <b className={color(m.card)}>{fmt(m.card)}</b>
        <span>{percent(m.success)}<i><i style={{width:percent(m.success)}}/></i>
          {m.expected!==null && !exact && <small>{interval}</small>}</span>
        <span>{m.expected===null ? interval : m.expected.toFixed(2)}</span>
        {best && <em>{leaders.length>1?t("并列"):title}</em>}
      </div>;
    })}
    <p className="caption">{first.expected===null ? t("快速模式不计算墩数。") : ''}
      {exact ? t("已遍历所有符合条件的防守分布。") : t("95% 区间描述单张牌的模拟概率。")}
      {evidence && !evidence.confirmed && !byMean && t("目前无法确认唯一首选。")}
      {t("后续按双明手最优打法估算。")}</p>
    {!lead && <button className="light-button" disabled={busy} onClick={()=>playCard(first.card)}>
      {t("在牌桌打出 {0}",[fmt(first.card)])}
    </button>}
    {line && <Route line={line}/>}
  </div>;
}
