import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
await fs.mkdir('artifacts',{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
try{
const p=await browser.newPage();
await p.route('http://127.0.0.1:5173/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
await p.goto('http://127.0.0.1:5173/');
const r=await p.evaluate(async()=>{
 const {computeOpeningLead,clearSimulationCache,computeTwoHand,leadEvidence}=await import('/src/engine/lead-pool.ts');
 const {inferCCBA}=await import('/src/engine/ccba.ts');
 const {auctionPrior}=await import('/src/engine/auction-prior.ts');
 const {demoBoard}=await import('/src/core/demo.ts');
 const {play}=await import('/src/core/cards.ts');
 const p=demoBoard().position;
 p.contract.level=3;
 const calls='P P 1NT P 3NT P P P';
 const cs=inferCCBA(calls,'N','None').constraints;
 const seed=20260905,rows=[],sent=[];
 const real=Worker.prototype.postMessage;
 Worker.prototype.postMessage=function(d,...args){
  if(d.method==='leadBatch') sent.push(d.args[0].length);
  if(d.method==='leadDeals'||d.method==='twoDeals'){
    const exposed=Object.values(d.args[0].hands).filter(Boolean).length;
    if(exposed!==(d.method==='leadDeals'?1:2))throw Error('leaked hidden cards');
  }
  return real.call(this,d,...args);
 };
 async function run(amount,mode='beat',options={},pos=p,conditions=cs) {
  sent.length=0;
  const clock=performance.now();
  const x=await computeOpeningLead([pos,amount,seed,conditions,"contract",mode,options],undefined,240000);
  const elapsed=performance.now()-clock;
  const {leaders}=leadEvidence(x,'contract');
  rows.push({amount,mode,samples:x.samples,attempts:x.attempts,reused:x.reused,solved:sent.reduce((a,b)=>a+b,0),elapsed,early:x.early,leaders:leaders.map(l=>l.card),moves:x.moves,wins:x.wins});
 }
 await run(900);
 await run(1000);
 const alt=structuredClone(p);[alt.hands.N,alt.hands.S]=[alt.hands.S,alt.hands.N];
 await run(1000,'beat',{},alt);
 clearSimulationCache();
 await run(1000);
 await run(16,'exact');
 clearSimulationCache();
 await run(16,'exact');
 await run(16);
 await run(128,'beat',{prior:auctionPrior(calls,'N')});
 await run(1000,'beat',{adaptive:true});
 const hand=play(demoBoard().position,'SK');
 const t=performance.now();
 const two=await computeTwoHand([hand,128,seed,[],'contract'],undefined,180000);
 return {rows,two,ms:performance.now()-t};
});
await fs.writeFile('artifacts/simulation-regression.json',JSON.stringify(r,null,2));
console.table(r.rows.map(({moves,wins,...row})=>row));console.log(r.ms,r.two.moves[0]);
const a=r.rows;
assert.deepEqual(a.slice(0,4).map(t=>t.solved),[900,100,0,1000]);
for(const k of [2,3,8]){
 assert.deepEqual(a[1].moves,a[k].moves);
 assert.deepEqual(a[1].wins,a[k].wins);
}
assert.deepEqual(a[1].leaders,['H4','H7','H8']);
assert.equal(a[1].attempts,8271);
assert.equal(a[6].solved,0);
assert.equal(a[7].reused,0);
assert.equal(r.two.moves[0].card,'SA');
assert.equal(r.two.moves[0].success,112/128);
assert.equal(r.two.moves[0].expected,11.953125);
}finally{await browser.close()}