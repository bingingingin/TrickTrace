import {describe,it,expect,beforeAll} from 'vitest';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createSolver,encode,type DDSModule,type Solver} from '../src/engine/dds';
import {boardFromHands,deck,side,turn,legalCards,play,remainingTricks,validate} from '../src/core/cards';
import {SEATS,STRAINS,type Position,type Card} from '../src/core/types';
import {randomSource} from '../src/engine/sampling';
import {demoBoard} from '../src/core/demo';
let solver:Solver;
let dds:DDSModule;
beforeAll(async()=>{
 const url=new URL('../public/dds/dds.mjs',import.meta.url).href;
 const {default:create}=await import(/* @vite-ignore */ url);
 dds=await create({wasmBinary:readFileSync('public/dds/dds.wasm')});
 solver=createSolver(dds);
},60000);
// Independent exhaustive minimax in test code: no DDS and no engine move selection.
function exhaustive(p:Position):number{const d=side(p.contract.declarer);if(!remainingTricks(p))return p.won[d];const outcomes=legalCards(p).map(c=>exhaustive(play(p,c)));return side(turn(p))===d?Math.max(...outcomes):Math.min(...outcomes);}
describe('DDS oracle comparisons',()=>{
 it('matches exhaustive minimax on 250 generated endings, including mid-trick positions',()=>{const rng=randomSource(20260905);for(let k=0;k<250;k++){const cards=deck().sort(()=>0);for(let j=cards.length-1;j>0;j--){const t=Math.floor(rng()*(j+1));[cards[t],cards[j]]=[cards[j],cards[t]];}const n=1+k%3;let p=boardFromHands(['-.-.-.-','-.-.-.-','-.-.-.-','-.-.-.-']).position;SEATS.forEach((s,i)=>p.hands[s]=cards.slice(i*n,(i+1)*n));p.contract.declarer=SEATS[k%4];p.contract.strain=STRAINS[k%5];p.leader=SEATS[(k+1)%4];for(let i=0;i<k%4;i++){const legal=legalCards(p);if(!legal.length)break;p=play(p,legal[0]);}const e=solver.solvePosition(p);expect(e.tricks,`case ${k}`).toBe(exhaustive(p));for(const m of e.moves)expect(m.tricks,`case ${k} ${m.card}`).toBe(exhaustive(play(p,m.card)));}},120000);
 it('matches 100 official full-deal tables (2000 contract positions)',async()=>{const text=readFileSync('vendor/dds/hands/list100.txt','utf8');const pairs=[...text.matchAll(/PBN[^\n]*"([NESW]:[^"\n]+)"[^\n]*\nFUT[^\n]*\nTABLE ([^\n]+)/g)];expect(pairs.length).toBe(100);for(const m of pairs){const deal=m[1].slice(2).trim().split(/\s+/);const p=boardFromHands(deal).position;const expected=m[2].trim().split(/\s+/).map(Number);expect(solver.calculateTable(p).flat()).toEqual(expected);await new Promise(r=>setTimeout(r,0));}},600000);
 it('replays 10 complete optimal lines and compares native vs WASM on every move',()=>{const text=readFileSync('vendor/dds/hands/list10.txt','utf8');const deals=[...text.matchAll(/PBN[^\n]*"N:([^"\n]+)"/g)];const positions:Position[]=[];for(let k=0;k<deals.length;k++){let p=boardFromHands(deals[k][1].split(/\s+/)).position;p.contract.strain=STRAINS[k%5];p.contract.declarer=SEATS[k%4];p.leader=SEATS[(k+1)%4];const e=solver.solvePosition(p),line=solver.generateLine(p);expect(line.steps).toHaveLength(52);for(const st of line.steps){positions.push(p);expect(legalCards(p)).toContain(st.card);p=play(p,st.card);}expect(p.won[side(p.contract.declarer)]).toBe(e.tricks);expect(validate(p)).toEqual([]);}const native=spawnSync('artifacts/native/dds-reference.exe',{input:positions.map(encode).join('\n')+'\n',encoding:'utf8',maxBuffer:10e6});expect(native.status,native.stderr).toBe(0);const results=native.stdout.trim().split('\n').map(x=>JSON.parse(x));expect(results.length).toBe(positions.length);results.forEach((r,i)=>{expect(r.code).toBe(1);const p=positions[i],n=remainingTricks(p),d=side(p.contract.declarer);for(const [s,rank,eq,v]of r.cards){const card=`${['S','H','D','C'][s]}${'23456789TJQKA'[rank-2]}`;const expected=p.won[d]+(side(turn(p))===d?v:n-v);expect(solver.solvePosition(p).moves.find(m=>m.card===card)?.tricks).toBe(expected);}});},600000);
});

describe('DDS contract table',()=>{
 it('uses one table call, preserves progress and isolates the cache from callers',()=>{
  const calls:string[]=[];
  const instance=createSolver({ccall(name,...args){
   calls.push(name);
   return dds.ccall(name,...args);
  }});
  const board=demoBoard(),p=board.position,before=structuredClone(p);
  const progress:number[]=[];
  const table=instance.calculateTable(p,n=>progress.push(n));
  expect(progress).toEqual(Array.from({length:20},(_,i)=>i+1));
  expect(instance.calculatePar(table,board).score).toBe(990);
  expect(p).toEqual(before);
  const expected=structuredClone(table);
  table[0][0]=-1;
  p.hands.N!.reverse();
  p.contract.strain='C';
  const cachedProgress:number[]=[];
  expect(instance.calculateTable(p,n=>cachedProgress.push(n))).toEqual(expected);
  expect(cachedProgress).toEqual(progress);
  expect(calls).toEqual(['tt_table','tt_par']);
 });

 it('rejects duplicate, invalid, missing and played cards before encoding',()=>{
  const instance=createSolver({ccall(){throw Error('Unexpected DDS call');}});
  const p=demoBoard().position,n=p.hands.N!;
  n[0]=n[1];
  expect(()=>instance.calculateTable(p)).toThrow('重复牌');
  n[0]=p.hands.E![0];
  expect(()=>instance.calculateTable(p)).toThrow('重复牌');
  n[0]='S1';
  expect(()=>instance.calculateTable(p)).toThrow('无效牌');
  n.shift();
  expect(()=>instance.calculateTable(p)).toThrow('完整初始');
  p.hands.N=null;
  expect(()=>instance.calculateTable(p)).toThrow('完整初始');
  const start=demoBoard().position;
  expect(()=>instance.calculateTable(play(start,legalCards(start)[0]))).toThrow('完整初始');
 });

 it('rejects malformed holdings at the WASM boundary, including balanced endings',()=>{
  const check=(masks:number[])=>JSON.parse(dds.ccall('tt_table','string',['string'],[masks.join(' ')]));
  // Each seat holds a different complete suit (rank bits 2..14).
  const full=Array.from({length:16},(_,i)=>i%5===0?0x7ffc:0);
  expect(check(full.slice(0,15)).code).toBe(-14);
  expect(check([...full,0]).code).toBe(-14);
  expect(check(full.map(v=>v&~4)).code).toBe(-14);
  expect(check([0,0x7ffc,...full.slice(2)]).code).toBe(-4);
  expect(check([0x7ff9,...full.slice(1)]).code).toBe(-12);
 });

 it('never publishes a partial or out-of-range table',()=>{
  for(const tricks of [Array(19).fill(1),Array(20).fill(14),Array(20).fill(0.5)]){
   const instance=createSolver({ccall:()=>JSON.stringify({code:1,tricks})});
   const progress:number[]=[];
   expect(()=>instance.calculateTable(demoBoard().position,n=>progress.push(n))).toThrow('定约表无效');
   expect(progress).toEqual([]);
  }
 });
});
