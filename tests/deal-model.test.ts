import {expect, it} from 'vitest';
import {demoBoard} from '../src/core/demo';
import {legalCards, play} from '../src/core/cards';
import {twoHandPosition} from '../src/core/two-hand';
import {dealLikelihood, inferenceSettings} from '../src/engine/deal-model';
import {leadEvidence, mergeLeadBatches} from '../src/engine/lead-results';
import {openingLeadPosition, sampleDeals} from '../src/engine/sampling';
import {twoHandDeals} from '../src/engine/two-hand-deals';
import {hcp} from '../src/engine/lead-constraints';

const auction = 'P P 1NT P 3NT P P P';
const source = demoBoard().position;
const config = inferenceSettings(auction, 'N', 'None');
const seed = 20260905;

it('relaxes only automatic rules, including when a previously hidden bidder becomes visible', () => {
  const p = twoHandPosition(play(source, 'SK'));
  const known = hcp(p.hands.N!);
  expect(known).toBeLessThan(15);
  const strict = inferenceSettings(auction, 'S', 'None', {strict:true});
  expect(() => twoHandDeals(p,32,seed,strict.constraints)).toThrow('已知手牌');
  const soft = inferenceSettings(auction, 'S', 'None');
  expect(twoHandDeals(p,32,seed,soft.constraints,soft.model).samples).toHaveLength(32);
  const manual = inferenceSettings(auction,'S','None',{overrides:[{seat:'N',minHcp:15}]});
  expect(() => twoHandDeals(p,32,seed,manual.constraints,manual.model)).toThrow('已知手牌');
  expect(() => twoHandDeals(p,32,seed,[{seat:'S',partnershipHcp:[0,20]}],config.model)).toThrow('联手点力');
  expect(inferenceSettings('1S P 1H','N','None').error).toBeTruthy();
  expect(inferenceSettings(auction,'N','None',{overrides:[{seat:'W',minHcp:18,maxHcp:9}]}).error).toBeTruthy();
});

it('keeps the weighted prefix independent of budget, and manual overrides binding per field', () => {
  const p = openingLeadPosition(source);
  const {model, constraints} = inferenceSettings(auction, 'N','None', {overrides:[
    {seat:'S',minHcp:0,maxHcp:37,lengths:{C:[2,4]}}, {seat:'N',expression:'s A'},
  ]});
  const rule = model!.rules.find(c => c.seat==='S')!;
  expect(rule.minHcp).toBeUndefined();
  expect(rule.maxHcp).toBeUndefined();
  expect(rule.lengths?.S).toBeTruthy();
  expect(rule.lengths?.C).toBeUndefined();
  const run = (n:number) => sampleDeals(p,n,seed,constraints,undefined,1,undefined,dealLikelihood(p,model!,seed)).samples;
  const result = run(48);
  expect(result.slice(0,16)).toEqual(run(16));
  for (const q of result) {
    expect(q.hands.N).toContain('SA');
    expect([2,3,4]).toContain(q.hands.S!.filter(c=>c[0]==='C').length);
  }
  expect(result.some(q=>hcp(q.hands.S!)<15)).toBe(true);
  expect(p.hands.S).toBeNull();
});

it('only uses public play and does not truncate equal-weight enumeration', () => {
  const q = play(source,'SK');
  const p = twoHandPosition(q);
  const sample = twoHandDeals(p,32,seed,[],config.model);
  const swapped = {...q,hands:{...q.hands,E:null,W:null}};
  expect(twoHandDeals(twoHandPosition(swapped),32,seed,[],config.model)).toEqual(sample);
  expect(sample.samples.every(x=>!x.hands.W!.includes('SK'))).toBe(true);
  expect(sample.attempts).toBe(320);
  const filtered = twoHandDeals(p,32,seed,[{seat:'W',expression:'s K, h 2+'}],config.model);
  expect(filtered.samples.every(x => x.hands.W!.filter(c => c[0]==='H').length >= 2)).toBe(true);
  let late = source;
  for(let i=0;i<34;i++)late=play(late,legalCards(late).at(-1)!);
  const ending = twoHandPosition(late);
  const exact = twoHandDeals(ending,16,seed,[],config.model);
  expect(exact.exhaustive).toBe(true);
  expect(exact.samples).toHaveLength(126);
  expect(exact).toEqual(twoHandDeals(ending,16,seed+1,[]));
});

it('orders equal scores by suit texture, while showing all ties and preserving contradictory evidence', () => {
  const result = mergeLeadBatches([{cards:['C3','SK','SQ','D6'],masks:Uint16Array.from([7,8,15,0])}],
    4,seed,'beat','contract',false,false,1,'NT');
  const evidence = leadEvidence(result,'contract');
  expect(evidence.moves[0].card).toBe('SK');
  expect(evidence.leaders).toHaveLength(4);
  expect(evidence.confirmed).toBe(false);
  expect(result.wins.SK?.D6).toBe(1);
});

it('only infers NT shape on a natural bid and keeps an exception for a void', () => {
  const bidder = (calls: string) => inferenceSettings(calls,'E','None').model!.naturalNT;
  expect(bidder('1NT P P P')).toBe('E');
  expect(bidder('1D P 1S P 1NT P 3NT')).toBe('E');
  expect(bidder('1H 1NT P 3NT')).toBe('S');
  expect(bidder('1H P 1NT')).toBeUndefined();
  expect(bidder('1H 2NT')).toBeUndefined();
  const patched = inferenceSettings('1NT P P P','E','None',{overrides:[{seat:'E',lengths:{C:[0,13]}}]});
  expect(patched.model!.naturalNT).toBeUndefined();
  const p = openingLeadPosition(source);
  const m = {rules:[],strength:false,fit:false,naturalNT:source.contract.declarer};
  const prior = dealLikelihood(p,m,42);
  expect(prior.weight(source)).toBe(1);
  const q = structuredClone(source);
  const held = q.hands.S!.filter(c=>c[0]==='S');
  const other = q.hands.E!.filter(c=>c[0]!=='S').slice(0,held.length);
  q.hands.S = q.hands.S!.filter(c=>!held.includes(c)).concat(other);
  q.hands.E = q.hands.E!.filter(c=>!other.includes(c)).concat(held);
  expect(prior.weight(q)).toBeCloseTo(0.04);
});
