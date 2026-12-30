import { translate } from "../i18n";
import {useEffect,useRef,useState} from 'react';
import {LABEL, SEATS, SUITS, SYMBOL, type Board, type Constraint, type Seat} from '../core/types';
import {range,auctionCalls,normalizeAuction} from '../engine/lead-constraints';
import {CCBA_VERSION,CCBA_SOURCE} from '../engine/ccba';
import {next} from '../core/cards';

import type {inferenceSettings} from '../engine/deal-model';

export interface AuctionDraft {calls:string;overrides:Constraint[];strict?:boolean}

function RangeField({label,value,max,onChange,onError}:{label:string;value:[number,number];max:number;onChange:(r:[number,number])=>void;onError:(e:string)=>void}){
 const format=(r:[number,number])=>r[0]===0&&r[1]===max?'':r[0]===r[1]?String(r[0]):r[1]===max?`${r[0]}+`:`${r[0]}-${r[1]}`;
 const dirty=useRef(false);
 const [draft,setDraft]=useState(format(value)),[error,setError]=useState('');
 useEffect(()=>{dirty.current=false;setDraft(format(value));setError('');onError('');},[value[0],value[1]]);
 return <label>{translate(label)}<input aria-label={translate(label)} aria-invalid={!!error} value={draft} placeholder={translate("不限")} onChange={e=>{dirty.current=true;setDraft(e.target.value);}} onBlur={()=>{
  if(!dirty.current)return;
  try{const r=range(draft,max);setError('');onError('');dirty.current=false;onChange(r);}catch(x){const message=(x as Error).message;setError(message);onError(message);}
 }}/>{error&&<small role="alert">{translate(error)}</small>}</label>;
}
export default function LeadConstraints({leader,declarer,dealer,vulnerability,editableSeats,draft,onDraftChange,settings,onValidityChange,auctionLabel='首攻分析叫牌'}:{leader?:Seat;declarer:Seat;dealer:Seat;vulnerability:Board['vulnerability'];editableSeats?:Seat[];draft:AuctionDraft;onDraftChange:(draft:AuctionDraft)=>void;settings:ReturnType<typeof inferenceSettings>;onValidityChange:(ok:boolean)=>void;auctionLabel?:string}){
 const selectable=editableSeats??SEATS.filter(s=>s!==leader);
 const initialSeat=selectable.includes(declarer)?declarer:(selectable[0]??declarer);
 const [seat,setSeat]=useState<Seat>(initialSeat),[level,setLevel]=useState(1),[fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
 const {calls,overrides}=draft;
 const [revision,resetFields]=useState(0);
 const [allRevision,resetAll]=useState(0);
 const leaveSeat=()=>setFieldErrors(old=>({partnership:old.partnership??''}));
 const reset=()=>{resetAll(n=>n+1);setFieldErrors({});resetFields(n=>n+1);};
 const setCalls=(calls:string)=>onDraftChange({...draft,calls});
 const setOverrides=(update:Constraint[]|((old:Constraint[])=>Constraint[]))=>onDraftChange({...draft,overrides:typeof update==='function'?update(overrides):update});
 const {inference,fields:value,error:validation}=settings;
 useEffect(()=>{if(!selectable.includes(seat)&&selectable.length){setSeat(selectable[0]);leaveSeat();}},[selectable.join(','),seat]);
 const update=(s:Seat,patch:Partial<Constraint>)=>setOverrides(old=>{const prior=old.find(c=>c.seat===s);return [...old.filter(c=>c.seat!==s),{...prior,seat:s,...patch,...(patch.lengths?{lengths:{...prior?.lengths,...patch.lengths}}:{})}];});
 const invalid=!!validation||Object.values(fieldErrors).some(Boolean);
 useEffect(()=>onValidityChange(!invalid),[invalid,onValidityChange]);
 const fieldError=(id:string)=>(message:string)=>setFieldErrors(old=>old[id]===message?old:{...old,[id]:message});
 const tokens=normalizeAuction(calls);
 const canAdd=(call:string)=>{try{auctionCalls([...tokens,call].join(' '),dealer);return true;}catch{return false;}};
 const c=value.find(c=>c.seat===seat)??{seat};
 const add=(call:string)=>setCalls([...tokens,call].join(' '));
 const manual=overrides.find(x=>x.seat===seat)?.expression;
 const toggle=(expression:string)=>{const clauses=(manual??'').split(',').map(s=>s.trim()).filter(Boolean);update(seat,{expression:(clauses.includes(expression)?clauses.filter(s=>s!==expression):[...clauses,expression]).join(', ')});};
 return <section className="lead-constraints">
  <div className="lead-auction-table" aria-label={translate("叫牌记录")}>
   {SEATS.map(s=><b key={s}>{translate(LABEL[s])}</b>)}
   {Array.from({length:SEATS.indexOf(dealer)},(_,i)=><span key={`blank${i}`}>—</span>)}
   {tokens.map((t,i)=><span key={i}>{translate(t==='P'?'不叫':t)}</span>)}
  </div>
  <p>{translate("从{0}家开始 · 点选或粘贴叫牌", [translate(LABEL[dealer])])}</p>
  <div className="constraint-presets" aria-label={translate("叫牌阶数")}>{[1,2,3,4,5,6,7].map(n=><button key={n} aria-pressed={level===n} onClick={()=>setLevel(n)}>{n}</button>)}</div>
  <div className="constraint-presets">{['C','D','H','S','NT'].map(s=><button key={s} disabled={!canAdd(`${level}${s}`)} onClick={()=>add(`${level}${s}`)}>{level}{translate(s==='NT'?'NT':SYMBOL[s as keyof typeof SYMBOL])}</button>)}</div>
  <div className="constraint-presets">{[['P','不叫'],['X','加倍'],['XX','再加倍']].map(([t,label])=><button key={t} disabled={!canAdd(t)} onClick={()=>add(t)}>{translate(label)}</button>)}<button disabled={!tokens.length} onClick={()=>setCalls(tokens.slice(0,-1).join(' '))}>{translate("撤销")}</button><button disabled={!tokens.length} onClick={()=>setCalls('')}>{translate("清空叫牌")}</button></div>
  <label>{translate("粘贴 / 编辑叫牌")}<textarea rows={2} aria-label={translate(auctionLabel)} value={calls} onChange={e=>setCalls(e.target.value)} placeholder="P P 1NT P 3NT P P P"/></label>
  <label className="inline-choice"><input type="checkbox" checked={!!draft.strict}
    onChange={e=>onDraftChange({...draft,strict:e.target.checked})}/>{translate("严格执行自动叫牌条件")}</label>
  <p className="hint">{translate(draft.strict?"仅保留符合条件的分布，默认等概率抽样。":"自动推断只影响抽样概率，手动填写的条件始终严格执行。残局全枚举时各合法分布等权。")}</p>
  {inference.error&&!inference.syntaxError&&!validation&&<p className="constraint-warning">{translate("叫牌推断存在冲突，已按当前模式和手动条件处理。")}</p>}
  <p className="ccba-status">{translate(CCBA_VERSION)}{translate(" · 自动联动 · ")}{translate(vulnerability==='None'?'双方无局':vulnerability==='All'?'双方有局':vulnerability==='NS'?'南北有局':'东西有局')}</p>
  <p className="hint">{translate("每次叫牌改动会重算下方条件；手动覆盖会保留。不修改当前定约，不根据“不叫”硬设点力上限。")}</p>
  {draft&&<p className="hint">{translate("首攻与两家牌共用当前叫牌及手动条件，切换分析时保留；刷新页面后恢复牌谱叫牌。")}</p>}
  {!!inference.meanings.length&&<p className="hint">{translate("已转为手牌条件 ")}{inference.meanings.filter(m=>m.constrained).length}{translate(" 项 · 仅解释 ")}{inference.meanings.filter(m=>m.applied&&!m.constrained).length}{translate(" 项 · 待补充 ")}{inference.meanings.filter(m=>!m.applied).length}{translate(" 项")}</p>}
  {inference.meanings.some(m=>!m.applied)&&<p className="constraint-warning">{translate("有 ")}{inference.meanings.filter(m=>!m.applied).length}{translate(" 个叫品尚未覆盖，请展开说明并手动补充。")}</p>}
  <details className="ccba-meanings"><summary>{translate("叫牌解释与规则来源（{0} 项）", [inference.meanings.length])}</summary>
   {inference.meanings.map(m=><p key={m.index}><b>{m.index+1}. {translate(LABEL[m.seat])} {m.call}</b> · {translate(m.description)}{m.section&&<small>{translate("体系说明 §")}{translate(m.section)}</small>}</p>)}
   <a href={CCBA_SOURCE} target="_blank" rel="noreferrer">{translate("官网 CCBA v2.2 体系说明")}</a>
  </details>
  {overrides.length>0&&<button className="light-button" onClick={()=>{setOverrides([]);reset();}}>{translate("恢复全部 CCBA 推断（清除手动覆盖）")}</button>}
  <div className="constraint-presets" aria-label={translate("选择约束方位")}>{selectable.map(s=><button key={s} aria-pressed={seat===s} onClick={()=>{if(s!==seat){setSeat(s);leaveSeat();}}}>{translate(LABEL[s])} · {translate(s===declarer?'庄家':s===next(declarer,2)?'明手':leader&&s===next(leader,2)?'首攻同伴':'防守')}{translate(value.some(x=>x.seat===s)?' ●':'')}</button>)}</div>
  {selectable.length>0&&<div key={seat+revision} className="lead-seat-fields">
   <p className="hint">{translate(overrides.some(x=>x.seat===seat)?'来源：CCBA 推断 + 手动覆盖（改叫牌时保留）':inference.constraints.some(x=>x.seat===seat)?'来源：CCBA 叫牌推断':'尚无可确定的点力或长度条件')}</p>
   <RangeField label={translate(`${seat} 大牌点`)} value={[c.minHcp??0,c.maxHcp??37]} max={37} onError={fieldError('hcp')} onChange={r=>update(seat,{minHcp:r[0],maxHcp:r[1]})}/>
   <p className="hint">{translate("空白不限；可填 12-17、5+ 或精确数值，离开输入框后应用。")}</p>
   <div className="constraint-ranges">{SUITS.map(s=><RangeField key={s} label={translate(`${seat} ${SYMBOL[s]} 张数`)} value={c.lengths?.[s]??[0,13]} max={13} onError={fieldError(s)} onChange={r=>update(seat,{lengths:{[s]:r}})}/>)}</div>
   <div className="constraint-presets">{[['balanced','均型'],['shape 4432 5332','4432 / 5332'],['s 5+ OR h 5+','至少五张高花']].map(([t,label])=><button key={t} aria-pressed={(manual??'').split(',').map(x=>x.trim()).includes(t)} onClick={()=>toggle(t)}>{translate(label)}</button>)}</div>
   <details><summary>{translate("高级条件：牌型、关键张与控制")}</summary>
    {manual===undefined&&c.expression&&<p className="automatic-expression">{translate("自动推断")} · {c.expression}</p>}
    <textarea aria-label={translate(`${seat} 牌型与牌张条件`)} value={manual??''} onChange={e=>update(seat,{expression:e.target.value})} placeholder={translate("例如 s AK, no clubs Q")}/><p>{translate("逗号或 AND 表示同时满足，OR 表示任选，括号保留分支。支持 balanced（均型）、s AK、no clubs Q、clubs hcp 5+；keys s 2 表示黑桃为将的两个关键张，aces 1 表示一个 A，controls 3+ 表示至少三控制（A=2、K=1）。这些条件会实际筛选模拟手牌。")}</p></details>
   <div className="constraint-presets"><button onClick={()=>{setOverrides(old=>old.filter(x=>x.seat!==seat));leaveSeat();resetFields(n=>n+1);}}>{translate("恢复{0}家推断", [translate(LABEL[seat])])}</button><button onClick={()=>{update(seat,{minHcp:0,maxHcp:37,lengths:{S:[0,13],H:[0,13],D:[0,13],C:[0,13]},expression:''});leaveSeat();resetFields(n=>n+1);}}>{translate("本家设为不限")}</button></div>
  </div>}
  <RangeField key={allRevision} label={translate("庄明联手点力")} value={value.find(c=>c.seat===declarer)?.partnershipHcp??[0,40]} max={40} onError={fieldError('partnership')} onChange={r=>update(declarer,{partnershipHcp:r})}/>
  {validation&&<p role="alert" className="constraint-error">{translate(validation)}</p>}
 </section>;
}
