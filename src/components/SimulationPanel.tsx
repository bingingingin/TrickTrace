import {inferenceSettings} from '../engine/deal-model';
import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, ChevronLeft, Crosshair, GitBranch, SlidersHorizontal, UsersRound} from 'lucide-react';
import {LABEL, SEATS, SUITS, SYMBOL, type Board, type Position, type Card} from '../core/types';
import {next, sortCards, turn} from '../core/cards';
import {twoHandPosition} from '../core/two-hand';
import {auctionPrior} from '../engine/auction-prior';
import type {LeadResult} from '../engine/lead-results';
import type {TwoHandLineResult} from '../engine/two-hand-line';
import {translate as t} from '../i18n';
import LeadConstraints, {type AuctionDraft} from './LeadConstraints';
import {SimulationResults} from './SimulationResults';
import {fmt} from './format';

export interface Settings {
  count: number;
  seed: number;
  mode: 'beat' | 'exact';
  objective: 'contract' | 'tricks';
  adaptive: boolean;
  soft: boolean;
}
interface Props {
  lead: boolean;
  board: Board;
  position: Position;
  busy: boolean;
  error: boolean;
  draft: AuctionDraft;
  setDraft: (draft: AuctionDraft) => void;
  settings: Settings;
  change: (patch: Partial<Settings>) => void;
  result: LeadResult | null;
  line: TwoHandLineResult | null;
  edit: () => void;
  back: () => void;
  changeLead: (card:string) => void;
  playCard: (card:Card) => void;
  run: (kind:'sample'|'openingLead'|'twoHandLine', args:unknown[]) => void;
}

export default function SimulationPanel(props: Props) {
  const {lead, board, position, draft, busy, settings, change, result, line} = props;
  const {count, seed, mode, adaptive, soft} = settings;
  const editor = useRef<HTMLDetailsElement>(null);
  const [preview, setPreview] = useState<LeadResult | null>(null);
  useEffect(() => { if (!busy) setPreview(null); }, [busy]);
  const [valid, setValid] = useState(false);
  const config = useMemo(() => inferenceSettings(draft.calls,board.dealer,board.vulnerability,draft),
    [draft,board.dealer,board.vulnerability]);
  const {constraints, model} = config;
  const p = lead ? board.position : position;
  const leader = board.position.leader, declarer = p.contract.declarer;
  const first = p.history[0]?.cards[0] ?? p.current[0];
  const hand = board.position.hands[leader];
  const needsHand = hand?.length !== 13 || !!first || p.won.some(Boolean);
  const prior = lead && auctionPrior(draft.calls,board.dealer);
  const objective = lead && mode==='beat' ? 'contract' : settings.objective;
  const max = lead ? 5000 : 2000;
  const validCount = Number.isInteger(count) && count>=16 && count<=max;
  const validSeed = Number.isSafeInteger(seed);
  let reason = '';
  if (!lead) {
    try { twoHandPosition(position); } catch(e) { reason=(e as Error).message; }
  }
  const blocked = busy || !!config.error || !valid || !validCount || !validSeed || !!reason || (!lead && props.error);
  const args = [p,count,seed,constraints,objective];
  const extra = {preview:setPreview,model:prior && soft && model ? {...model,naturalNT:undefined} : model,adaptive:mode==='beat' && adaptive,prior:prior && soft ? prior : undefined};
  const previous = draft.calls.trim().split(/\s+/).filter(Boolean);
  const unavailable = lead && needsHand;
  function start(method:'openingLead'|'sample'|'twoHandLine') {
    setPreview(null);
    if (editor.current) editor.current.open=false;
    props.run(method,method==='openingLead' ? [...args,mode,extra] : [...args,model]);
  }
  return <section className={`analysis-panel ${lead?'lead-analysis':'two-analysis'}`}>
    <div className="analysis-title">
      <h3>{lead ? <Crosshair size={18}/> : <UsersRound size={18}/>}
        {lead ? t("单明手首攻") : t("庄家与明手")}</h3>
      {lead && <button className="lead-back" onClick={props.back}><ChevronLeft size={14}/>{t("返回原牌局")}</button>}
    </div>
    <div className="simulation-context">
      {lead ? <>
        <div><strong>{t("{0}家首攻",[t(LABEL[leader])])}</strong><small>{t("仅使用首攻手牌")}</small></div>
        {!needsHand && <div className="lead-hand">{SUITS.map(s=>
          <b className={s==='H'||s==='D'?'red':''} key={s}>{SYMBOL[s]}{sortCards(hand!).filter(c=>c[0]===s).map(c=>c[1]).join('')||'–'}</b>
        )}</div>}
      </> : <>
        <div><strong>{t("庄家")} · {t(LABEL[declarer])}</strong><strong>{t("明手")} · {t(LABEL[next(declarer,2)])}</strong></div>
        <div><small>{t("第 {0} 墩",[Math.min(p.history.length+1,13)])}
          {first && ' · '+t("首攻")+' '+fmt(first.card)}</small>
          <small>{p.history.length>=13 ? t("已结束") : t("轮到{0}家",[t(LABEL[turn(p)])])}</small></div>
      </>}
    </div>
    {!lead && !first && hand?.length===13 && <label className="start-lead">
      {t("选择首攻牌")}
      <select value="" disabled={busy} onChange={e=>props.changeLead(e.target.value)}>
        <option value="" disabled>{t("选择后进入第一墩")}</option>
        {sortCards(hand).map(c=><option key={c} value={c}>{fmt(c)}</option>)}
      </select>
    </label>}
    {unavailable && <div className="lead-setup">
      <p>{t("请录入未出牌的原始牌局，至少补齐首攻方 13 张牌；其他三家无需修改。")}</p>
      <button className="light-button" onClick={props.edit}>{t("编辑当前牌局")}</button>
    </div>}
    {reason && (first || hand?.length!==13) && <p className="caption readiness" role="status">{t(reason)}</p>}
    <div className="sim-settings">
      <div className="setting-row"><strong>{lead?t("模拟次数"):t("样本数")}</strong>
        <input type="number" min={16} max={max} aria-label={lead?t("自定义模拟次数"):t("样本数")}
          disabled={busy} aria-invalid={!validCount} value={count || ''} onChange={e=>change({count:Number(e.target.value)})}/>
      </div>
      <div className="count-options">
        {(lead?[250,1000,2500,5000]:[32,64,128,256]).map(n=><button key={n} disabled={busy}
          aria-pressed={count===n} onClick={()=>change({count:n})}>{n}</button>)}
      </div>
      {!validCount && <small role="alert">{t("请输入 16 至 {0} 的整数",[max])}</small>}
      {lead && <label>{t("求解模式")}
        <select aria-label={t("首攻求解模式")} disabled={busy} value={mode}
          onChange={e=>change({mode:e.target.value as Settings['mode']})}>
          <option value="beat">{t("快速 · 仅击败率")}</option>
          <option value="exact">{t("精确 · 击败率与平均墩数")}</option>
        </select>
      </label>}
      {lead && mode==='beat' ? <label className="inline-choice">
        <input type="checkbox" checked={adaptive} disabled={busy} onChange={e=>change({adaptive:e.target.checked})}/>
        {t("领先证据充分时提前停止")}
      </label> : <label>{lead?t("排序目标"):t("分析目标")}
        <select value={objective} disabled={busy} onChange={e=>change({objective:e.target.value as Settings['objective']})}>
          <option value="contract">{lead?t("击败定约概率优先"):t("做成定约优先")}</option>
          <option value="tricks">{lead?t("庄家平均墩数最少"):t("期望墩数优先")}</option>
        </select>
      </label>}
      <label className="seed-field">{t("随机种子")}
        <input type="number" value={Number.isNaN(seed)?'':seed} disabled={busy} aria-invalid={!validSeed}
          onChange={e=>change({seed:e.target.valueAsNumber})}/>
      </label>
      {!validSeed && <small role="alert">{t("随机种子必须是整数")}</small>}
    </div>
    <details ref={editor} className="auction-editor">
      <summary><SlidersHorizontal size={15}/>{t("叫牌与手牌条件")}
        <small>{!valid?t("待检查"):previous.length?t("{0} 个叫品",[previous.length]):t("未输入叫牌")}</small>
      </summary>
      <fieldset className="lead-config" disabled={busy}>
        <LeadConstraints leader={lead?leader:undefined} declarer={declarer} dealer={board.dealer}
          settings={config} draft={draft} onDraftChange={props.setDraft} vulnerability={board.vulnerability}
          editableSeats={[...SEATS]} auctionLabel={lead?"首攻分析叫牌":"两家牌分析叫牌"}
          onValidityChange={setValid}/>
      </fieldset>
    </details>
    <p className="caption">{t(draft.strict?"严格筛选":lead?"按定约与叫牌倾向抽样":"按公开首攻与叫牌倾向抽样")}</p>
    {prior && <>
      <label className="inline-choice"><input type="checkbox" disabled={busy} checked={soft}
        onChange={e=>change({soft:e.target.checked})}/>{t("按 1NT 叫牌倾向抽样（试验）")}</label>
      {soft && <p className="caption">{t("偏向均型开叫及匹配应叫的点力，保留例外。经验权重未经实牌校准。")}</p>}
    </>}
    {!unavailable && <>
      <button className="primary" disabled={blocked} onClick={()=>start(lead?'openingLead':'sample')}>
        {lead?t("开始首攻分析"):t("分析当前出牌")} <ArrowRight size={15}/>
      </button>
      {!lead && <button className="light-button" disabled={blocked}
        onClick={()=>start('twoHandLine')}><GitBranch size={15}/>{t("生成两家牌完整路线")}</button>}
      {!result && !line && <p className="caption">{lead
        ? t("在同一批分布上比较 13 张首攻，不改变原牌局。")
        : t("只使用庄明两手和公开出牌。完整路线会在防守出牌后重新采样。")}</p>}
      <SimulationResults lead={lead} pending={lead && busy && !!preview} result={lead && busy ? preview : result} line={line} amount={count} objective={objective}
        playCard={props.playCard} busy={busy}/>
    </>}
  </section>;
}
