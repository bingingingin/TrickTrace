import {afterEach,expect,it,vi} from 'vitest';
import {demoBoard} from '../src/core/demo';
import type {Card} from '../src/core/types';
import {legalCards} from '../src/core/cards';
import {computeOpeningLead,clearSimulationCache,leadEvidence,mergeLeadBatches} from '../src/engine/lead-pool';
import {acceptAuction,auctionPrior} from '../src/engine/auction-prior';
import {inferCCBA} from '../src/engine/ccba';
import {sampleDeals,openingLeadPosition} from '../src/engine/sampling';
import {checkpoints,reliablyAhead} from '../src/engine/statistics';
import {hcp} from '../src/engine/lead-constraints';

afterEach(()=>{clearSimulationCache();vi.unstubAllGlobals();});

it('distinguishes matching outcomes, ties with different outcomes, and proven touching ranks',()=>{
  const cards: Card[]=['H4','H7','H8','C6'];
  const masks=Uint16Array.from([7,7,8,8]);
  const stats=mergeLeadBatches([{cards,masks}],4,1,'beat','contract');
  expect(stats.wins.H4).toMatchObject({H7:0,H8:0,C6:2});
  expect(stats.wins.C6?.H4).toBe(2);
  expect(leadEvidence(stats,'contract').leaders).toHaveLength(4);
  const run=(winner:number)=>leadEvidence(mergeLeadBatches(
    [{cards,masks:new Uint16Array(128).fill(winner)}],128,1,'beat','contract'),'contract');
  expect(run(7).confirmed).toBe(false);
  expect(run(6).confirmed).toBe(true);
  expect(run(1).confirmed).toBe(true);
  expect(reliablyAhead(57,44,13,5)).toBe(false);
  expect(checkpoints(1000,true)).toEqual([128,256,512,1000]);
  expect(checkpoints(1000,false)).toEqual([1000]);
});

it('checks ordered prefixes, never treats early estimates as a completed fixed run, and separates inputs',async()=>{
  const p=demoBoard().position, cards=legalCards(p);
  let solved=0;
  class WorkerMock {
    onmessage?: (e:unknown)=>void;
    postMessage({id,method,args}:any){
      if(method==='leadDeals'){
        const count=args[1], length=count-args[5];
        queueMicrotask(()=>this.onmessage?.({data:{id,result:{
          samples:Array.from({length},(_,i)=>i+args[5]),attempts:count,count,exhaustive:false,
        }}}));
      }else{
        const draws:number[]=args[0];
        solved+=draws.length;
        // Finish the first batch last. The second half deliberately reverses the winner.
        setTimeout(()=>this.onmessage?.({data:{id,result:{cards,masks:Uint16Array.from(draws,i=>i<128?1:2)}}}),draws[0]===0?10:0);
      }
    }
    terminate(){}
  }
  vi.stubGlobal('Worker',WorkerMock);
  vi.stubGlobal('navigator',{deviceMemory:8,hardwareConcurrency:8});
  const preview=vi.fn();
  const run=(adaptive:boolean, seed=42, cs:unknown[]=[])=>computeOpeningLead(
    [p,256,seed,cs,'contract','beat',{adaptive,preview}],undefined,5000);
  const first=await run(true);
  expect(preview).toHaveBeenCalledOnce();
  expect(preview.mock.calls[0][0].samples).toBe(64);
  expect(preview.mock.calls[0][0].moves[0].success).toBe(1);
  expect(first.early).toBe(true);
  expect(first.samples).toBe(128);
  expect(solved).toBe(128);
  const small=await computeOpeningLead([p,128,42,[],'contract','beat'],undefined,5000);
  expect(small.reused).toBe(128);
  expect(small.attempts).toBe(128);
  const fixed=await run(false);
  expect(fixed.reused).toBe(128);
  expect(fixed.samples).toBe(256);
  expect(solved).toBe(256);
  expect(leadEvidence(fixed,'contract').leaders).toHaveLength(2);
  expect((await run(true)).samples).toBe(128);
  expect(solved).toBe(256);
  p.hands.E=null;
  expect((await run(false)).reused).toBe(256);
  expect((await run(false,43)).reused).toBe(0);
  expect((await run(false,42,[{seat:'N',minHcp:3}])).reused).toBe(0);
  p.contract.level=3;
  expect((await run(false)).reused).toBe(0);
});

it('only applies the optional NT profile to a direct response, with reproducible nonzero tails',()=>{
  expect(auctionPrior('P P 1NT','N')).toBeUndefined();
  expect(auctionPrior('1NT 2C 3NT','N')).toBeUndefined();
  expect(auctionPrior('1NT P 2NT P 3NT','N')).toBeUndefined();
  const text='P P 1NT P 3NT P P P', seed=20260905;
  const prior=auctionPrior(text,'N')!;
  expect(prior).toEqual({opener:'S',responder:'N',reply:'3NT'});
  const cs=inferCCBA(text,'N','None').constraints;
  const p=openingLeadPosition(demoBoard().position);
  const draw=()=>sampleDeals(p,1000,seed,cs,undefined,1,acceptAuction(prior,seed));
  const a=draw();
  expect(a.samples).toHaveLength(1000);
  expect(draw().samples.slice(0,8)).toEqual(a.samples.slice(0,8));
  const low=a.samples.filter(s=>hcp(s.hands.N!)<8).length;
  expect(low).toBeGreaterThan(0);
  expect(low).toBeLessThan(200);
  expect(a.samples.every(s=>hcp(s.hands.S!)>=15&&hcp(s.hands.S!)<=17)).toBe(true);
});

it('uses the stated control requirement for a passed-hand 2NT invitation',()=>{
  const cs=inferCCBA('P P 1S P 2NT','N','None').constraints;
  expect(cs.find(c=>c.seat==='N')).toMatchObject({lengths:{S:[4,13]},expression:'controls 2+'});
});
